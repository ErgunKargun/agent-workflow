/** The work items of a project as they stand on GitHub. */
import { describe } from '../decide.mjs';
import { listRecords, readAfter } from './after.mjs';
import { ROLES } from './config.mjs';
import { pathOf, readDesign, readRequirements } from './documents.mjs';
import { all, api, fileOn, hubOf, placeOf, together, unlessMissing, withClaim } from './github.mjs';
import { DEBT } from './labels.mjs';
import { approvals, EMPTY, linkOf, ownPull, render, toWork } from './record.mjs';
import { readRuns, saveRun } from './runs.mjs';
import { failures, neededRoles, stageOf } from './stage.mjs';
import { withLock } from './store.mjs';

/** What the merge gate asks for as well, see action.yml. */
export const GATE = { reviewer: 'chatgpt-codex-connector[bot]', maxRounds: 10 };

const same = (a, b) => a?.toLowerCase() === b.toLowerCase();

export async function readWork(project, number) {
  const { path, owner, options } = placeOf(project);
  const issue = await unlessMissing(api('GET', `${path}/issues/${number}`, {}, options));
  if (!issue) throw new Error(`#${number} bulunamadı.`);
  const work = toWork(issue, owner);
  if (!work) throw new Error(`#${number} bir iş kaydı değil. Yalnızca aw new ile, depo sahibinin hesabından açılan Issue sayılır.`);
  return work;
}

/** Whether everybody can read the repository, and with it the work items. */
export async function isPublic(project) {
  const { path, options } = placeOf(project);
  return !(await api('GET', path, {}, options)).private;
}

/** The open work items, newest first. */
export async function listWork(project) {
  const { path, owner, options } = placeOf(project);
  return (await all(`${path}/issues`, { state: 'open', creator: owner }, options)).flatMap((issue) => toWork(issue, owner) ?? []);
}

const plain = (title) => title.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');

/** Opens a work item, or finds the open one with the same title. */
export async function createWork(project, { type, title, request }) {
  const { path, owner, options } = placeOf(project);
  const [works, { login }] = await together([listWork(project), api('GET', 'user', {}, options)]);
  const known = works.find((work) => plain(work.title) === plain(title));
  if (known) return { ...known, found: true };
  if (!same(login, owner)) throw new Error(`İş kaydı açılmadı: gh ${login} hesabıyla çalışıyor, ama yalnızca deponun sahibi ${owner} iş açabilir. Hesabı değiştirmek için: gh auth switch`);
  const issue = await api('POST', `${path}/issues`, { title: title.trim(), body: render({ state: { ...EMPTY, type }, request, requirements: null, design: null }) }, options);
  return { ...toWork(issue, owner), found: false };
}

/** What everybody may know about a run. `commit` is what the role found at its start, if the files were just that. The reason of a failure can hold file names, so it stays on this computer. */
const entryOf = ({ id, role, model, effort, startedAt, endedAt, earlier, before, problem, tokens }, env) => ({
  id, role, model, effort, startedAt, commit: before && Object.keys(before.dirty).length === 0 ? before.head : null, minutes: endedAt ? Math.max(1, Math.round((earlier + endedAt - startedAt) / 60_000)) : null, failed: Boolean(problem), tokens, env,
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
  if (!work.record) throw new Error(`#${number} içindeki kayıt okunamıyor. Issue'nun düzenleme geçmişinden son sağlam metni geri yükle.`);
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
  if (basisOf(record) !== basisOf(now)) throw new Error(`#${number} bu sırada başka bir kopyada değişti. Durum: aw status ${number}. Burada sürdürmek için: aw resume ${number}`);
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
    console.error(`agent-workflow: #${work.number} kaydı GitHub'da güncellenemedi, sonraki komutta yeniden denenir: ${error.message}`);
    return { ...work, record };
  });
}

/** Saves a run and shows it in its work item, so that other copies know of it. When GitHub is away, the next command that reads the item catches up. */
export async function recordRun(project, run) {
  saveRun(project.folder, run);
  if (run.work) await syncRuns(project, run.work).catch((error) => console.error(`agent-workflow: ${error.message}`));
}

/** The checks of a commit. The narrow key of the user's computer may not read them; then the jobs of GitHub Actions take their place. */
async function checksOf({ path, options }, sha) {
  try {
    return await all(`${path}/commits/${sha}/check-runs`, {}, { pick: (page) => page.check_runs, ...options });
  } catch (error) {
    if (error.status !== 403) throw error;
    const runs = await all(`${path}/actions/runs`, { head_sha: sha }, { pick: (page) => page.workflow_runs, ...options });
    const jobs = await together(runs.map(async (run) => {
      const found = await all(`${path}/actions/runs/${run.id}/jobs`, {}, { pick: (page) => page.jobs, ...options });
      return found.length ? found : [run]; // It waits for its first job.
    }));
    return jobs.flat();
  }
}

/** How many conversations of a pull request are open. REST does not know it, and the cloud has an address of its own instead of GraphQL. */
async function openThreads({ path, repository, options }, number, environment) {
  if (environment === 'cloud') return (await api('GET', `${path}/pulls/${number}/ccr/review_threads`, {}, options)).filter((thread) => !thread.resolved).length;
  const [owner, name] = repository.split('/');
  const query = 'query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{isResolved}}}}}';
  let open = 0;
  for (let after = null; ; ) {
    const { data } = await api('POST', 'graphql', { query, variables: { owner, name, number, after } }, options);
    const { nodes, pageInfo } = data.repository.pullRequest.reviewThreads;
    open += nodes.filter((thread) => !thread.isResolved).length;
    if (!pageInfo.hasNextPage) return open;
    after = pageInfo.endCursor;
  }
}

/** Every pull request of a branch. */
export function pullsOf(project, branch) {
  const { path, owner, options } = placeOf(project);
  return all(`${path}/pulls`, { state: 'all', head: `${owner}:${branch}` }, options);
}

/** The pull request of a work item, or null. GitHub calls a merged one "closed" as well. */
export async function pullOf(project, { record }) {
  const pull = record?.state.branch ? ownPull(record, await pullsOf(project, record.state.branch)) : null;
  return pull ? { ...pull, state: pull.merged_at ? 'merged' : pull.state } : null;
}

async function readPull(project, work) {
  const pull = await pullOf(project, work);
  if (!pull) return null;
  const { number } = work;
  const { number: id, html_url: url, title, body, state, draft, head: { sha } } = pull;
  const known = { number: id, url, title, body, state, draft, head: sha, linked: linkOf(body) === number, ...(state === 'merged' && { merged: { sha: pull.merge_commit_sha, at: pull.merged_at } }) };
  if (state !== 'open' || draft) return known;
  const place = placeOf(project);
  const { path, options } = place;
  const [checks, statuses, comments, reviews, files, unresolvedThreads, requirements, design] = await together([
    checksOf(place, sha), all(`${path}/commits/${sha}/status`, {}, { pick: (page) => page.statuses, ...options }), all(`${path}/issues/${id}/comments`, {}, options),
    all(`${path}/pulls/${id}/reviews`, {}, options), all(`${path}/pulls/${id}/files`, {}, options), openThreads(place, id, project.environment),
    ...['requirements', 'design'].map((name) => fileOn(hubOf(project), pathOf(number, name), sha)),
  ]);
  return { ...known, documents: { requirements, design }, ...describe({ pull, repository: place.repository, checks, statuses, comments, reviews, files, unresolvedThreads }) };
}

/** What the design says about the job. */
export const planOf = ({ requirements, design }, number) => readDesign(design ?? '', readRequirements(requirements ?? '', number).ids);

/** Everything `stageOf` needs to know about a work item. */
export async function readFacts(project, work) {
  const { number, open, done, record } = work;
  const facts = { number, open, done, record, approved: record ? approvals(record) : {}, failed: null, branch: false, pull: null, missing: [], debt: false, after: null };
  if (!record || !open) return facts;
  const { runs, retried, branch, fixes } = record.state;
  const plan = planOf(record, number);
  // A correction is a new round: what the roles did before it says nothing about it.
  const round = fixes ? runs.filter(({ startedAt }) => startedAt >= fixes.since) : runs;
  facts.failed = ROLES.find((role) => failures(round, role, retried[role]) > (project.config.agents[role].retries ?? 0)) ?? null;
  facts.missing = neededRoles(plan, round, fixes);
  if (!branch) return facts;
  const { path, options } = placeOf(project);
  const [refs, pull, records] = await together([
    api('GET', `${path}/git/matching-refs/heads/${branch}`, {}, options), readPull(project, work), plan.docs === 'yes' && !fixes ? listRecords(hubOf(project)) : [],
  ]);
  const debt = records.some(({ item, label }) => item === number && label === DEBT.name);
  const after = pull?.state === 'merged' ? await readAfter(hubOf(project), project.defaultBranch, work, pull, project.rules) : null;
  // What is owed is written down and gets a pull request of its own.
  return { ...facts, branch: refs.some(({ ref }) => ref === `refs/heads/${branch}`), pull, debt, after, missing: neededRoles({ ...plan, docs: debt ? 'no' : plan.docs }, round, fixes) };
}

/** Where a work item stands. */
export async function readStage(project, work) {
  const facts = await readFacts(project, work);
  const { checks, agents } = project.rules;
  return { ...stageOf(facts, { ...GATE, checks, documentation: agents.documentation.write }), pull: facts.pull, missing: facts.missing };
}
