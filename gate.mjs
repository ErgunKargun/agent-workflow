import { all, api, fileAt, input, owner, readSettings, repository as repo, unlessMissing } from './actions/hub.mjs';
import { decide, describe } from './decide.mjs';
import { pathOf } from './scripts/documents.mjs';
import { DEBT } from './scripts/labels.mjs';
import { linkOf, owed, toWork } from './scripts/record.mjs';

const MARK = '<!-- agent-workflow -->';

/** Open conversations are only visible through GraphQL. */
async function unresolvedThreads(number) {
  const query = `query($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){pullRequest(number:$number){
    reviewThreads(first:100,after:$after){pageInfo{hasNextPage endCursor} nodes{isResolved}}}}}`;
  let open = 0;
  for (let after = null; ; ) {
    const { data, errors } = await api('graphql', { method: 'POST', body: { query, variables: { owner, name: repo.split('/')[1], number, after } } });
    if (errors) throw new Error(JSON.stringify(errors));
    const { nodes, pageInfo } = data.repository.pullRequest.reviewThreads;
    open += nodes.filter((t) => !t.isResolved).length;
    if (!pageInfo.hasNextPage) return open;
    after = pageInfo.endCursor;
  }
}

/** The work item a pull request names, with its documents as they are on the branch. */
async function readItem({ body, head: { sha } }, debts) {
  const number = linkOf(body);
  if (!number) return null;
  const issue = await unlessMissing(api(`repos/${repo}/issues/${number}`));
  const work = issue && toWork(issue, owner);
  if (!work) return { number, known: false };
  const [requirements, design] = await Promise.all(['requirements', 'design'].map((name) => fileAt(pathOf(number, name), sha)));
  return { ...work, known: true, documents: { requirements, design }, debt: debts.includes(number) };
}

/** @param debts the items whose documentation may follow later, or undefined when the project has no work items */
async function read(pull, debts) {
  const { number, head: { sha } } = pull;
  const [checks, statuses, comments, reviews, files, unresolved, item] = await Promise.all([
    all(`repos/${repo}/commits/${sha}/check-runs`, (page) => page.check_runs),
    all(`repos/${repo}/commits/${sha}/status`, (page) => page.statuses),
    all(`repos/${repo}/issues/${number}/comments`),
    all(`repos/${repo}/pulls/${number}/reviews`),
    all(`repos/${repo}/pulls/${number}/files`),
    unresolvedThreads(number),
    debts && readItem(pull, debts),
  ]);
  return { item, ...describe({ pull, repository: repo, checks: checks.filter((c) => c.name !== input('job')), statuses, comments, reviews, files, unresolvedThreads: unresolved }), comments };
}

async function askOnce(number, comments, reason) {
  const text = `${MARK}\nA person needs to decide this one: ${reason}. Merge it yourself if you agree.`;
  if (!comments.some((c) => c.user?.login === 'github-actions[bot]' && c.body === text)) {
    await api(`repos/${repo}/issues/${number}/comments`, { method: 'POST', body: { body: text } });
  }
}

const { default_branch: base } = await api(`repos/${repo}`);
const settings = await readSettings(base);
const options = {
  reviewer: input('reviewer'), maxRounds: Number(input('max-rounds')),
  checks: settings?.checks ?? input('required-check').split(',').map((name) => name.trim()).filter(Boolean),
  documentation: settings?.agents.documentation.write,
};
if (options.checks.length === 0) throw new Error('No check has to pass. Name at least one in "required-check".');
const debts = settings ? owed(await all(`repos/${repo}/issues?state=open&labels=${DEBT.name}`), owner) : undefined;
let merged = false;
for (const pr of await all(`repos/${repo}/pulls?state=open&base=${encodeURIComponent(base)}`)) {
  const state = await read(pr, debts);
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
// A merge made with the workflow token starts no other workflow by itself. One that cannot be started must not hold up the others.
const next = merged ? input('after-merge').split(',').map((file) => file.trim()).filter(Boolean) : [];
const started = await Promise.allSettled(next.map((file) => api(`repos/${repo}/actions/workflows/${file}/dispatches`, { method: 'POST', body: { ref: base } })));
const failed = started.filter(({ status }) => status === 'rejected').map(({ reason }) => reason.message);
if (failed.length) throw new Error(failed.join('\n'));
