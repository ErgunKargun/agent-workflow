import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documents, DONE, item, runAction } from './support.mjs';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const BOT = 'chatgpt-codex-connector[bot]';

/**
 * Runs the gate for a project with the open pull requests 7 and 8, which look the same.
 * @param settings the text of .agentic/config.json on the default branch
 * @param texts the documents on the branch of the pull request
 * @param threads for every page of conversations whether they are resolved
 */
function run({
  files = [{ filename: 'src/a.ts' }], comments = [{ user: { login: BOT }, body: `Didn't find any major issues. Reviewed commit: ${SHA.slice(0, 10)}` }], threads = [[]], broken = false,
  required = 'check', next = 'ci.yml', checks = ['check'], statuses = [], body = 'x', settings, issue, texts = {}, debts = [], refuse,
} = {}) {
  const pull = (number) => ({ number, body, draft: false, labels: [], head: { sha: SHA, ref: 'feature/x', repo: { full_name: 'me/app' } } });
  const answers = {
    '': { default_branch: 'main' }, '/pulls': [pull(7), pull(8)], '/contents/.agentic/config.json': settings, '/issues/12': issue,
    [`/commits/${SHA}/check-runs`]: { check_runs: [...checks.map((name) => ({ name, status: 'completed', conclusion: 'success' })), { name: 'gate', status: 'in_progress', conclusion: null }] },
    [`/commits/${SHA}/status`]: { statuses },
  };
  return runAction('gate.mjs', {
    refuse, inputs: { reviewer: BOT, 'required-check': required, 'max-rounds': '5', 'after-merge': next, job: 'gate' },
    answer({ method, path, query, body: sent }) {
      if (path === '/graphql') {
        const at = Number(sent.variables.after ?? 0);
        const reviewThreads = { pageInfo: { hasNextPage: at + 1 < threads.length, endCursor: String(at + 1) }, nodes: threads[at].map((isResolved) => ({ isResolved })) };
        return { data: { repository: { pullRequest: { reviewThreads } } }, ...(broken && { errors: ['down'] }) };
      }
      if (method !== 'GET') return {};
      const document = /^\/contents\/\.agentic\/work\/12\/(\w+)\.md$/.exec(path)?.[1];
      if (document) return query.ref === SHA ? texts[document] : undefined;
      if (path === '/issues') return query.labels === 'docs-debt' && query.state === 'open' ? debts : [];
      return answers[path] ?? { comments, reviews: [], files }[/^\/(?:issues|pulls)\/[78]\/(\w+)$/.exec(path)?.[1]];
    },
  });
}
const merged = ({ writes }) => writes.some(([method, path]) => method === 'PUT' && path === '/pulls/7/merge');

test('merges one pull request at the reviewed commit, then starts CI', async () => {
  const { code, writes } = await run();
  assert.equal(code, 0);
  assert.deepEqual(writes, [
    ['PUT', '/pulls/7/merge', { sha: SHA, merge_method: 'squash' }],
    ['POST', '/actions/workflows/ci.yml/dispatches', { ref: 'main' }],
  ]);
});
test('starts every workflow that is named, also when one of them cannot be started', async () => {
  const starts = ({ writes }) => writes.map(([, path]) => path).filter((path) => path.endsWith('/dispatches'));
  const both = ['/actions/workflows/post-merge.yml/dispatches', '/actions/workflows/ci.yml/dispatches'];
  const all = await run({ next: 'post-merge.yml, ci.yml' });
  assert.deepEqual([all.code, starts(all)], [0, both]);
  const one = await run({ next: 'post-merge.yml, ci.yml', refuse: [{ on: 'POST /actions/workflows/post-merge.yml/dispatches', status: 404 }] });
  assert.notEqual(one.code, 0);
  assert.ok(merged(one));
  assert.ok(starts(one).includes(both[1]));
  assert.deepEqual(starts(await run({ next: '' })), []);
  assert.deepEqual(starts(await run({ next: 'post-merge.yml', checks: [] })), []);
});
test('looks at every check and status, however many there are', async () => {
  const statuses = (last) => [...Array.from({ length: 120 }, (_, i) => ({ context: `status ${i}`, state: 'success' })), { context: 'last', state: last }];
  assert.ok(merged(await run({ statuses: statuses('success') })));
  for (const state of ['failure', 'error', 'pending']) assert.deepEqual((await run({ statuses: statuses(state) })).writes, []);
  const many = Array.from({ length: 120 }, (_, i) => `job ${i}`);
  assert.deepEqual((await run({ checks: many })).writes, []);
  assert.ok(merged(await run({ checks: [...many, 'check'] })));
});
test('writes nothing while a conversation is open', async () => {
  assert.deepEqual((await run({ threads: [[true, false]] })).writes, []);
  assert.deepEqual((await run({ threads: [[true], [false]] })).writes, []);
  assert.ok(merged(await run({ threads: [[true], [true]] })));
});
test('asks once about protected files', async () => {
  const files = [{ filename: 'docs/x.md', previous_filename: '.github/workflows/ci.yml' }];
  const { writes } = await run({ files });
  assert.deepEqual(writes.map((w) => w[1]), ['/issues/7/comments', '/issues/8/comments']);
  const verdict = { user: { login: BOT }, body: `Didn't find any major issues. Reviewed commit: ${SHA}` };
  const asked = (login) => run({ files, comments: [verdict, { user: { login }, body: writes[0][2].body }] });
  assert.deepEqual((await asked('github-actions[bot]')).writes, []);
  assert.equal((await asked('stranger')).writes.length, 2);
  // However many files there are, each one is looked at.
  const many = await run({ files: [...Array.from({ length: 130 }, (_, i) => ({ filename: `src/${i}.ts` })), { filename: 'AGENTS.md' }] });
  assert.match(many.output, /#7: ask \(AGENTS\.md/);
});
test('fails without merging when GitHub cannot be read', async () => {
  const nothing = ({ code, writes }) => { assert.notEqual(code, 0); assert.deepEqual(writes, []); };
  nothing(await run({ broken: true }));
  // Settings that are there but refused are not the same as none.
  nothing(await run({ refuse: [{ on: 'GET /contents/.agentic/config.json', status: 403 }] }));
  nothing(await run({ required: ' , ' }));
});
test('asks GitHub again after a short failure, but merges only once', async () => {
  const [away, ...tries] = await Promise.all([
    run({ refuse: [{ on: 'GET ' }] }), run({ refuse: [{ on: 'GET /pulls/7/files', status: 502, times: 1 }, { on: 'GET /pulls/7/reviews', times: 1 }] }),
    ...[502, undefined].map((status) => run({ refuse: [{ on: 'PUT /pulls/7/merge', status, times: 1 }] })),
  ]);
  assert.notEqual(away.code, 0);
  assert.ok(merged(tries.shift()));
  for (const { code, writes } of tries) {
    assert.notEqual(code, 0);
    assert.equal(writes.length, 1);
  }
});

const THREE = ['check', 'security', 'acceptance'];
/** A project with settings whose pull request belongs to the approved item 12. */
const managed = ({ approved = ['requirements', 'design'], plan, record, ...more } = {}) => {
  const texts = documents(12, plan);
  return run({ settings: '{ "version": 1 }', checks: THREE, body: 'Work item: #12\r\n\r\nText', issue: item(12, { ...texts, approved, user: { login: 'Me' }, record: { branch: 'feature/x', runs: ['coder', 'tester', 'documentation'].map((role) => DONE(role)), ...record } }), texts, ...more });
};

test('several checks can be required without settings', async () => {
  assert.ok(!merged(await run({ required: 'check, security' })));
  assert.ok(merged(await run({ required: 'check, security', checks: ['check', 'security'] })));
});
test('merges the pull request of an approved work item', async () => {
  const answer = await managed();
  assert.equal(answer.code, 0, answer.output);
  assert.ok(merged(answer), answer.output);
});
test('with settings the checks named there count', async () => {
  const answer = await managed({ checks: ['check', 'acceptance'] });
  assert.match(answer.output, /#7: wait \(the check "security" has not run\)/);
  assert.deepEqual(answer.writes, []);
  assert.ok(merged(await managed({ settings: '{ "version": 1, "checks": ["check"] }', checks: ['check'] })));
});
test('a pull request that names no work item is a question for the user', async () => {
  for (const [more, reason] of [[{ body: 'x' }, /no work item/], [{ body: null }, /no work item/], [{ issue: null }, /#12 is not a work item/], [{ issue: item(12, { user: { login: 'stranger' } }) }, /#12 is not a work item/]]) {
    const { writes } = await managed(more);
    assert.deepEqual(writes.map(([, path]) => path), ['/issues/7/comments', '/issues/8/comments']);
    assert.match(writes[0][2].body, reason);
  }
});
test('a missing approval, another text and owed documentation keep it waiting', async () => {
  const waits = async (more, reason) => { const answer = await managed(more); assert.deepEqual(answer.writes, [], answer.output); assert.match(answer.output, reason); };
  await waits({ approved: ['requirements'] }, /not approved/);
  await waits({ record: { runs: [DONE('coder')] } }, /not finished with the approved documents of #12: tester/);
  await waits({ texts: { ...documents(12), design: 'x' } }, /design\.md on the branch/);
  await waits({ issue: item(12, { user: { login: 'me' }, body: '<!-- agent-workflow:state {} -->' }) }, /cannot be read/);
  await waits({ plan: { docs: 'yes' } }, /documentation is asked for/);
  // Only the owner can let the documentation follow later. An issue of anybody else can name the item too, and so can a pull request.
  const debt = { number: 20, user: { login: 'Me' }, body: 'Work item: #12' };
  for (const other of [{ body: 'Work item: #13' }, { user: { login: 'stranger' } }, { user: { login: 'github-actions[bot]' } }, { user: null }, { pull_request: {} }]) {
    await waits({ plan: { docs: 'yes' }, debts: [{ ...debt, ...other }] }, /documentation is asked for/);
  }
  assert.ok(merged(await managed({ plan: { docs: 'yes' }, debts: [debt] })));
  assert.ok(merged(await managed({ plan: { docs: 'yes' }, files: [{ filename: 'README.md' }] })));
});
test('settings that cannot be read merge nothing', async () => {
  for (const settings of ['{ broken', '{ "version": 1, "checks": [] }', '{ "version": 9 }', '[]']) {
    const { code, writes } = await managed({ settings });
    assert.notEqual(code, 0, settings);
    assert.deepEqual(writes, [], settings);
  }
});
