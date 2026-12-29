/** Talks to GitHub through the `gh` command, so no key ever passes through this code. */
import { setTimeout as sleep } from 'node:timers/promises';
import { git } from './git.mjs';
import { run } from './run.mjs';

/** The repository on GitHub "origin" points to, as "owner/name", or null. */
export function repositoryOf(root) {
  const address = git(root, ['config', '--get', 'remote.origin.url'])?.trim() ?? '';
  // "github.com-work" is the usual name for a second account in the settings of SSH.
  return /^(?:[\w+]+:\/\/)?(?:[^/@]+@)?(?:ssh\.)?github\.com(?:-[\w-]+)?(?::\d+)?[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(address)?.[1] ?? null;
}

/** Every request asks where it goes, so the address is read from Git once for each working copy. */
const addresses = new Map();
function addressOf(root) {
  if (!addresses.get(root)) addresses.set(root, repositoryOf(root));
  return addresses.get(root);
}

/** Where a project lives on GitHub, and how long a request for it may take. One without a working copy names its `repository`. */
export function placeOf({ root, within, repository = addressOf(root) }) {
  if (!repository) throw new Error('Work items are kept on GitHub, but the origin of this project is not there.');
  return { path: `repos/${repository}`, repository, owner: repository.split('/')[0], options: { within } };
}

const json = (text) => (text.trim() ? JSON.parse(text) : null);
/** What `gh api --include` prints: the code, the headers, an empty line and the answer. */
function withHead(text) {
  const [, code, headers, body] = /^HTTP\/\S+ (\d{3})(.*?)\r?\n\r?\n(.*)$/s.exec(text);
  return { status: Number(code), date: Date.parse(/^date:(.*)$/im.exec(headers)[1]), data: json(body) };
}

/**
 * Calls the REST API. Throws an error that says what GitHub answered. It carries the HTTP code as `status`, `passing` when a later try may work,
 * and `timedOut` when no answer came, so that nobody knows whether a write arrived.
 * Reading is tried four times while GitHub cannot be reached. Writing is not, because the first try may have worked.
 * @param data the query of a GET, the body of everything else
 * @param options.within milliseconds that all tries together may take
 * @param options.whole gives back `{ status, date, data }` with the code and the clock of GitHub
 */
export async function api(method, path, data = {}, { within = 60_000, whole = false } = {}) {
  const end = Date.now() + within;
  const query = Object.entries(data).flatMap(([key, value]) => ['-f', `${key}=${value}`]);
  const args = ['api', '--method', method, path, ...(method === 'GET' ? query : ['--input', '-']), ...(whole ? ['--include'] : [])];
  for (let pause = 400; ; pause *= 3) {
    const { code, stdout, stderr, missing, timedOut } = await run('gh', args, { input: JSON.stringify(data), timeoutMs: Math.max(1, end - Date.now()) });
    if (missing) throw new Error('gh is not installed: https://cli.github.com');
    if (code === 0) return whole ? withHead(stdout) : json(stdout);
    const status = Number(/\(HTTP (\d{3})\)/.exec(stderr)?.[1]) || undefined;
    const reads = method === 'GET' || path === 'graphql'; // Only questions go to GraphQL from here.
    const passing = !(status < 500);
    if (reads && passing && pause < 10_000 && Date.now() + pause < end) await sleep(pause);
    else throw Object.assign(new Error(`Request to GitHub failed (${method} ${path}): ${timedOut ? 'no answer' : stderr.trim().slice(0, 500) || `code ${code}`}`), { status, passing, timedOut, short: 'Request to GitHub failed' });
  }
}

/** How long a claim may be used, and after how long it counts as left behind. A write that arrives late has the time between. */
const USED = 30_000;
const LEFT = 60_000;

/**
 * Lets only one copy of a project, on whatever computer, change an issue at a time. GitHub replaces a text without asking what it was before.
 * But it keeps each reaction of an account only once and says whether it was new, so whoever adds it goes first.
 * @param issue the path of the issue
 * @param owner the account whose reaction counts
 * @param options.within milliseconds that one request may take, and after which no other try to get the claim begins
 * @param action gets a function that says how many milliseconds its next request may take
 */
export async function withClaim(issue, owner, { within = 60_000 } = {}, action) {
  const give = (id) => api('DELETE', `${issue}/reactions/${id}`, {}, { within: 10_000 }).catch(() => {}); // It counts for a minute at most.
  for (const end = Date.now() + within; ; await sleep(500)) {
    const start = Date.now();
    const { status, date, data: { id, user: { login }, created_at: since } } = await api('POST', `${issue}/reactions`, { content: 'eyes' }, { within, whole: true }); // Cut short, it could take the claim unnoticed.
    if (status === 201) {
      let unsure = false;
      try {
        if (login.toLowerCase() !== owner.toLowerCase()) throw new Error(`gh works with the account ${login}, but only the owner of the repository, ${owner}, can change the record of an item. To change the account: gh auth switch`);
        return await action(() => Math.max(1, start + Math.min(USED, within) - Date.now()));
      } catch (error) {
        unsure = error.timedOut;
        throw error;
      } finally {
        if (!unsure) await give(id);
      }
    }
    if (date - Date.parse(since) > LEFT) await give(id);
    else if (Date.now() + 500 > end) throw Object.assign(new Error(`Another copy is changing the record of #${issue.split('/').at(-1)} at the moment. Try again in a minute`), { passing: true });
  }
}

/** Turns the answer that something does not exist into null. */
export const unlessMissing = (request) => request.catch((error) => { if (error.status === 404) return null; throw error; });

/** The repository of a project, for code that also runs in a workflow. There `hub` in actions/hub.mjs takes its place. Throws at once when the project is not on GitHub, so it is made before any request. */
export function hubOf(project) {
  const { path, owner, options } = placeOf(project);
  return { owner, get: (way, query) => api('GET', `${path}${way}`, query, options), all: (way, query, pick) => all(`${path}${way}`, query, { ...(pick && { pick }), ...options }) };
}

/** Whether everybody can read the repository, and with it the work items. */
export async function isPublic(project) {
  const { path, options } = placeOf(project);
  return !(await api('GET', path, {}, options)).private;
}

/** Opens an issue with a label, which is made first when the repository does not have it yet. */
export async function openIssue(project, label, { title, body }) {
  const { path, options } = placeOf(project);
  if (!await unlessMissing(api('GET', `${path}/labels/${label.name}`, {}, options))) await api('POST', `${path}/labels`, label, options);
  const issue = await api('POST', `${path}/issues`, { title, body, labels: [label.name] }, options);
  // GitHub leaves a label out without a word when the user may not set it. Without it nobody finds the issue again.
  if (!issue.labels.some(({ name }) => name === label.name)) throw new Error(`The record was opened, but not its label "${label.name}". Add it by hand: ${issue.html_url}`);
  return issue;
}

/** The text of a file in a commit or a branch, or null when it is not there. */
export async function fileOn(hub, path, ref) {
  const found = await unlessMissing(hub.get(`/contents/${path}`, { ref }));
  return found && Buffer.from(found.content, 'base64').toString('utf8');
}

/** Waits for several requests. Other than Promise.all it lets all of them end before it reports the first failure. */
export async function together(requests) {
  const results = await Promise.allSettled(requests);
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed) throw failed.reason;
  return results.map(({ value }) => value);
}

/**
 * Every entry of a list that GitHub hands out in pages.
 * @param options.pick takes the entries out of an answer that is not a plain list
 */
export async function all(path, query = {}, { pick = (page) => page, ...options } = {}) {
  const found = [];
  for (let page = 1; ; page++) {
    const batch = pick(await api('GET', path, { ...query, per_page: 100, page }, options));
    found.push(...batch);
    if (batch.length < 100) return found;
  }
}
