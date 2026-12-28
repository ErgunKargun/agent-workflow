/** Pull requests as they stand on GitHub. A `project` is anything placeOf in github.mjs understands, so also a repository without a working copy. */
import { describe } from '../decide.mjs';
import { push } from './branches.mjs';
import { commitOf } from './git.mjs';
import { all, api, placeOf, together } from './github.mjs';
import { ownPull } from './record.mjs';
import { run } from './run.mjs';

/** The job of the gate. In projects whose gate still has pull_request_target it shows among the checks of a pull request, where it would wait for itself. action.yml has the same name. */
export const GATE_JOB = 'gate';

/** The checks of a commit. The narrow key of the user's computer may not read them; then the jobs of GitHub Actions take their place. */
async function checksOf({ path, options }, sha) {
  try {
    return await all(`${path}/commits/${sha}/check-runs`, {}, { pick: (page) => page.check_runs, ...options });
  } catch (error) {
    if (error.status !== 403) throw error;
    const runs = await all(`${path}/actions/runs`, { head_sha: sha }, { pick: (page) => page.workflow_runs, ...options });
    const jobs = await together(runs.map(async (run) => {
      const found = await all(`${path}/actions/runs/${run.id}/jobs`, {}, { pick: (page) => page.jobs, ...options });
      return found.length || run.conclusion === 'cancelled' ? found : [run]; // It waits for its first job.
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

/** GitHub calls a merged one "closed" as well. */
const withState = (pull) => (pull ? { ...pull, state: pull.merged_at ? 'merged' : pull.state } : null);

/**
 * The pull request of a branch that is used once: the open one, else the merged one, else the last one that was closed. For a work item see pullOf.
 * @param counts says of each one whether it may be meant
 */
export async function findPull(project, branch, counts = () => true) {
  const pulls = (await pullsOf(project, branch)).filter(counts);
  return withState(pulls.find((p) => p.state === 'open') ?? pulls.find((p) => p.merged_at) ?? pulls[0]);
}

/** The pull request of a work item, or null. */
export async function pullOf(project, { record }) {
  return record?.state.branch ? withState(ownPull(record, await pullsOf(project, record.state.branch))) : null;
}

/** What the checks and the review say about an open pull request, in the form the rules work with. */
export async function readReview(project, pull) {
  const place = placeOf(project);
  const { path, repository, options } = place;
  const { number, head: { sha } } = pull;
  const [checks, statuses, comments, reviews, files, unresolvedThreads] = await together([
    checksOf(place, sha), all(`${path}/commits/${sha}/status`, {}, { pick: (page) => page.statuses, ...options }), all(`${path}/issues/${number}/comments`, {}, options),
    all(`${path}/pulls/${number}/reviews`, {}, options), all(`${path}/pulls/${number}/files`, {}, options), openThreads(place, number, project.environment),
  ]);
  return describe({ pull, repository, checks: checks.filter(({ name }) => name !== GATE_JOB), statuses, comments, reviews, files, unresolvedThreads });
}

/** The headings the user wants in every pull request, in Turkish or in English. templates/pull_request_template.md has the same. */
export const PULL_HEADINGS = [['Özet', 'Summary'], ['Gereksinimler', 'Requirements'], ['Teknik değişiklikler', 'Technical changes'], ['Testler', 'Tests'], ['Bilinen riskler', 'Known risks'], ['Bozucu değişiklikler', 'Breaking changes'], ['Doküman etkisi', 'Documentation impact']];

/** Stops when a description lacks one of them. An empty one leaves everything as it is. */
export function checkHeadings(text) {
  const missing = text ? PULL_HEADINGS.filter((names) => !names.some((name) => new RegExp(`^#+\\s+${name}\\s*$`, 'im').test(text))) : [];
  if (missing.length) throw new Error(`PR açıklamasında eksik başlıklar: ${missing.map((names) => names.join(' / ')).join(', ')}`);
}

/** Opens a draft for the review, or makes a draft of it again. REST has no way to do it; the cloud offers addresses of its own, elsewhere `gh` does it. */
export async function markReady(project, number, ready = true) {
  const { path, repository, options } = placeOf(project);
  if (project.environment === 'cloud') return api('POST', `${path}/pulls/${number}/ccr/${ready ? 'ready_for_review' : 'convert_to_draft'}`, {}, options);
  const { code, stderr } = await run('gh', ['pr', 'ready', String(number), '--repo', repository, ...(ready ? [] : ['--undo'])], { timeoutMs: 60_000 });
  if (code !== 0) throw new Error(`PR #${number} ${ready ? 'incelemeye açılamadı' : 'taslağa çevrilemedi'}: ${stderr.trim() || 'cevap gelmedi'}`);
}

/**
 * Sends a finished branch to the review: pushes it, then opens its pull request or updates the open one.
 * @param folder the working copy that has the branch
 * @param base the branch it is made for
 * @param pull the open pull request, as findPull returns it, or null
 */
export async function sendPull(project, { folder, branch, base, pull, title, body }) {
  // The review starts again when a pull request stops being a draft. Without new commits there is nothing to review.
  const isNew = commitOf(folder, `refs/heads/${branch}`) !== pull?.head.sha;
  if (pull && !pull.draft && isNew) await markReady(project, pull.number, false);
  await push(folder, branch);
  const { path, options } = placeOf(project);
  const content = { ...(title && { title }), body };
  const { number, html_url: url } = await (pull ? api('PATCH', `${path}/pulls/${pull.number}`, content, options) : api('POST', `${path}/pulls`, { ...content, head: branch, base }, options));
  if (pull && (pull.draft || isNew)) await markReady(project, pull.number);
  return { number, url };
}
