/**
 * Stands in for the GitHub command in tests: a small GitHub that keeps everything in the file FAKE_GH names, see hub() in support.mjs.
 * With `unlabelled` it leaves out the labels of new issues, as GitHub does without a word for those who may not set them.
 * Branches are those of the folder that plays "origin". `refuse` lists { on, status, times }: part of a request, the code it gets, how often.
 * `others` holds further repositories by their name, each with an `origin`, `issues`, `pulls` and so on of its own.
 * As in reality the cloud refuses GraphQL and `gh pr` and has the addresses with "ccr" in their place, which exist nowhere else.
 * `slow` is how many milliseconds every answer takes.
 * `meanwhile` holds { on, ...changes }: what another copy writes as soon as the first request with this part is answered.
 * Its `run` lists scripts as { args, input } that run then, without asking GitHub anything; what they print is kept in `ran`.
 */
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readJson, withLock, writeJson } from '../scripts/store.mjs';

const { file } = JSON.parse(process.env.FAKE_GH);
const [area, ...args] = process.argv.slice(2);
const inCloud = process.env.CLAUDE_CODE_REMOTE === 'true';
const git = (hub, ...rest) => spawnSync('git', ['-C', hub.origin, ...rest], { encoding: 'utf8' }).stdout.trim();

class Refusal extends Error {
  constructor(status, message = status === 404 ? 'Not Found' : 'Refused') {
    super(message);
    this.status = status;
  }
}

/** The repository a request is about. */
function repositoryOf(hub, path, { variables } = {}) {
  const name = path === 'graphql' ? `${variables.owner}/${variables.name}` : /^repos\/([^/]+\/[^/]+)/.exec(path)?.[1] ?? hub.repository;
  if (name === hub.repository) return hub;
  if (!hub.others?.[name]) throw new Refusal(404);
  return Object.assign(hub.others[name], { repository: name, login: hub.login });
}

function answer(hub, method, path, data) {
  const [, , ...way] = path.split('/').slice(1);
  if (path.startsWith('repos/') && way.length === 0) return { full_name: hub.repository, private: hub.private, owner: { login: hub.repository.split('/')[0] } };
  const url = (kind, number) => `https://github.com/${hub.repository}/${kind}/${number}`;
  const next = () => 1 + Math.max(0, ...hub.issues.map((i) => i.number), ...hub.pulls.map((p) => p.number));
  const one = (list, number) => list.find((entry) => entry.number === Number(number)) ?? (() => { throw new Refusal(404); })();
  /** The page that is asked for. Without a number GitHub hands out the first 30. */
  const page = (list) => { const { page: at = 1, per_page: size = 30 } = data; return list.slice((at - 1) * size, at * size); };
  const pull = (p) => ({ user: { login: hub.login }, labels: [], merged_at: null, ...p, html_url: url('pull', p.number), base: { ref: p.base }, head: { ref: p.head, sha: p.sha ?? git(hub, 'rev-parse', `refs/heads/${p.head}`), repo: p.from === null ? null : { full_name: p.from ?? hub.repository } } });
  const issue = (i) => ({ ...i, html_url: url('issues', i.number) });
  const [, number, part] = way;
  const does = (verb, pattern) => method === verb && new RegExp(`^${pattern}$`).test(way.join('/'));

  if (path === 'user') return { login: hub.login };
  if (inCloud ? path === 'graphql' || does('POST', 'pulls/\\d+/(ready|draft)') : part === 'ccr') throw new Refusal(inCloud ? 403 : 404);
  if (path === 'graphql') return { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: (hub.threads ?? []).map((isResolved) => ({ isResolved })) } } } } };
  if (does('GET', 'issues')) return page([...hub.issues.map(issue), ...hub.pulls.map((p) => ({ ...issue(p), pull_request: {}, user: { login: hub.login } }))].filter((i) => (data.state === 'all' || i.state === data.state) && (!data.creator || i.user.login.toLowerCase() === data.creator.toLowerCase()) && (!data.labels || i.labels?.some(({ name }) => name === data.labels))));
  if (does('GET', 'issues/\\d+')) return hub.pulls.some((p) => p.number === Number(number)) ? { ...issue(one(hub.pulls, number)), pull_request: {}, user: { login: hub.login } } : issue(one(hub.issues, number));
  if (does('POST', 'issues')) {
    hub.issues.push({ number: next(), state: 'open', state_reason: null, user: { login: hub.login }, ...data, labels: hub.unlabelled ? [] : (data.labels ?? []).map((name) => ({ name })) });
    return issue(hub.issues.at(-1));
  }
  if (does('PATCH', 'issues/\\d+')) return issue(Object.assign(one(hub.issues, number), data));
  if (does('POST', 'issues/\\d+/labels')) return one([...hub.issues, ...hub.pulls], number).labels = data.labels.map((name) => ({ name }));
  // An account has each reaction on an issue only once. The code of the answer says whether this one is new.
  if (does('POST', 'issues/\\d+/reactions')) {
    const { reactions = [], login } = hub;
    const known = reactions.find((r) => r.issue === number && r.content === data.content && r.user.login === login);
    code = known ? 200 : 201;
    const reaction = known ?? { id: randomInt(1e9), issue: number, content: data.content, user: { login }, created_at: new Date().toISOString() };
    hub.reactions = [...reactions.filter((r) => r !== known), reaction];
    return reaction;
  }
  if (does('DELETE', 'issues/\\d+/reactions/\\d+')) {
    const left = (hub.reactions ?? []).filter(({ id }) => id !== Number(way[3]));
    if (left.length === (hub.reactions ?? []).length) throw new Refusal(404);
    hub.reactions = left;
    return undefined;
  }
  if (does('GET', 'issues/\\d+/comments')) return page(hub.comments ?? []);
  if (does('GET', 'pulls')) return page(hub.pulls.map(pull).filter((p) => (data.state === 'all' || p.state === data.state) && (!data.head || data.head === `${hub.repository.split('/')[0]}:${p.head.ref}`)));
  if (does('POST', 'pulls')) {
    if (data.draft && hub.private) throw new Refusal(422, 'Validation Failed: Draft pull requests are not supported in this repository.');
    hub.pulls.push({ number: next(), state: 'open', draft: false, ...data });
    return pull(hub.pulls.at(-1));
  }
  if (does('PATCH', 'pulls/\\d+')) return pull(Object.assign(one(hub.pulls, number), data));
  if (does('GET', 'pulls/\\d+/(reviews|files)')) return page(hub[part] ?? []);
  if (does('GET', 'pulls/\\d+/ccr/review_threads')) return (hub.threads ?? []).map((resolved) => ({ resolved }));
  if (does('POST', 'pulls/\\d+/(ready|draft|ccr/ready_for_review|ccr/convert_to_draft)')) return pull(Object.assign(one(hub.pulls, number), { draft: way.at(-1).endsWith('draft') }));
  if (does('GET', 'commits/\\w+/check-runs')) return { check_runs: page(hub.checks ?? []) };
  if (does('GET', 'commits/\\w+/status')) return { statuses: page(hub.statuses ?? []) };
  if (does('GET', 'actions/runs')) return { workflow_runs: page((hub.runs ?? []).map(({ jobs, ...run }) => run)) };
  if (does('GET', 'actions/runs/\\d+/jobs')) return { jobs: page(one(hub.runs.map((r) => ({ ...r, number: r.id })), part).jobs) };
  if (does('GET', 'actions/workflows/[\\w.-]+/runs')) {
    const runs = hub.workflows?.[part] ?? (() => { throw new Refusal(404); })();
    return { workflow_runs: page(runs.filter((r) => (!data.branch || r.head_branch === data.branch) && (!data.created || r.created_at >= /^(.+)\.\.\*$/.exec(data.created)[1]) && (!data.head_sha || r.head_sha === data.head_sha)).map((r) => ({ ...r, html_url: url('actions/runs', r.id) }))) };
  }
  if (does('POST', 'actions/workflows/[\\w.-]+/dispatches')) {
    if (!hub.workflows?.[part]) throw new Refusal(404);
    const id = 900 + hub.workflows[part].length;
    hub.workflows[part].unshift({ id, status: 'queued', conclusion: null, head_branch: data.ref, head_sha: git(hub, 'rev-parse', data.ref), created_at: new Date().toISOString(), ...(data.inputs?.version && { display_title: `v${data.inputs.version}` }) });
    return data.return_run_details ? { workflow_run_id: id, html_url: url('actions/runs', id) } : null;
  }
  if (does('GET', 'compare/.+')) {
    const [base, head] = way.slice(1).join('/').split('...').map((name) => git(hub, 'rev-parse', `${name}^{commit}`));
    const isIn = (older, newer) => spawnSync('git', ['-C', hub.origin, 'merge-base', '--is-ancestor', older, newer]).status === 0;
    return { status: base === head ? 'identical' : isIn(base, head) ? 'ahead' : isIn(head, base) ? 'behind' : 'diverged' };
  }
  if (does('GET', 'labels/[\\w-]+')) return (hub.labels ?? []).find(({ name }) => name === number) ?? (() => { throw new Refusal(404); })();
  if (does('POST', 'labels')) {
    if (hub.labels?.some(({ name }) => name === data.name)) throw new Refusal(422);
    return (hub.labels ??= []).push(data) && data;
  }
  if (does('GET', 'rules/branches/[^/]+')) return hub.rules ?? [];
  if (does('GET', 'code-scanning/default-setup')) return { state: hub.scanning ?? 'not-configured' };
  if (does('GET', 'releases/latest')) {
    const last = hub.releases?.at(-1) ?? (() => { throw new Refusal(404); })();
    // Its date is the one of its commit, as on GitHub.
    return { ...last, html_url: url('releases/tag', last.tag_name), created_at: new Date(git(hub, 'log', '-1', '--format=%ct', last.tag_name) * 1000).toISOString() };
  }
  if (does('GET', 'commits/(heads|tags)/[^/]+')) {
    // GitHub answers like this when there is no such commit, and not that it was not found.
    const { status, stdout } = spawnSync('git', ['-C', hub.origin, 'rev-parse', '--verify', '--quiet', `refs/${number}/${decodeURIComponent(part)}^{commit}`], { encoding: 'utf8' });
    if (status !== 0) throw new Refusal(422, `No commit found for SHA: ${number}/${part}`);
    return { sha: stdout.trim() };
  }
  if (does('GET', 'contents/.+')) {
    const { status, stdout } = spawnSync('git', ['-C', hub.origin, 'show', `${data.ref}:${way.slice(1).join('/')}`]);
    if (status !== 0) throw new Refusal(404);
    return { encoding: 'base64', content: stdout.toString('base64').replace(/.{60}/g, '$&\n') };
  }
  if (does('GET', 'git/matching-refs/heads/.+')) return git(hub, 'for-each-ref', '--format=%(refname)', `refs/heads/${way.slice(3).join('/')}*`).split('\n').filter(Boolean).map((ref) => ({ ref }));
  throw new Refusal(404);
}

function request() {
  // `gh` does this with GraphQL. Here it gets an address, so that it shows among the writes.
  if (area === 'pr' && args[0] === 'ready') return { method: 'POST', path: `repos/${args[args.indexOf('--repo') + 1]}/pulls/${args[1]}/${args.includes('--undo') ? 'draft' : 'ready'}`, data: {} };
  const [, method, path, ...rest] = args; // gh api --method <method> <path> ...
  if (method !== 'GET') return { method, path, data: JSON.parse(readFileSync(0, 'utf8')) };
  return { method, path, data: Object.fromEntries(rest.filter((_, i) => i % 2).map((field) => [field.slice(0, field.indexOf('=')), field.slice(field.indexOf('=') + 1)])) };
}

const { method, path, data } = request();
let code = 200;
await sleep(readJson(file)?.slow ?? 0); // Windows may refuse to open it for a moment.
await withLock(dirname(file), 'hub', () => {
  const hub = readJson(file);
  hub.calls = (hub.calls ?? 0) + 1;
  try {
    const refusal = hub.refuse?.find(({ on, times = Infinity }) => times > 0 && `${method} ${path}`.includes(on));
    if (refusal) {
      if (refusal.times) refusal.times -= 1;
      throw new Refusal(refusal.status);
    }
    const place = repositoryOf(hub, path, data);
    const result = answer(place, method, path, data);
    // A reaction changes nothing a test would want to see among the writes.
    if (method !== 'GET' && path !== 'graphql' && !path.includes('/reactions')) hub.writes.push({ method, path: path.replace(/^repos\/[^/]+\/[^/]+\//, ''), data, ...(place !== hub && { repository: place.repository }) });
    if (args.includes('--include')) console.log(`HTTP/2.0 ${code} OK\r\nDate: ${new Date().toUTCString()}\r\n\r`);
    if (result !== undefined) console.log(JSON.stringify(result));
    if (hub.meanwhile && `${method} ${path}`.includes(hub.meanwhile.on)) {
      const { on, run = [], ...changes } = hub.meanwhile;
      delete hub.meanwhile;
      const ran = run.map(({ args: script, input }) => spawnSync(process.execPath, script, { input, encoding: 'utf8' }));
      hub.ran = ran.map(({ status, stdout, stderr }) => ({ status, text: stdout + stderr }));
      Object.assign(hub, changes);
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(error.status ? `gh: ${error.message} (HTTP ${error.status})` : 'error connecting to api.github.com');
    process.exitCode = 1;
  }
  writeJson(file, hub);
});
