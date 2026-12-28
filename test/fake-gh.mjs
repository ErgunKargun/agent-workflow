/**
 * Stands in for the GitHub command in tests: a small GitHub that keeps everything in the file FAKE_GH names, see hub() in support.mjs.
 * Branches are those of the folder that plays "origin". `refuse` lists { on, status, times }: part of a request, the code it gets, how often.
 * `slow` is how many milliseconds every answer takes.
 * `meanwhile` holds { on, ...changes }: what another copy writes as soon as the first request with this part is answered.
 */
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readJson, withLock, writeJson } from '../scripts/store.mjs';

const { file } = JSON.parse(process.env.FAKE_GH);
const [area, ...args] = process.argv.slice(2);
const git = (hub, ...rest) => spawnSync('git', ['-C', hub.origin, ...rest], { encoding: 'utf8' }).stdout.trim();

class Refusal extends Error {
  constructor(status, message = status === 404 ? 'Not Found' : 'Refused') {
    super(message);
    this.status = status;
  }
}

function answer(hub, method, path, data) {
  const [, , ...way] = path.split('/').slice(1);
  if (path.startsWith('repos/') && way.length === 0) return { full_name: hub.repository, private: hub.private, owner: { login: hub.repository.split('/')[0] } };
  const url = (kind, number) => `https://github.com/${hub.repository}/${kind}/${number}`;
  const next = () => 1 + Math.max(0, ...hub.issues.map((i) => i.number), ...hub.pulls.map((p) => p.number));
  const one = (list, number) => list.find((entry) => entry.number === Number(number)) ?? (() => { throw new Refusal(404); })();
  const page = (list) => list.slice((data.page - 1) * data.per_page, data.page * data.per_page);
  const pull = (p) => ({ labels: [], merged_at: null, ...p, html_url: url('pull', p.number), base: { ref: p.base }, head: { ref: p.head, sha: p.sha ?? git(hub, 'rev-parse', `refs/heads/${p.head}`), repo: p.from === null ? null : { full_name: p.from ?? hub.repository } } });
  const issue = (i) => ({ ...i, html_url: url('issues', i.number) });
  const [, number, part] = way;
  const does = (verb, pattern) => method === verb && new RegExp(`^${pattern}$`).test(way.join('/'));

  if (path === 'user') return { login: hub.login };
  if (path === 'graphql') return { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: (hub.threads ?? []).map((isResolved) => ({ isResolved })) } } } } };
  if (does('GET', 'issues')) return page([...hub.issues.map(issue), ...hub.pulls.map((p) => ({ ...issue(p), pull_request: {}, user: { login: hub.login } }))].filter((i) => i.state === data.state && (!data.creator || i.user.login.toLowerCase() === data.creator.toLowerCase())));
  if (does('GET', 'issues/\\d+')) return hub.pulls.some((p) => p.number === Number(number)) ? { ...issue(one(hub.pulls, number)), pull_request: {}, user: { login: hub.login } } : issue(one(hub.issues, number));
  if (does('POST', 'issues')) {
    hub.issues.push({ number: next(), state: 'open', state_reason: null, user: { login: hub.login }, ...data });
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
  if (does('POST', 'pulls/\\d+/ccr/ready_for_review')) return pull(Object.assign(one(hub.pulls, number), { draft: false }));
  if (does('GET', 'commits/\\w+/check-runs')) return { check_runs: page(hub.checks ?? []) };
  if (does('GET', 'commits/\\w+/status')) return { statuses: hub.statuses ?? [] };
  if (does('GET', 'actions/runs')) return { workflow_runs: page((hub.runs ?? []).map(({ jobs, ...run }) => run)) };
  if (does('GET', 'actions/runs/\\d+/jobs')) return { jobs: page(one(hub.runs.map((r) => ({ ...r, number: r.id })), part).jobs) };
  if (does('GET', 'git/matching-refs/heads/.+')) return git(hub, 'for-each-ref', '--format=%(refname)', `refs/heads/${way.slice(3).join('/')}*`).split('\n').filter(Boolean).map((ref) => ({ ref }));
  throw new Refusal(404);
}

function request() {
  if (area === 'pr' && args[0] === 'ready') return { method: 'POST', path: `repos/${args[args.indexOf('--repo') + 1]}/pulls/${args[1]}/ccr/ready_for_review`, data: {} };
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
    const result = answer(hub, method, path, data);
    // A reaction changes nothing a test would want to see among the writes.
    if (method !== 'GET' && path !== 'graphql' && !path.includes('/reactions')) hub.writes.push({ method, path: path.replace(/^repos\/[^/]+\/[^/]+\//, ''), data });
    if (args.includes('--include')) console.log(`HTTP/2.0 ${code} OK\r\nDate: ${new Date().toUTCString()}\r\n\r`);
    if (result !== undefined) console.log(JSON.stringify(result));
    if (hub.meanwhile && `${method} ${path}`.includes(hub.meanwhile.on)) {
      const { on, ...changes } = hub.meanwhile;
      delete hub.meanwhile;
      Object.assign(hub, changes);
    }
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(error.status ? `gh: ${error.message} (HTTP ${error.status})` : 'error connecting to api.github.com');
    process.exitCode = 1;
  }
  writeJson(file, hub);
});
