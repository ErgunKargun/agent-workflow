import { compare, ended, failuresOf, report } from '../../scripts/defect.mjs';
import { readRequirements } from '../../scripts/documents.mjs';
import { DEBT, DEFECT } from '../../scripts/labels.mjs';
import { linkOf, toWork } from '../../scripts/record.mjs';
import { all, api, input, owner, repository, unlessMissing } from '../hub.mjs';
import { fail, page, quoted, show } from '../output.mjs';
import { readReports, resultsOf } from '../reports.mjs';

const commit = process.env.GITHUB_SHA;
const here = `repos/${repository}`;

/** Whether the merge of a branch is part of this commit. */
async function holds(branch) {
  const merged = (await all(`${here}/pulls?state=closed&head=${encodeURIComponent(`${owner}:${branch}`)}`)).find((pull) => pull.merged_at);
  return Boolean(merged) && (merged.merge_commit_sha === commit || ['ahead', 'identical'].includes((await api(`${here}/compare/${merged.merge_commit_sha}...${commit}`)).status));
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
  if (criteria.length && other.record.state.branch && await holds(other.record.state.branch)) due.push(...criteria);
}

const run = { jobs: resultsOf(input('needs')), reported: input('reported').split(',').map((name) => name.trim()), ...readReports(input('reports')) };
const unknown = run.reported.filter((name) => !(name in run.jobs));
if (unknown.length) throw new Error(`"reported" içindeki iş "needs" içinde yok: ${unknown.join(', ')}`);
const failures = [
  ...failuresOf({ ...run, criteria: due }),
  ...(work && !work.record ? [{ name: `#${work.number} kaydı okunamadı, kriterleri bilinmiyor`, criterion: null }] : []),
];
const defects = (await all(`${here}/issues?state=open&labels=${DEFECT.name}`)).filter(({ user }) => user?.login === 'github-actions[bot]');
const { fresh, known, gone } = compare(failures, defects);

if (fresh.length && !await unlessMissing(api(`${here}/labels/${DEFECT.name}`))) await api(`${here}/labels`, { method: 'POST', body: DEFECT });
const opened = [];
for (const [item, group] of Map.groupBy(fresh, (failure) => failure.item ?? work?.number)) {
  const text = report(group, { item, pull: pull?.number, commit, run: page, criteria: [...due, ...(work ? criteriaOf(work) : [])] });
  const { number, labels } = await api(`${here}/issues`, { method: 'POST', body: { ...text, labels: [DEFECT.name] } });
  if (!labels.some(({ name }) => name === DEFECT.name)) throw new Error(`#${number} açıldı, ama "${DEFECT.name}" etiketi konamadı. Etiketsiz kayıt sürümü durdurmaz.`);
  opened.push(number);
}

const note = (number, body) => api(`${here}/issues/${number}/comments`, { method: 'POST', body: { body } });
async function close(number, reason) {
  await note(number, reason);
  await api(`${here}/issues/${number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
}
for (const number of known) await note(number, `Hata ${commit} commit'inde de var: ${page}`);
const settled = ended(run) && run.problems.length === 0 ? gone : [];
for (const number of settled) await close(number, `Bu hata ${commit} commit'inde yok: ${page}`);
// The pull request that pays a debt of documentation has no test that could show it.
const paid = work?.record?.state.fixes;
if (paid?.label === DEBT.name && work.record.state.branch === pull.head.ref) {
  const debt = await unlessMissing(api(`${here}/issues/${paid.number}`));
  if (debt?.state === 'open' && linkOf(debt.body) === work.number) await close(debt.number, `Doküman #${pull.number} ile geldi.`);
}

const list = (numbers) => numbers.map((number) => `#${number}`).join(', ');
const result = failures.length ? 'geçmedi' : 'geçti';
show(
  `## Birleştirme sonrası: ${result}`, '', ...failures.map(({ name }) => `- ${quoted(name)}`),
  ...(failures.length ? ['', `Hata kaydı: ${list([...opened, ...known])}`] : []), ...(settled.length ? ['', `Hatası kalmadığı için kapatıldı: ${list(settled)}`] : []),
);
console.log(`Birleştirme sonrası: ${result}`);
if (failures.length) fail(`${failures.length} hata, kaydı ${list([...opened, ...known])}: ${failures.map(({ name }) => name).join('; ')}`);
