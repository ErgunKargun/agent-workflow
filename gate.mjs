import { decide } from './decide.mjs';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const repo = process.env.GITHUB_REPOSITORY;
const [owner, name] = repo.split('/');
const MARK = '<!-- agent-workflow -->';

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${process.env.GITHUB_API_URL}/${path}`, {
    method,
    headers: { authorization: `Bearer ${input('token')}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status === 204 ? null : response.json();
}

async function all(path, pick = (page) => page) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = pick(await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

/** Open conversations are only visible through GraphQL. */
async function unresolvedThreads(number) {
  const query = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){
    reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{isResolved}}}}}`;
  let open = 0;
  for (let after = null; ; ) {
    const { data, errors } = await api('graphql', { method: 'POST', body: { query, variables: { owner, name, number, after } } });
    if (errors) throw new Error(JSON.stringify(errors));
    const { nodes, pageInfo } = data.repository.pullRequest.reviewThreads;
    open += nodes.filter((t) => !t.isResolved).length;
    if (!pageInfo.hasNextPage) return open;
    after = pageInfo.endCursor;
  }
}

async function read(pr) {
  const sha = pr.head.sha;
  const [checks, statuses, comments, reviews, files, threads] = await Promise.all([
    all(`repos/${repo}/commits/${sha}/check-runs`, (page) => page.check_runs),
    api(`repos/${repo}/commits/${sha}/status`).then((s) => s.statuses),
    all(`repos/${repo}/issues/${pr.number}/comments`),
    all(`repos/${repo}/pulls/${pr.number}/reviews`),
    all(`repos/${repo}/pulls/${pr.number}/files`),
    unresolvedThreads(pr.number),
  ]);
  const latest = new Map(reviews.filter((r) => r.state !== 'COMMENTED' && r.user).map((r) => [r.user.login, r.state]));
  return {
    head: sha, draft: pr.draft, sameRepository: pr.head.repo?.full_name === repo, labels: pr.labels.map((l) => l.name),
    checks: [
      ...checks.filter((c) => c.name !== input('job')),
      ...statuses.map((s) => ({ name: s.context, status: s.state === 'pending' ? 'in_progress' : 'completed', conclusion: s.state === 'success' ? 'success' : 'failure' })),
    ],
    notes: [
      ...comments.map((c) => ({ author: c.user?.login, commit: null, body: c.body })),
      ...reviews.map((r) => ({ author: r.user?.login, commit: r.commit_id, body: r.body })),
    ],
    files: files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)),
    unresolvedThreads: threads,
    changesRequested: [...latest.values()].includes('CHANGES_REQUESTED'),
    comments,
  };
}

async function askOnce(number, comments, reason) {
  const text = `${MARK}\nA person needs to decide this one: ${reason}. Merge it yourself if you agree.`;
  if (!comments.some((c) => c.user?.login === 'github-actions[bot]' && c.body === text)) {
    await api(`repos/${repo}/issues/${number}/comments`, { method: 'POST', body: { body: text } });
  }
}

const { default_branch: base } = await api(`repos/${repo}`);
const options = { reviewer: input('reviewer'), requiredCheck: input('required-check'), maxRounds: Number(input('max-rounds')) };
let merged = false;
for (const pr of await all(`repos/${repo}/pulls?state=open&base=${encodeURIComponent(base)}`)) {
  const state = await read(pr);
  const { action, reason } = decide(state, options);
  console.log(`#${pr.number}: ${action} (${reason})`);
  if (action === 'ask') await askOnce(pr.number, state.comments, reason);
  if (action !== 'merge') continue;
  // The SHA makes GitHub refuse if someone pushed after the checks above.
  await api(`repos/${repo}/pulls/${pr.number}/merge`, { method: 'PUT', body: { sha: state.head, merge_method: 'squash' } });
  merged = true;
  // The next pull request was tested against the old base; its turn comes with the next event.
  break;
}
// A merge made with the workflow token starts no other workflow by itself.
if (merged && input('after-merge')) {
  await api(`repos/${repo}/actions/workflows/${input('after-merge')}/dispatches`, { method: 'POST', body: { ref: base } });
}
