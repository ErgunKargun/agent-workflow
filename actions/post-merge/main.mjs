import { compare, ended, failuresOf, provenBy, report } from '../../scripts/defect.mjs';
import { readRequirements } from '../../scripts/documents.mjs';
import { DEBT, DEFECT } from '../../scripts/labels.mjs';
import { linkOf, ownPull, toWork } from '../../scripts/record.mjs';
import { all, api, input, owner, repository, unlessMissing } from '../hub.mjs';
import { fail, page, quoted, show } from '../output.mjs';
import { readReports, resultsOf } from '../reports.mjs';

const { GITHUB_SHA: commit, GITHUB_REF_NAME: branchOfRun } = process.env;
const here = `repos/${repository}`;
const BOT = 'github-actions[bot]';

/** Whether an item was merged with this commit or before it. One that is being corrected has another branch by now, and its criteria are due all the same. */
async function holds(record) {
  const { branch, fixes } = record.state;
  const merged = fixes ? await api(`${here}/pulls/${fixes.pull}`) : ownPull(record, await all(`${here}/pulls?state=closed&head=${encodeURIComponent(`${owner}:${branch}`)}`));
  return Boolean(merged?.merged_at) && (merged.merge_commit_sha === commit || ['ahead', 'identical'].includes((await api(`${here}/compare/${merged.merge_commit_sha}...${commit}`)).status));
}

const criteriaOf = ({ number, record }) => (record?.requirements ? readRequirements(record.requirements, number).criteria : []);

const [pulls, issues] = await Promise.all([all(`${here}/commits/${commit}/pulls`), all(`${here}/issues?state=open&creator=${owner}`)]);
const pull = pulls.find((candidate) => candidate.merge_commit_sha === commit);
const works = issues.flatMap((issue) => toWork(issue, owner) ?? []);
const work = pull && works.find(({ number }) => number === linkOf(pull.body));
// An item stays open until its criteria are met, so a run that was lost is made up for by the next one.
const due = [];
for (const other of works) {
  const criteria = criteriaOf(other).filter(({ marks }) => marks.includes('post-merge'));
  if (criteria.length && other.record.state.branch && await holds(other.record)) due.push(...criteria);
}

const run = { jobs: resultsOf(input('needs')), reported: input('reported').split(',').map((name) => name.trim()), ...readReports(input('reports')) };
const unknown = run.reported.filter((name) => !(name in run.jobs));
if (unknown.length) throw new Error(`A job in "reported" is not in "needs": ${unknown.join(', ')}`);
const failures = failuresOf({ ...run, criteria: due, unreadable: work && !work.record ? [work.number] : [] });
const defects = (await all(`${here}/issues?state=open&labels=${DEFECT.name}`)).filter(({ user }) => user?.login === BOT);
const { fresh, known, gone, unproven } = compare(failures, defects, provenBy({ ...run, criteria: due, readable: works.filter(({ record }) => record).map(({ number }) => number) }));

if (fresh.length && !await unlessMissing(api(`${here}/labels/${DEFECT.name}`))) await api(`${here}/labels`, { method: 'POST', body: DEFECT });
const opened = [];
for (const [item, group] of Map.groupBy(fresh, (failure) => failure.item ?? work?.number)) {
  const text = report(group, { item, pull: pull?.number, commit, run: page, criteria: [...due, ...(work ? criteriaOf(work) : [])] });
  const { number, labels } = await api(`${here}/issues`, { method: 'POST', body: { ...text, labels: [DEFECT.name] } });
  if (!labels.some(({ name }) => name === DEFECT.name)) throw new Error(`#${number} was opened, but not its label "${DEFECT.name}". A record without the label does not hold up a release.`);
  opened.push(number);
}

const note = (number, body) => api(`${here}/issues/${number}/comments`, { method: 'POST', body: { body } });
async function close(number, reason) {
  await note(number, reason);
  await api(`${here}/issues/${number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
}
for (const number of known) await note(number, `The failure is in commit ${commit} as well: ${page}`);
// A failure that is not in an older commit may have come after it.
const counts = gone.length + unproven.length > 0 && ended(run) && run.problems.length === 0 && (await api(`${here}/commits/${encodeURIComponent(branchOfRun)}`)).sha === commit;
const [settled, doubtful] = counts ? [gone, unproven] : [[], []];
for (const number of settled) await close(number, `This failure is not in commit ${commit}: ${page}`);
for (const number of doubtful) await note(number, `The failure did not show in commit ${commit}, but neither did its correction: ${page}\n\nIts test may have been skipped, renamed or removed. So the record stays open. Close it yourself if you are sure that the failure is gone.`);
// Missing documentation and what a person has found by hand show in no test. The pull request that puts it right closes the record.
const fixes = work?.record?.state.fixes;
if (fixes && work.record.state.branch === pull.head.ref) {
  const found = await unlessMissing(api(`${here}/issues/${fixes.number}`));
  if (found?.state === 'open' && linkOf(found.body) === work.number && (fixes.label === DEBT.name || found.user?.login !== BOT)) await close(found.number, `Corrected with #${pull.number}.`);
}

const list = (numbers) => numbers.map((number) => `#${number}`).join(', ');
const result = failures.length ? 'failed' : 'passed';
show(
  `## After the merge: ${result}`, '', ...failures.map(({ name }) => `- ${quoted(name)}`),
  ...(failures.length ? ['', `Record of the failure: ${list([...opened, ...known])}`] : []), ...(settled.length ? ['', `Closed, because nothing of it is left: ${list(settled)}`] : []),
  ...(doubtful.length ? ['', `Still open, because no correction was seen: ${list(doubtful)}`] : []),
);
console.log(`After the merge: ${result}`);
if (failures.length) fail(`${failures.length} failures, record ${list([...opened, ...known])}: ${failures.map(({ name }) => name).join('; ')}`);
