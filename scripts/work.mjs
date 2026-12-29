/** The work items of a project as they stand on GitHub. */
import { missingRoles, roundOf } from '../decide.mjs';
import { readAfter } from './after.mjs';
import { ROLES } from './config.mjs';
import { pathOf, planOf } from './documents.mjs';
import { all, api, fileOn, hubOf, placeOf, together, unlessMissing, withClaim } from './github.mjs';
import { DEBT } from './labels.mjs';
import { readPortfolio } from './portfolio.mjs';
import { pullOf, readReview } from './pulls.mjs';
import { approvals, EMPTY, linkOf, owed, render, toWork } from './record.mjs';
import { readRuns, saveRun } from './runs.mjs';
import { failures, stageOf } from './stage.mjs';
import { withLock } from './store.mjs';

/** What the merge gate asks for as well, see action.yml. */
export const GATE = { reviewer: 'chatgpt-codex-connector[bot]', maxRounds: 10 };

const same = (a, b) => a?.toLowerCase() === b.toLowerCase();

export async function readWork(project, number) {
  const { path, owner, options } = placeOf(project);
  const issue = await unlessMissing(api('GET', `${path}/issues/${number}`, {}, options));
  if (!issue) throw new Error(`#${number} was not found.`);
  const work = toWork(issue, owner);
  if (!work) throw new Error(`#${number} is not a work item. Only an issue that aw new opened from the account of the repository's owner counts.`);
  return work;
}

/** The open work items, newest first. */
export async function listWork(project) {
  const { path, owner, options } = placeOf(project);
  return (await all(`${path}/issues`, { state: 'open', creator: owner }, options)).flatMap((issue) => toWork(issue, owner) ?? []);
}

const plain = (title) => title.trim().replace(/\s+/g, ' ').toLowerCase();

/** Opens a work item, or finds the open one with the same title. */
export async function createWork(project, { type, title, request }) {
  const { path, owner, options } = placeOf(project);
  const [works, { login }] = await together([listWork(project), api('GET', 'user', {}, options)]);
  const known = works.find((work) => plain(work.title) === plain(title));
  if (known) return { ...known, found: true };
  if (!same(login, owner)) throw new Error(`The work item was not opened: gh works with the account ${login}, but only the owner of the repository, ${owner}, can open one. To change the account: gh auth switch`);
  const issue = await api('POST', `${path}/issues`, { title: title.trim(), body: render({ state: { ...EMPTY, type }, request, requirements: null, design: null }) }, options);
  return { ...toWork(issue, owner), found: false };
}

/** What everybody may know about a run. `commit` is what the role found at its start, if the files were just that. The reason of a failure can hold file names, so it stays on this computer. */
export const entryOf = ({ id, role, model, effort, version, startedAt, endedAt, earlier, before, problem, tokens }, env) => ({
  id, role, model, effort, version, startedAt, commit: before && Object.keys(before.dirty).length === 0 ? before.head : null, minutes: endedAt ? Math.max(1, Math.round((earlier + endedAt - startedAt) / 60_000)) : null, failed: Boolean(problem), tokens, env,
});

/** The record with the runs of this computer, whether they are new or have ended since. */
function withRuns(record, project, number) {
  const runs = new Map(record.state.runs.map((run) => [run.id, run]));
  for (const run of readRuns(project.folder).sort((a, b) => a.startedAt - b.startedAt)) if (run.work === number) runs.set(run.id, entryOf(run, project.environment));
  return { ...record, state: { ...record.state, runs: [...runs.values()] } };
}

/** The record as it stands now, with the runs of this computer. */
async function readNow(project, number) {
  const work = await readWork(project, number);
  if (!work.record) throw new Error(`The record in #${number} cannot be read. Restore the last good text from the edit history of the issue.`);
  return { work, record: withRuns(work.record, project, number) };
}

/**
 * Changes a record after reading it again, so that nothing another session wrote is lost, in this copy or in another one.
 * @param change gets the record and returns the new one
 * @param issue what changes in the issue itself, such as its state
 */
export function changeWork(project, number, change, issue = {}) {
  const { path, owner, options } = placeOf(project);
  // The sessions of this computer wait for each other here, which costs no request.
  return withLock(project.folder, `work-${number}`, () => withClaim(`${path}/issues/${number}`, owner, options, async (left) => {
    const { work, record } = await readNow({ ...project, within: left() }, number);
    const body = render(change(record));
    if (body === render(work.record) && Object.keys(issue).length === 0) return work;
    return toWork(await api('PATCH', `${path}/issues/${number}`, { body, ...issue }, { within: left() }), owner);
  }));
}

/** Everything in a record that a step goes by. What the roles are doing changes nothing about it. */
const basisOf = ({ state: { runs, retried, ...state }, ...texts }) => JSON.stringify([state, texts]);

/**
 * Stops a change that was decided on before the record was read again, when another copy has written something else since.
 * @param work the item as the step has seen it
 * @param now the record as it is inside `changeWork`
 */
export function unchanged({ number, record }, now) {
  if (basisOf(record) !== basisOf(now)) throw new Error(`#${number} has meanwhile changed in another copy. State: aw status ${number}. To go on here: aw resume ${number}`);
  return now;
}

/** Writes the runs of this computer into the record. What GitHub missed because it was away is caught up here too. */
export async function syncRuns(project, number) {
  const { work, record } = await readNow(project, number);
  return render(record) === render(work.record) ? work : changeWork(project, number, (now) => now);
}

/**
 * The same for a command that only tells how an item stands. While GitHub takes no change, the item still says here what the roles of this computer have done.
 * Otherwise a role that is through would be started again.
 */
export async function catchUp(project, work) {
  const record = work.record && withRuns(work.record, project, work.number);
  if (!record || render(record) === render(work.record)) return work;
  return changeWork(project, work.number, (now) => now).catch((error) => {
    console.error(`agent-workflow: the record of #${work.number} could not be updated on GitHub, the next command tries again: ${error.message}`);
    return { ...work, record };
  });
}

/** Saves a run and shows it in its work item, so that other copies know of it. When GitHub is away, the next command that reads the item catches up. */
export async function recordRun(project, run) {
  saveRun(project.folder, run);
  if (run.work) await syncRuns(project, run.work).catch((error) => console.error(`agent-workflow: ${error.message}`));
}

async function readPull(project, work) {
  const pull = await pullOf(project, work);
  if (!pull) return null;
  const { number } = work;
  const { number: id, html_url: url, title, body, state, draft, head: { sha } } = pull;
  const known = { number: id, url, title, body, state, draft, head: sha, linked: linkOf(body) === number, ...(state === 'merged' && { merged: { sha: pull.merge_commit_sha, at: pull.merged_at } }) };
  if (state !== 'open' || draft) return known;
  const [requirements, design, review] = await together([...['requirements', 'design'].map((name) => fileOn(hubOf(project), pathOf(number, name), sha)), readReview(project, pull)]);
  return { ...known, documents: { requirements, design }, ...review };
}

/** Everything `stageOf` needs to know about a work item. */
export async function readFacts(project, work) {
  const { number, open, done, record } = work;
  const facts = { number, open, done, record, approved: record ? approvals(record) : {}, failed: null, branch: false, pull: null, missing: [], debt: false, after: null, portfolio: null };
  if (!record || !open) return facts;
  const { retried, branch, fixes } = record.state;
  facts.failed = ROLES.find((role) => failures(roundOf(record.state), role, retried[role]) > (project.config.agents[role].retries ?? 0)) ?? null;
  facts.missing = missingRoles(work);
  if (!branch) return facts;
  const { path, owner, options } = placeOf(project);
  const [refs, pull, debts] = await together([
    api('GET', `${path}/git/matching-refs/heads/${branch}`, {}, options), readPull(project, work), planOf(record, number).docs === 'yes' && !fixes ? all(`${path}/issues`, { state: 'open', labels: DEBT.name }, options) : [],
  ]);
  const debt = owed(debts, owner).includes(number);
  const after = pull?.state === 'merged' ? await readAfter(hubOf(project), project.defaultBranch, work, pull, project.rules) : null;
  const portfolio = after?.release?.state === 'done' ? await readPortfolio(project, after.release.tag) : null;
  // What is owed is written down and gets a pull request of its own.
  return { ...facts, branch: refs.some(({ ref }) => ref === `refs/heads/${branch}`), pull, debt, after, portfolio, missing: missingRoles({ number, record, debt }) };
}

/** Where a work item stands. */
export async function readStage(project, work) {
  const facts = await readFacts(project, work);
  const { checks, agents } = project.rules;
  return { ...stageOf(facts, { ...GATE, checks, documentation: agents.documentation.write }), pull: facts.pull, missing: facts.missing, portfolio: facts.portfolio };
}
