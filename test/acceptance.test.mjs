import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { documents, folder, item, runAction, workcopy } from './support.mjs';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const report = (...tests) => `<testsuites>${tests.map(([name, inside = '']) => `<testcase name="${name}">${inside}</testcase>`).join('')}</testsuites>`;
const PASSED = report(['AC-12-1 rejects a wrong address']);

/** Runs the action for pull request 7, whose branch is feature/x. */
async function run(t, { body = 'Work item: #12\r\n\r\nText', reports = { 'junit/a.xml': PASSED }, issue, needs = '{"check":{"result":"success","outputs":{}},"security":{"result":"failure"}}', event, refuse } = {}) {
  const { root, put } = workcopy(folder(t));
  for (const [path, text] of Object.entries(reports)) put(`reports/${path}`, text);
  put('event.json', JSON.stringify(event ?? { pull_request: { number: 7, body: 'an older text', head: { sha: SHA, ref: 'feature/x' } } }));
  const known = issue === null ? undefined : item(12, { user: { login: 'me' }, approved: ['requirements', 'design'], ...documents(12), ...issue, record: { branch: 'feature/x', ...issue?.record } });
  const answer = await runAction('actions/acceptance/main.mjs', {
    cwd: root, refuse, inputs: { reports: 'reports', needs },
    env: { GITHUB_EVENT_PATH: join(root, 'event.json'), GITHUB_STEP_SUMMARY: join(root, 'summary.md'), GITHUB_RUN_ID: '99' },
    answer: ({ path }) => ({ '/pulls/7': { number: 7, body }, '/issues/12': known })[path],
  });
  const read = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), 'utf8') : null);
  assert.deepEqual(answer.writes, []);
  return { ...answer, verification: JSON.parse(read('verification.json')), summary: read('summary.md') };
}

test('writes which test proves which criterion', async (t) => {
  const { code, verification, summary, output } = await run(t);
  assert.equal(code, 0, output);
  assert.deepEqual(verification, {
    version: 1, repository: 'me/app', commit: SHA, pull: 7, workItem: 12, run: 'https://github.com/me/app/actions/runs/99', result: 'passed', problems: [],
    criteria: [{ id: 'AC-12-1', requirements: ['REQ-12-1'], marks: ['test'], text: 'Geçersiz adres reddedilir.', result: 'passed', tests: [{ name: 'AC-12-1 rejects a wrong address', result: 'passed' }] }],
    checks: { check: 'success', security: 'failure' },
  });
  assert.match(summary, /Kabul kriterleri: geçti[^]*#12[^]*\| AC-12-1 Geçersiz adres reddedilir\. \| geçti \| `AC-12-1 rejects a wrong address` \|/);
});

test('fails the job as long as a criterion is open', async (t) => {
  const fails = async (options, expected) => {
    const { code, verification, summary, output } = await run(t, options);
    assert.equal(code, 1, output);
    assert.equal(verification.result, 'failed');
    assert.match(summary, expected);
    assert.match(output, /^::error::/m);
  };
  await Promise.all([
    fails({ reports: { 'junit/a.xml': report(['AC-12-1 a', '<failure/>']) } }, /AC-12-1 .*\| geçmedi \|/),
    fails({ reports: { 'junit/a.xml': report(['AC-12-10 a']) } }, /AC-12-1 .*\| testi yok \|/),
    fails({ reports: { 'junit/a.xml': report(['AC-12-1 a', '<skipped/>']) } }, /AC-12-1 .*\| atlandı \|/),
    // The same test on two systems counts twice.
    fails({ reports: { 'junit-linux/a.xml': PASSED, 'junit-windows/a.xml': report(['AC-12-1 a', '<failure/>']) } }, /geçmedi/),
    fails({ reports: {} }, /Test raporu yok/),
    fails({ reports: { 'junit/a.xml': PASSED, 'junit/b.xml': PASSED.slice(0, 40) } }, /b\.xml okunamadı/),
  ]);
});

test('without a work item there is nothing to compare', async (t) => {
  for (const body of ['', null]) {
    const { code, verification, summary } = await run(t, { body, reports: {} });
    assert.equal(code, 0);
    assert.deepEqual([verification.result, verification.workItem, verification.criteria], ['not-applicable', null, []]);
    assert.match(summary, /uygulanmaz/);
  }
});

test('a work item that does not cover this pull request proves nothing', async (t) => {
  for (const [issue, expected] of [
    [null, /#12 bir iş kaydı değil/], [{ user: { login: 'stranger' } }, /#12 bir iş kaydı değil/], [{ body: '<!-- agent-workflow:state {} -->' }, /#12 kaydı okunamıyor/], [{ state: 'closed' }, /#12 kapalı/],
    [{ record: { branch: 'feature/y' } }, /#12 başka bir dalda/], [{ approved: ['requirements'] }, /#12 için iki belgenin de geçerli onayı yok/],
  ]) {
    const { code, verification } = await run(t, { issue });
    assert.equal(code, 1);
    assert.match(verification.problems.join(), expected);
  }
  // An item that is stopped for a while keeps the result of its tests; the gate waits for it anyway.
  assert.equal((await run(t, { issue: { record: { blocked: 'x' } } })).code, 0);
});

test('a correction after the merge is judged by its tests, whatever it corrects', async (t) => {
  for (const label of ['defect', 'docs-debt']) {
    const issue = { record: { fixes: { number: 15, label, pull: 5, since: 1, head: SHA } } };
    const { code, verification, output } = await run(t, { issue });
    assert.deepEqual([code, verification.problems], [0, []], output);
    assert.equal((await run(t, { issue, reports: { 'junit/a.xml': report(['AC-12-1 a', '<failure/>']) } })).code, 1);
  }
});

test('nothing passes when GitHub cannot be read or there is no pull request', async (t) => {
  for (const options of [{ refuse: [{ on: 'GET /issues/12', status: 403 }] }, { refuse: [{ on: 'GET /pulls/7', status: 404 }] }, { event: { ref: 'refs/heads/master' } }]) {
    const { code, verification } = await run(t, options);
    assert.notEqual(code, 0);
    assert.equal(verification, null);
  }
});

test('names from a report cannot change the page or the log', async (t) => {
  const { summary, output } = await run(t, { reports: { 'junit/a.xml': report(['AC-12-1 a | b `c`&#10;::error::x&#10;&lt;b&gt;', '<failure/>']) } });
  assert.match(summary, /\| `AC-12-1 a \\\| b 'c' ::error::x <b>` \|/);
  assert.equal(output.match(/^::error::/gm).length, 1);
});
