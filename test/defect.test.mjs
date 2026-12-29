import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { compare, failuresOf, provenBy, report } from '../scripts/defect.mjs';
import { linkOf, toWork } from '../scripts/record.mjs';
import { documents, folder, item, runAction, workcopy } from './support.mjs';

const ran = (name, result = 'passed', ...suites) => ({ name, result, suites });
const names = (options) => failuresOf({ jobs: { test: 'success' }, reported: ['test'], tests: [], problems: [], criteria: [], ...options }).map(({ name }) => name);

test('a failed test is named with its headings and its criterion', () => {
  assert.deepEqual(failuresOf({ jobs: { test: 'failure' }, reported: ['test'], problems: [], criteria: [], tests: [ran('ok'), ran('AC-5-2 rejects', 'failed', 'a.spec.js', 'email', 'a.spec.js'), ran('adds', 'failed', 'test'), ran('later', 'skipped')] }), [
    { name: 'a.spec.js › email › AC-5-2 rejects', criterion: 'AC-5-2' }, { name: 'adds', criterion: null },
  ]);
  // The same test on two systems is one failure.
  assert.deepEqual(names({ tests: [ran('a', 'failed'), ran('a', 'failed'), ran('a')] }), ['a']);
});

test('a job that failed without a test is a failure too', () => {
  assert.deepEqual(names({ jobs: { test: 'failure', security: 'success' } }), ['Job: test']);
  assert.deepEqual(names({ jobs: { test: 'cancelled', security: 'failure' }, tests: [ran('a', 'failed')] }), ['a', 'Job: security']);
  assert.deepEqual(names({ jobs: { test: 'skipped' } }), ['Job: test']);
  assert.deepEqual(names({ problems: [{ file: 'a.xml', text: 'a.xml could not be read: x' }] }), ['a.xml could not be read: x']);
  assert.deepEqual(names({ tests: [ran('a')] }), []);
});

test('a criterion for after the merge needs its test there', () => {
  const criteria = [{ id: 'AC-12-1', marks: ['test'] }, { id: 'AC-12-2', marks: ['post-merge'] }, { id: 'AC-12-3', marks: ['manual'] }];
  assert.deepEqual(failuresOf({ jobs: {}, reported: [], tests: [], problems: [], criteria }), [{ name: 'No passed test for AC-12-2', key: 'criterion:AC-12-2', criterion: 'AC-12-2', item: 12 }]);
  assert.deepEqual(names({ criteria, tests: [ran('AC-12-2 mail', 'skipped')] }), ['No passed test for AC-12-2']);
  assert.deepEqual(names({ criteria, tests: [ran('AC-12-2 mail')] }), []);
  assert.deepEqual(names({ criteria, tests: [ran('AC-12-2 mail', 'failed')] }), ['AC-12-2 mail']);
  // Tests that did not come to their end leave out more than this one, for the same reason.
  assert.deepEqual(names({ criteria, jobs: { test: 'failure' }, problems: [{ file: null, text: 'There is no test report.' }] }), ['Job: test']);
  assert.deepEqual(names({ criteria, jobs: { test: 'success', security: 'failure' } }), ['Job: security', 'No passed test for AC-12-2']);
});

const failures = [{ name: 'email › a <b> --> `c` | d', criterion: 'AC-12-1' }, { name: 'x', criterion: null }];
const about = { item: 12, pull: 13, commit: 'abcdef1234', run: 'https://github.com/me/app/actions/runs/9' };

test('a failure that is on record is not reported again', () => {
  const { title, body } = report(failures, about);
  assert.match(title, /^Failure after the merge: email › a .* and 1 more$/);
  assert.equal(linkOf(body), 12);
  assert.match(body, /#13[^]*abcdef1234[^]*runs\/9/);
  const known = [{ number: 5, body: body.replaceAll('\n', '\r\n') }];
  const other = { name: 'y', criterion: null };
  const both = new Set(failures.map(({ name }) => name));
  assert.deepEqual(compare(failures, known, both), { fresh: [], known: [5], gone: [], unproven: [] });
  assert.deepEqual(compare([failures[1], other], known, both), { fresh: [other], known: [5], gone: [], unproven: [] });
  assert.deepEqual(compare([other], known, both), { fresh: [other], known: [], gone: [5], unproven: [] });
  assert.deepEqual(compare([], known, both), { fresh: [], known: [], gone: [5], unproven: [] });
  // What does not show up any more may just not have been looked at. Every failure of the record has to be seen in order.
  assert.deepEqual(compare([], known, new Set(['x', 'z'])), { fresh: [], known: [], gone: [], unproven: [5] });
  assert.deepEqual(compare(failures, [{ number: 6, body: 'x' }, { number: 7, body: null }, { number: 8, body: '<!-- agent-workflow-defect:v1 {broken} -->' }, { number: 9, body: '<!-- agent-workflow-defect:v1 {} -->' }, { number: 10, body: '<!-- agent-workflow-defect:v1 {"failures":[]} -->' }], both), { fresh: failures, known: [], gone: [], unproven: [] });
  // It is no work item, even if the owner opened it.
  assert.equal(toWork({ number: 5, title, body, user: { login: 'me' }, state: 'open' }, 'me'), null);
  assert.equal(linkOf(report(failures, { ...about, item: undefined, pull: undefined }).body), null);
});

test('a run proves only what it has seen in order', () => {
  const run = { jobs: {}, tests: [], files: [], criteria: [], readable: [] };
  const proven = (options) => [...provenBy({ ...run, ...options })];
  assert.deepEqual(proven({}), []);
  assert.deepEqual(proven({ tests: [ran('ok', 'passed', 'a.spec.js', 'email'), ran('later', 'skipped'), ran('bad', 'failed')] }), ['a.spec.js › email › ok']);
  // On another system the same test was left out or has failed.
  for (const result of ['skipped', 'failed']) for (const tests of [[ran('a'), ran('a', result)], [ran('a', result), ran('a')]]) assert.deepEqual(proven({ tests }), []);
  assert.deepEqual(proven({ jobs: { test: 'success', security: 'failure', docs: 'skipped' } }), ['job:test']);
  const criteria = [{ id: 'AC-12-1', marks: ['post-merge'] }, { id: 'AC-12-2', marks: ['post-merge'] }, { id: 'AC-12-3', marks: ['test'] }];
  assert.deepEqual(proven({ criteria, tests: [ran('AC-12-1 mail'), ran('AC-12-2 mail', 'skipped'), ran('AC-12-3 x')] }), ['AC-12-1 mail', 'AC-12-3 x', 'criterion:AC-12-1']);

  // The words about a failure may change with the next version of this program, the failure stays the same one.
  const [broken] = failuresOf({ ...run, reported: [], problems: [{ file: 'a.xml', text: 'a.xml could not be read: x' }] });
  const [none] = failuresOf({ ...run, reported: [], problems: [{ file: null, text: 'There is no test report.' }] });
  const [unread] = failuresOf({ ...run, reported: [], problems: [], unreadable: [12] });
  const issues = [broken, none, unread].map((failure, number) => ({ number, body: report([failure], about).body }));
  const [job, lacking] = failuresOf({ ...run, jobs: { security: 'failure' }, reported: [], problems: [], criteria: criteria.slice(0, 1) });
  for (const failure of [broken, none, unread, job, lacking]) {
    const record = { number: 7, body: report([failure], about).body };
    assert.deepEqual(compare([{ ...failure, name: 'said in another way' }], [record], new Set()).known, [7], failure.name);
    assert.deepEqual(compare([{ ...failure, key: 'another' }], [record], new Set()).known, [], failure.name);
  }
  assert.deepEqual(compare([], issues, provenBy({ ...run, files: ['b.xml'] })), { fresh: [], known: [], gone: [1], unproven: [0, 2] });
  assert.deepEqual(compare([], issues, provenBy({ ...run, files: ['a.xml'], readable: [12] })).gone, [0, 1, 2]);
});

test('a record that an earlier version wrote is still recognised', () => {
  const run = { jobs: {}, reported: [], tests: [], problems: [], files: [], criteria: [], readable: [] };
  const criteria = [{ id: 'AC-12-1', marks: ['post-merge'], requirements: ['REQ-12-1'], text: 'x' }];
  for (const [earlier, failing, passing] of [
    ['İş: integration', { jobs: { integration: 'failure' } }, { jobs: { integration: 'success' } }],
    ['AC-12-1 için geçen test yok', { criteria }, { criteria, tests: [ran('AC-12-1 x')] }],
    ['#12 kaydı okunamadı, kriterleri bilinmiyor', { unreadable: [12] }, { readable: [12] }],
    ['Rapor: a.xml', { problems: [{ file: 'a.xml', text: 'x' }] }, { files: ['a.xml'] }],
    ['Rapor: yok', { problems: [{ file: null, text: 'x' }] }, { files: ['b.xml'] }],
  ]) {
    const kept = createHash('sha256').update(earlier).digest('hex').slice(0, 16);
    const records = [{ number: 5, body: `<!-- agent-workflow-defect:v1 {"failures":["${kept}"]} -->` }];
    // It is neither reported a second time nor left open when it is gone.
    assert.deepEqual(compare(failuresOf({ ...run, ...failing }), records, new Set()), { fresh: [], known: [5], gone: [], unproven: [] }, earlier);
    assert.deepEqual(compare([], records, provenBy({ ...run, ...passing })).gone, [5], earlier);
    assert.deepEqual(compare([], records, provenBy(run)).unproven, [5], earlier);
  }
});

test('the record names what was expected', () => {
  const criteria = [{ id: 'AC-12-1', requirements: ['REQ-12-1', 'REQ-12-2'], marks: ['test'], text: 'The address is refused.' }];
  const { body } = report(failures, { ...about, criteria });
  assert.match(body, /^- `email › a <b> --> 'c' \| d` \(AC-12-1, REQ-12-1, REQ-12-2: The address is refused\.\)$/m);
  assert.match(body, /^- `x`$/m);
  assert.match(report(failures, about).body, /\| d` \(AC-12-1\)$/m);
});

test('thousands of failures fit into one record', () => {
  const many = Array.from({ length: 3_000 }, (_, i) => ({ name: `${i} ${'x'.repeat(400)}`, criterion: 'AC-12-1' }));
  const { title, body } = report(many, about);
  assert.ok(title.length <= 256, String(title.length));
  assert.ok(body.length < 65_000, String(body.length));
  assert.match(body, /^- and 2950 more$/m);
  const all = new Set(many.map(({ name }) => name));
  assert.deepEqual(compare(many, [{ number: 5, body }], all), { fresh: [], known: [5], gone: [], unproven: [] });
  // The record does not hold all of them, so nobody can say that all are gone.
  assert.deepEqual(compare([], [{ number: 5, body }], all).unproven, [5]);
});

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const OLD = '1234567890abcdef1234567890abcdef12345678';
const BOT = { login: 'github-actions[bot]' };
const merged = (number, sha, ref) => ({ number, merged_at: '2026-12-27T10:00:00Z', merge_commit_sha: sha, body: `Work item: #${number - 1}\n\nx`, head: { ref } });

/** Work item 12, whose branch is feature/12. `mark` says when its only criterion is checked. */
const work = (number, mark = '[test]', issue = {}) => {
  const texts = documents(number);
  return item(number, { user: { login: 'me' }, approved: ['requirements', 'design'], ...texts, requirements: texts.requirements.replace('[test]', mark), record: { branch: `feature/${number}` }, ...issue });
};

/** Runs the action after the merge of pull request 13, which belongs to item 12. Pull request 15 of item 14 was merged before it. */
async function run(t, { needs = { test: { result: 'success' }, security: { result: 'success' } }, tests = '<testcase name="a"/>', reports = { 'junit/a.xml': `<testsuites>${tests}</testsuites>` }, works = [work(12)], defects = [], labels = ['defect'], pulls = [merged(13, SHA, 'feature/12')], contains = 'ahead', keepsLabels = true, reported = 'test', debt, newest = SHA, refuse } = {}) {
  const { root, put } = workcopy(folder(t));
  for (const [path, text] of Object.entries(reports)) put(`reports/${path}`, text);
  const answer = await runAction('actions/post-merge/main.mjs', {
    cwd: root, refuse, inputs: { reports: 'reports', needs: JSON.stringify(needs), reported }, env: { GITHUB_SHA: SHA, GITHUB_REF_NAME: 'master', GITHUB_RUN_ID: '9', GITHUB_STEP_SUMMARY: join(root, 'summary.md') },
    answer({ method, path, query, body }) {
      if (method === 'POST' && path === '/issues') return { number: 20, labels: keepsLabels ? body.labels.map((name) => ({ name })) : [] };
      if (method !== 'GET') return {};
      if (path === '/issues') return query.state !== 'open' ? [] : query.creator === 'me' ? works : query.labels === 'defect' ? defects : [];
      if (path === '/pulls') return query.state === 'closed' ? [{ number: 3, merged_at: null, head: { ref: 'feature/14' } }, merged(13, SHA, 'feature/12'), merged(15, OLD, 'feature/14'), { ...merged(17, OLD, 'feature/16'), merged_at: null }].filter(({ head: { ref } }) => query.head === `me:${ref}`) : [];
      return { '/issues/16': debt, '/commits/master': { sha: newest }, '/pulls/13': merged(13, SHA, 'feature/12'), '/pulls/15': merged(15, OLD, 'feature/14'), [`/commits/${SHA}/pulls`]: pulls, [`/compare/${OLD}...${SHA}`]: { status: contains }, ...(labels.includes('defect') && { '/labels/defect': { name: 'defect' } }) }[path];
    },
  });
  return { ...answer, requests: answer.writes.map(([method, path]) => `${method} ${path}`), summary: existsSync(join(root, 'summary.md')) ? readFileSync(join(root, 'summary.md'), 'utf8') : '' };
}
const FAILING = { needs: { test: { result: 'failure' }, security: { result: 'success' } }, tests: '<testcase name="AC-12-1 rejects"><failure message="secret token"/></testcase>' };

test('the action opens one record for what failed and fails itself', async (t) => {
  const good = await run(t);
  assert.deepEqual([good.code, good.writes], [0, []], good.output);
  assert.match(good.summary, /passed/);
  const bad = await run(t, { ...FAILING, labels: [] });
  assert.equal(bad.code, 1);
  assert.deepEqual(bad.requests, ['POST /labels', 'POST /issues'], bad.output);
  const { title, body, labels } = bad.writes[1][2];
  assert.deepEqual(labels, ['defect']);
  assert.match(title, /AC-12-1 rejects/);
  assert.equal(linkOf(body), 12);
  assert.match(body, /PR: #13[^]*AC-12-1, REQ-12-1: A wrong address is refused/);
  assert.match(bad.summary, /AC-12-1 rejects[^]*#20/);
  assert.match(bad.output, /::error::1 failures, record #20: AC-12-1 rejects/);
  assert.doesNotMatch(body + bad.summary + bad.output, /secret token/);

  // The next run finds the record and adds to it.
  const again = await run(t, { ...FAILING, defects: [{ number: 20, body, user: BOT }] });
  assert.equal(again.code, 1);
  assert.deepEqual(again.requests, ['POST /issues/20/comments']);
  assert.match(again.writes[0][2].body, /abcdef1.*runs\/9/);
  // What others wrote hides nothing.
  assert.deepEqual((await run(t, { ...FAILING, defects: [{ number: 21, body, user: { login: 'somebody' } }] })).requests, ['POST /issues']);
});

test('a record is closed when its failure is gone', async (t) => {
  const { body } = (await run(t, FAILING)).writes[0][2];
  const defects = [{ number: 20, body, user: BOT }];
  const tests = '<testcase name="AC-12-1 rejects"/>';
  const good = await run(t, { defects, tests });
  assert.equal(good.code, 0);
  assert.deepEqual(good.requests, ['POST /issues/20/comments', 'PATCH /issues/20']);
  assert.match(good.writes[0][2].body, /not in commit abcdef1.*runs\/9/);
  assert.deepEqual(good.writes[1][2], { state: 'closed', state_reason: 'completed' });
  assert.match(good.summary, /nothing of it is left: #20/);
  // Another job may fail meanwhile.
  assert.deepEqual((await run(t, { defects, tests, needs: { test: { result: 'success' }, security: { result: 'failure' } } })).requests, ['POST /issues', 'POST /issues/20/comments', 'PATCH /issues/20']);
  // Tests that did not end, or whose report is lost, prove nothing.
  assert.deepEqual((await run(t, { defects, needs: { test: { result: 'failure' } }, reports: {} })).requests, ['POST /issues']);
  assert.deepEqual((await run(t, { defects, reports: { 'a.xml': '<testsuites>', 'b.xml': `<testsuites>${tests}</testsuites>` } })).requests, ['POST /issues']);
  // Somebody has started the run of an older merge again. The failure may have come after it.
  assert.deepEqual((await run(t, { defects, tests, newest: OLD })).requests, []);
});

test('a record stays open when its test was skipped, renamed or taken out', async (t) => {
  const { body } = (await run(t, FAILING)).writes[0][2];
  const defects = [{ number: 20, body, user: BOT }];
  for (const tests of ['<testcase name="AC-12-1 rejects"><skipped/></testcase>', '<testcase name="AC-12-1 refuses"/>', '<testcase name="a"/>']) {
    const { requests, writes, summary } = await run(t, { defects, tests });
    assert.deepEqual(requests, ['POST /issues/20/comments'], tests);
    assert.match(writes[0][2].body, /abcdef1[^]*neither did its correction[^]*Close it yourself/);
    assert.match(summary, /Still open.*: #20/);
    assert.deepEqual((await run(t, { defects, tests, newest: OLD })).requests, []);
  }
});

test('a criterion stays due while its correction is under way', async (t) => {
  const correcting = { works: [work(14, '[post-merge]', { record: { branch: 'fix/20', fixes: { number: 20, label: 'defect', since: 1, pull: 15 } } })] };
  const { body } = (await run(t, correcting)).writes[0][2];
  assert.match(body, /No passed test for AC-14-1/);
  const defects = [{ number: 20, body, user: BOT }];
  assert.deepEqual((await run(t, { ...correcting, defects })).requests, ['POST /issues/20/comments']);
  assert.deepEqual((await run(t, { ...correcting, defects, tests: '<testcase name="AC-14-1 mail"/>' })).requests, ['POST /issues/20/comments', 'PATCH /issues/20']);
  assert.equal((await run(t, { ...correcting, contains: 'behind' })).code, 0);
});

test('what no test can show is closed by the pull request that puts it right', async (t) => {
  const debt = { number: 16, state: 'open', body: 'Work item: #12\n\nx', user: { login: 'me' } };
  const fixes = (label, branch = 'feature/12') => ({ works: [work(12, '[test]', { record: { branch, fixes: { number: 16, label, since: 1, pull: 15 } } })] });
  for (const label of ['docs-debt', 'defect']) {
    const { requests, writes } = await run(t, { debt, ...fixes(label) });
    assert.deepEqual(requests, ['POST /issues/16/comments', 'PATCH /issues/16']);
    assert.match(writes[0][2].body, /#13/);
  }
  for (const options of [
    // A record of this action is closed by the tests alone.
    { debt: { ...debt, user: BOT }, ...fixes('defect') }, { debt, ...fixes('docs-debt', 'docs/16') }, { debt: { ...debt, state: 'closed' }, ...fixes('docs-debt') },
    { debt: { ...debt, body: 'Work item: #14' }, ...fixes('docs-debt') }, fixes('docs-debt'),
  ]) assert.deepEqual((await run(t, options)).requests, []);
});

test('the action refuses a job it knows nothing about', async (t) => {
  const { code, output } = await run(t, { reported: 'tests' });
  assert.notEqual(code, 0);
  assert.match(output, /A job in "reported" is not in "needs": tests/);
});

test('the action looks for the criteria of every item that was merged', async (t) => {
  const missing = await run(t, { works: [work(12, '[post-merge]')] });
  assert.equal(missing.code, 1);
  assert.match(missing.writes.at(-1)[2].body, /No passed test for AC-12-1/);
  assert.equal((await run(t, { works: [work(12, '[post-merge]')], tests: '<testcase name="AC-12-1 mail"/>' })).code, 0);

  // The run for the merge before this one may have been lost. What it lacks is not the fault of the newer merge.
  const both = { works: [work(12, '[post-merge]'), work(14, '[post-merge]')] };
  const { writes } = await run(t, both);
  assert.deepEqual(writes.map(([, , { body }]) => [linkOf(body), /AC-\d+-1/.exec(body)[0]]), [[12, 'AC-12-1'], [14, 'AC-14-1']]);
  assert.deepEqual((await run(t, { ...both, contains: 'diverged' })).writes.map(([, , { body }]) => linkOf(body)), [12]);
  // An item that is still worked on is not due, also when a pull request of it was closed or its branch has served item 14 before.
  assert.equal((await run(t, { works: [work(16, '[post-merge]'), work(18, '[post-merge]', { record: { branch: null } }), work(20, '[post-merge]', { record: { branch: 'feature/14', earlier: { pull: 15 } } })] })).code, 0);
});

test('the action says when the criteria cannot be known', async (t) => {
  const damaged = work(12, '[test]', { body: '<!-- agent-workflow:state {} -->' });
  const { code, writes } = await run(t, { works: [damaged] });
  assert.equal(code, 1);
  const { body } = writes.at(-1)[2];
  assert.match(body, /^Work item: #12$[^]*record of #12 could not be read/m);
  // The merge of another item does not put it right.
  const defects = [{ number: 20, body, user: BOT }];
  assert.deepEqual((await run(t, { works: [damaged, work(14)], defects, pulls: [merged(15, SHA, 'feature/14')] })).requests, ['POST /issues/20/comments']);
  assert.deepEqual((await run(t, { works: [work(12)], defects })).requests, ['POST /issues/20/comments', 'PATCH /issues/20']);
});

test('the action works for a commit without a work item', async (t) => {
  for (const options of [{ pulls: [] }, { pulls: [{ ...merged(13, SHA, 'x'), body: null }] }, { works: [] }, { pulls: [merged(13, OLD, 'feature/12')] }]) {
    assert.equal((await run(t, options)).code, 0);
    const { writes: [[, , { body }]] } = await run(t, { ...options, needs: { test: { result: 'success' }, security: { result: 'failure' } } });
    assert.equal(linkOf(body), null);
    assert.match(body, /Job: security/);
  }
});

test('the action fails when the record cannot be written', async (t) => {
  assert.notEqual((await run(t, { ...FAILING, refuse: [{ on: 'POST /issues', status: 403 }] })).code, 0);
  const { code, output } = await run(t, { ...FAILING, keepsLabels: false });
  assert.notEqual(code, 0);
  assert.match(output, /#20 was opened, but not its label "defect"/);
});
