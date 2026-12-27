/** The work items of a project as they stand on GitHub. */
import { describe } from '../decide.mjs';
import { ROLES } from './config.mjs';
import { pathOf, readDesign, readRequirements } from './documents.mjs';
import { all, api, repositoryOf, together } from './github.mjs';
import { approvals, EMPTY, linkOf, render, toWork } from './record.mjs';
import { readRuns } from './runs.mjs';
import { failures, neededRoles, stageOf } from './stage.mjs';
import { withLock } from './store.mjs';

/** What the merge gate asks for as well, see action.yml. */
const GATE = { reviewer: 'chatgpt-codex-connector[bot]', maxRounds: 5 };

/** Where a project lives on GitHub, and how long a request for it may take. */
export function placeOf({ root, within }) {
  const repository = repositoryOf(root);
  if (!repository) throw new Error('İş kaydı GitHub\'da durur, ama bu projenin origin adresi GitHub\'da değil.');
  return { path: `repos/${repository}`, repository, owner: repository.split('/')[0], options: { within } };
}

const same = (a, b) => a?.toLowerCase() === b.toLowerCase();

export async function readWork(project, number) {
  const { path, owner, options } = placeOf(project);
  const issue = await api('GET', `${path}/issues/${number}`, {}, options).catch((error) => { throw error.status === 404 ? new Error(`#${number} bulunamadı.`) : error; });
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

/** What everybody may know about a run. The reason of a failure can hold file names, so it stays on this computer. */
const entryOf = ({ id, role, model, effort, startedAt, endedAt, earlier, problem, tokens }, env) => ({
  id, role, model, effort, startedAt, minutes: endedAt ? Math.max(1, Math.round((earlier + endedAt - startedAt) / 60_000)) : null, failed: Boolean(problem), tokens, env,
});

/** The record with the runs of this computer, whether they are new or have ended since. */
function withRuns(record, project, number) {
  const runs = new Map(record.state.runs.map((run) => [run.id, run]));
  for (const run of readRuns(project.folder).sort((a, b) => a.startedAt - b.startedAt)) if (run.work === number) runs.set(run.id, entryOf(run, project.environment));
  return { ...record, state: { ...record.state, runs: [...runs.values()] } };
}

/**
 * Changes a record after reading it again, so that nothing another session wrote is lost.
 * @param change gets the record and returns the new one
 * @param issue what changes in the issue itself, such as its state
 */
export function changeWork(project, number, change, issue = {}) {
  const { path, owner, options } = placeOf(project);
  return withLock(project.folder, `work-${number}`, async () => {
    const work = await readWork(project, number);
    if (!work.record) throw new Error(`#${number} içindeki kayıt okunamıyor. Issue'nun düzenleme geçmişinden son sağlam metni geri yükle.`);
    const body = render(change(withRuns(work.record, project, number)));
    if (body === render(work.record) && Object.keys(issue).length === 0) return work;
    return toWork(await api('PATCH', `${path}/issues/${number}`, { body, ...issue }, options), owner);
  });
}

/** Writes the runs of this computer into the record. What GitHub missed because it was away is caught up here too. */
export const syncRuns = (project, number) => changeWork(project, number, (record) => record);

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

/** The pull request of a branch: the open one, else the merged one, else the last one that was closed. */
export async function findPull(project, branch) {
  const { path, owner, options } = placeOf(project);
  const pulls = await all(`${path}/pulls`, { state: 'all', head: `${owner}:${branch}` }, options);
  const pull = pulls.find((p) => p.state === 'open') ?? pulls.find((p) => p.merged_at) ?? pulls[0];
  return pull ? { ...pull, state: pull.merged_at ? 'merged' : pull.state } : null;
}

/** The text of a file in a commit on GitHub, or null when it is not there. */
async function fileOn({ path, options }, file, ref) {
  const found = await api('GET', `${path}/contents/${file}`, { ref }, options).catch((error) => { if (error.status === 404) return null; throw error; });
  return found && Buffer.from(found.content, 'base64').toString('utf8');
}

/** The open issues with a label that name a work item, whoever opened them. */
export async function issuesOf(project, number, label) {
  const { path, options } = placeOf(project);
  return (await all(`${path}/issues`, { state: 'open', labels: label }, options)).filter((issue) => !issue.pull_request && linkOf(issue.body) === number);
}

/** @param number the work item the branch belongs to */
async function readPull(project, number, branch) {
  const pull = await findPull(project, branch);
  if (!pull) return null;
  const { number: id, html_url: url, title, body, state, draft, head: { sha } } = pull;
  const known = { number: id, url, title, body, state, draft, head: sha, linked: linkOf(body) === number };
  if (state !== 'open' || draft) return known;
  const place = placeOf(project);
  const { path, options } = place;
  const [checks, { statuses }, comments, reviews, files, unresolvedThreads, requirements, design] = await together([
    checksOf(place, sha), api('GET', `${path}/commits/${sha}/status`, {}, options), all(`${path}/issues/${id}/comments`, {}, options),
    all(`${path}/pulls/${id}/reviews`, {}, options), all(`${path}/pulls/${id}/files`, {}, options), openThreads(place, id, project.environment),
    ...['requirements', 'design'].map((name) => fileOn(place, pathOf(number, name), sha)),
  ]);
  return { ...known, documents: { requirements, design }, ...describe({ pull, repository: place.repository, checks, statuses, comments, reviews, files, unresolvedThreads }) };
}

/** What the design says about the job. */
export const planOf = ({ requirements, design }, number) => readDesign(design ?? '', readRequirements(requirements ?? '', number).ids);

/** Everything `stageOf` needs to know about a work item. */
export async function readFacts(project, work) {
  const { number, open, done, record } = work;
  const facts = { number, open, done, record, approved: record ? approvals(record) : {}, failed: null, branch: false, pull: null, missing: [], debt: false };
  if (!record || !open) return facts;
  const { runs, retried, branch } = record.state;
  const plan = planOf(record, number);
  facts.failed = ROLES.find((role) => failures(runs, role, retried[role]) > (project.config.agents[role].retries ?? 0)) ?? null;
  facts.missing = neededRoles(plan, runs);
  if (!branch) return facts;
  const { path, options } = placeOf(project);
  const [refs, pull, debts] = await together([
    api('GET', `${path}/git/matching-refs/heads/${branch}`, {}, options), readPull(project, number, branch), plan.docs === 'yes' ? issuesOf(project, number, 'docs-debt') : [],
  ]);
  const debt = debts.length > 0;
  // What is owed is written down and gets a pull request of its own.
  return { ...facts, branch: refs.some(({ ref }) => ref === `refs/heads/${branch}`), pull, debt, missing: neededRoles({ ...plan, docs: debt ? 'no' : plan.docs }, runs) };
}

/** Where a work item stands. */
export async function readStage(project, work) {
  const facts = await readFacts(project, work);
  const { checks, agents } = project.rules;
  return { ...stageOf(facts, { ...GATE, checks, documentation: agents.documentation.write }), pull: facts.pull, missing: facts.missing };
}
