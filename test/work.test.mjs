import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaults } from '../scripts/config.mjs';
import { changeSession, readProject } from '../scripts/project.mjs';
import { begin, claim, saveRun } from '../scripts/runs.mjs';
import { changeWork, createWork, listWork, readFacts, readWork, syncRuns } from '../scripts/work.mjs';
import { clone, documents, folder, hub, item, standIns } from './support.mjs';

/** A project on a stand-in for GitHub. The module under test calls `gh`, so the path of this process points at the stand-in. */
function project(t, { env = {}, settings } = {}) {
  const place = clone(t, settings);
  const github = hub(place);
  const { PATH, FAKE_GH } = standIns(t, { gh: { file: github.file } });
  Object.assign(process.env, { PATH, FAKE_GH, CLAUDE_CODE_REMOTE: env.CLAUDE_CODE_REMOTE ?? '' });
  return { ...place, github, project: readProject({ dir: place.work.root, session: 's1', env }) };
}
const failsWith = (promise, expected) => assert.rejects(promise, (error) => { assert.match(error.message, expected); return true; });

test('only an issue of the owner is a record', async (t) => {
  const { github, project: p } = project(t);
  const { body } = item(1);
  github.change({ issues: [item(1, { user: { login: 'O' } }), item(2, { user: { login: 'stranger' } }), item(3, { body: 'An ordinary issue.' }), item(4, { body: body.replace(/"v":\d+/, '"v":99') })], pulls: [{ number: 5, state: 'open', head: 'x', base: 'master', body }] });
  assert.deepEqual((await listWork(p)).map(({ number, record: r }) => [number, r !== null]), [[1, true], [4, false]]);
  assert.equal((await readWork(p, 1)).title, 'Item 1');
  assert.equal((await readWork(p, 4)).record, null);
  for (const number of [2, 3, 5]) await failsWith(readWork(p, number), /is not a work item/);
  await failsWith(readWork(p, 99), /#99 was not found/);
  await failsWith(changeWork(p, 4, (r) => r), /cannot be read/);
  assert.deepEqual(github.read().writes, []);
});

test('a second try finds the item it made', async (t) => {
  const { github, project: p } = project(t);
  const wanted = { type: 'fix', title: 'The e-mail can change', request: 'The user wants it.' };
  const first = await createWork(p, wanted);
  assert.deepEqual([first.number, first.found, first.record.state.type, first.record.request], [1, false, 'fix', 'The user wants it.']);
  const second = await createWork(p, { ...wanted, title: '  the E-MAIL  can CHANGE ' });
  assert.deepEqual([second.number, second.found], [1, true]);
  assert.equal(github.read().issues.length, 1);
  // An issue of another account would never count, so it is not opened at all.
  github.change({ login: 'someone' });
  await failsWith(createWork(p, { ...wanted, title: 'other' }), /not opened: gh works with the account someone.*owner of the repository, o,/);
  assert.equal(github.read().issues.length, 1);
});

test('a change reads the record again and keeps what others wrote', async (t) => {
  const { github, project: p } = project(t);
  github.change({ issues: [item(1)] });
  await Promise.all(['coder', 'tester', 'security'].map((role) => changeWork(p, 1, (r) => ({ ...r, state: { ...r.state, retried: { ...r.state.retried, [role]: 1 } } }))));
  assert.deepEqual(Object.keys((await readWork(p, 1)).record.state.retried).sort(), ['coder', 'security', 'tester']);
  const { writes } = github.read();
  await changeWork(p, 1, (r) => r);
  assert.equal(github.read().writes.length, writes.length);
});

/** Another copy of the project, such as one in the cloud. It shares nothing with the first one but GitHub. */
const copyOf = (t, p) => ({ ...p, folder: join(folder(t), 'agentic'), environment: 'cloud' });
const changes = (p, number, state) => changeWork(p, number, (r) => ({ ...r, state: { ...r.state, ...state, retried: { ...r.state.retried, ...state.retried } } }));

test('two copies of a project never undo what the other one wrote', async (t) => {
  const { github, project: here } = project(t);
  github.change({ issues: [item(1)] });
  const there = copyOf(t, here);
  await Promise.all([changes(here, 1, { retried: { coder: 1 } }), changes(there, 1, { blocked: 'Dur.' }), changes(here, 1, { retried: { tester: 1 } }), changes(there, 1, { branch: 'feature/x' })]);
  const { blocked, branch, retried } = (await readWork(here, 1)).record.state;
  assert.deepEqual([blocked, branch, retried], ['Dur.', 'feature/x', { coder: 1, tester: 1 }]);
  assert.deepEqual(github.read().reactions, []);
});

test('a copy waits for the claim of another one, but not for one that was left behind', async (t) => {
  const { github, project: p } = project(t);
  const claim = (seconds) => ({ id: 5, issue: '1', content: 'eyes', user: { login: 'o' }, created_at: new Date(Date.now() - seconds * 1000).toISOString() });
  // Its last try begins late and still gets the time it needs.
  github.change({ issues: [item(1)], reactions: [claim(5)], slow: 3_000 });
  await failsWith(changes({ ...p, within: 5_000 }, 1, { blocked: 'Dur.' }), /another copy.*#1 .*Try again/i);
  assert.deepEqual([github.read().writes, github.read().reactions.length], [[], 1]);
  // Reading, and a role that has nothing new to tell, need no claim.
  github.change({ slow: 0 });
  assert.equal((await syncRuns(p, 1)).number, 1);
  assert.equal(github.read().reactions.length, 1);
  github.change({ reactions: [claim(90)] });
  await changes(p, 1, { blocked: 'Dur.' });
  assert.deepEqual([(await readWork(p, 1)).record.state.blocked, github.read().reactions], ['Dur.', []]);
});

test('a change that fails gives its claim back, one without an answer keeps it', async (t) => {
  const { github, project: p } = project(t);
  github.change({ issues: [item(1)], refuse: [{ on: 'PATCH', status: 502, times: 1 }] });
  await failsWith(changes(p, 1, { blocked: 'Dur.' }), /HTTP 502/);
  await failsWith(changeWork(p, 1, () => { throw new Error('invalid'); }), /invalid/);
  assert.deepEqual(github.read().reactions, []);
  // The write may still arrive.
  await failsWith(changeWork(p, 1, () => { throw Object.assign(new Error('no answer'), { timedOut: true }); }), /no answer/);
  assert.equal(github.read().reactions.length, 1);
});

test('only the account of the owner changes a record', async (t) => {
  const { github, project: p } = project(t);
  github.change({ issues: [item(1)], login: 'someone' });
  await failsWith(changes(p, 1, { blocked: 'Dur.' }), /gh works with the account someone.*owner of the repository, o,/);
  assert.deepEqual([github.read().writes, github.read().reactions], [[], []]);
});

test('two roles that end together are both kept', async (t) => {
  const { github, work, project: p } = project(t);
  github.change({ issues: [item(1, { record: { runs: [{ id: 'cloud-1', role: 'analyst', startedAt: 1, minutes: 3, failed: false }] } })] });
  changeSession(p, 's1', { id: 's1', work: 1 });
  const child = async (id, role) => {
    const run = { ...await claim(p.folder, begin({ id, role, session: 's1', root: work.root, work: 1, config: defaults })), endedAt: Date.now() + 60_000, model: 'm', effort: 'high' };
    const code = `import { saveRun } from ${JSON.stringify(new URL('../scripts/runs.mjs', import.meta.url))}; import { syncRuns } from ${JSON.stringify(new URL('../scripts/work.mjs', import.meta.url))};
      const { project, run } = JSON.parse(process.env.INPUT); saveRun(project.folder, run); await syncRuns(project, 1);`;
    return new Promise((resolve) => spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, INPUT: JSON.stringify({ project: p, run }) }, stdio: 'inherit' }).on('close', resolve));
  };
  assert.deepEqual(await Promise.all([child('a', 'coder'), child('b', 'security')]), [0, 0]);
  const { runs } = (await readWork(p, 1)).record.state;
  assert.deepEqual(runs.map((run) => run.id).sort(), ['a', 'b', 'cloud-1']);
  assert.deepEqual({ ...runs.find((run) => run.id === 'a'), startedAt: 0 }, { id: 'a', role: 'coder', model: 'm', effort: 'high', version: null, startedAt: 0, commit: work.git('rev-parse', 'HEAD'), minutes: 1, failed: false, tokens: null, env: 'local' });
});

test('runs that could not be written follow later, without what went wrong', async (t) => {
  const { github, work, project: p } = project(t);
  github.change({ issues: [item(1)], refuse: [{ on: 'PATCH', times: 1 }] });
  changeSession(p, 's1', { id: 's1', work: 1 });
  // A role that found changes nobody has committed did not look at a commit.
  work.put('src/draft.js', 'x');
  const run = await claim(p.folder, begin({ id: 'a', role: 'coder', session: 's1', root: work.root, work: 1, config: defaults }));
  saveRun(p.folder, begin({ id: 'b', role: 'coder', session: 's1', root: work.root, work: 2, config: defaults }));
  await failsWith(syncRuns(p, 1), /PATCH/);
  assert.equal((await syncRuns(p, 1)).record.state.runs[0].minutes, null);
  saveRun(p.folder, { ...run, endedAt: Date.now(), problem: 'src/secret.js', tokens: { in: 5, cached: 2, out: 1 } });
  const { runs } = (await syncRuns(p, 1)).record.state;
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0].failed, runs[0].commit, runs[0].tokens], [true, null, { in: 5, cached: 2, out: 1 }]);
  assert.doesNotMatch(github.read().issues[0].body, /secret/);
});

test('reading goes on when GitHub is away for a moment, writing is never repeated', async (t) => {
  const { github, project: p } = project(t);
  github.change({ issues: [item(1)], refuse: [{ on: 'GET', times: 1 }, { on: 'GET', status: 502, times: 1 }] });
  assert.equal((await readWork(p, 1)).number, 1);
  github.change({ refuse: [{ on: 'POST', status: 502 }] });
  const before = github.read().calls;
  await failsWith(createWork(p, { type: 'fix', title: 'x', request: 'x' }), /HTTP 502/);
  // The list of open items, the account, and one try to open the item.
  assert.equal(github.read().calls - before, 3);
  // A refusal does not go away by asking again.
  github.change({ refuse: [{ on: 'GET', status: 403 }], calls: 0 });
  await failsWith(readWork(p, 1), /HTTP 403/);
  assert.equal(github.read().calls, 1);
});

test('the facts hold what the stage needs', async (t) => {
  const { github, origin, work, project: p } = project(t);
  const works = (earlier) => github.change({ issues: [item(1, { ...documents(1, { risk: 'high' }), approved: ['requirements', 'design'], record: { branch: 'feature/x', earlier, runs: [{ id: 'a', role: 'coder', startedAt: 1, minutes: 3, failed: false }] } })] });
  works({ pull: 7 });
  const facts = async () => readFacts(p, await readWork(p, 1));
  const first = await facts();
  assert.deepEqual([first.branch, first.pull, first.approved, first.missing], [false, null, { requirements: true, design: true }, ['tester', 'security', 'reviewer']]);
  // A branch whose name only starts alike is another one.
  origin.git('branch', 'feature/x-2');
  assert.equal((await facts()).branch, false);
  origin.git('branch', 'feature/x');
  assert.equal((await facts()).branch, true);

  const head = origin.git('rev-parse', 'feature/x');
  const pull = (number, more) => ({ number, state: 'closed', draft: false, title: 't', head: 'feature/x', base: 'master', ...more });
  github.change({ pulls: [pull(9, {}), pull(8, { state: 'open' }), pull(7, { merged_at: 'then' }), pull(6, { state: 'open', head: 'other' })], checks: [{ name: 'check', status: 'completed', conclusion: 'success' }, { name: 'gate', status: 'completed', conclusion: 'cancelled' }], statuses: [...Array.from({ length: 35 }, (_, i) => ({ context: `ci/${i}`, state: 'success' })), { context: 'ci/x', state: 'pending' }], threads: [true, false], files: [{ filename: 'a', previous_filename: 'b' }], reviews: [{ user: { login: 'u' }, state: 'CHANGES_REQUESTED', commit_id: 'c', body: 'r' }] });
  const { pull: open } = await facts();
  assert.deepEqual([open.number, open.state, open.head, open.unresolvedThreads, open.changesRequested, open.files], [8, 'open', head, 1, true, ['a', 'b']]);
  assert.deepEqual([open.checks.length, open.checks[0].name, open.checks.filter((c) => c.status !== 'completed')], [37, 'check', [{ name: 'ci/x', status: 'in_progress', conclusion: 'failure' }]]);
  works();
  assert.deepEqual((({ number, state }) => [number, state])((await facts()).pull), [7, 'merged']);
  github.change({ pulls: [pull(9, {})] });
  assert.equal((await facts()).pull.state, 'closed');
  assert.equal(work.git('status', '--porcelain'), '');
});

test('the facts say what the gate asks of the work item', async (t) => {
  const { github, origin, project: p } = project(t);
  const texts = documents(1, { docs: 'yes' });
  const debt = { number: 5, state: 'open', user: { login: 'o' }, title: 'x', labels: [{ name: 'docs-debt' }], body: 'Work item: #1\r\n' };
  const works = [item(1, { ...texts, approved: ['requirements', 'design'], record: { branch: 'feature/x' } }), item(2)];
  const pull = { number: 8, state: 'open', draft: false, title: 't', head: 'feature/x', base: 'master', body: 'Work item: #1\n\nSummary' };
  origin.git('switch', '-q', '-c', 'feature/x');
  origin.put('.agentic/work/1/design.md', texts.design);
  origin.commit('design');
  const facts = async (issues = [], change = {}) => {
    github.change({ issues: [...works, ...issues], pulls: [{ ...pull, ...change }] });
    return readFacts(p, await readWork(p, 1));
  };
  const first = await facts();
  assert.deepEqual([first.pull.linked, first.pull.documents, first.debt], [true, { requirements: null, design: texts.design }, false]);
  assert.ok(first.missing.includes('documentation'));
  // What is written down as missing no longer holds the pull request up.
  const owed = await facts([debt]);
  assert.deepEqual([owed.debt, owed.missing], [true, ['coder', 'tester']]);
  for (const other of [{ ...debt, body: 'Work item: #2' }, { ...debt, state: 'closed' }, { ...debt, labels: [{ name: 'defect' }] }, { ...debt, user: { login: 'stranger' } }]) assert.equal((await facts([other])).debt, false);
  for (const body of ['Work item: #10', 'see Work item: #1', null]) assert.equal((await facts([], { body })).pull.linked, false, body);
});

test('a role whose tries are used up is named', async (t) => {
  const { github, project: p } = project(t);
  const runs = [1, 2, 3].map((startedAt) => ({ id: `r${startedAt}`, role: 'coder', startedAt, minutes: 1, failed: true }));
  const failed = async (record) => { github.change({ issues: [item(1, { record })] }); return (await readFacts(p, await readWork(p, 1))).failed; };
  assert.equal(await failed({ runs }), 'coder');
  assert.equal(await failed({ runs: runs.slice(1) }), null);
  assert.equal(await failed({ runs, retried: { coder: 2 } }), null);
});

test('checks are read from Actions when the key may not read them', async (t) => {
  const { github, origin, project: p } = project(t);
  origin.git('branch', 'feature/x');
  github.change({
    issues: [item(1, { record: { branch: 'feature/x' } })],
    pulls: [{ number: 8, state: 'open', draft: false, title: 't', head: 'feature/x', base: 'master' }], refuse: [{ on: 'check-runs', status: 403 }],
    runs: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success', jobs: [{ name: 'check', status: 'completed', conclusion: 'success' }] }, { id: 2, name: 'Scan', status: 'queued', conclusion: null, jobs: [] },
      // The job of the gate counts for nobody, and a run that made room for a newer one before its first job is no check on GitHub either. One that could not start is a failure.
      { id: 5, name: 'Review gate', status: 'in_progress', conclusion: null, jobs: [{ name: 'gate', status: 'in_progress', conclusion: null }] },
      { id: 3, name: 'CI', status: 'completed', conclusion: 'cancelled', jobs: [] }, { id: 4, name: 'Broken', status: 'completed', conclusion: 'startup_failure', jobs: [] }],
  });
  const { pull } = await readFacts(p, await readWork(p, 1));
  assert.deepEqual(pull.checks.map((c) => [c.name, c.status, c.conclusion]), [['check', 'completed', 'success'], ['Scan', 'queued', null], ['Broken', 'completed', 'startup_failure']]);
  github.change({ refuse: [{ on: 'check-runs', status: 404 }] });
  await failsWith(readFacts(p, await readWork(p, 1)), /HTTP 404/);
});

test('in the cloud open comments are read without GraphQL', async (t) => {
  const { github, origin, project: p } = project(t, { env: { CLAUDE_CODE_REMOTE: 'true' } });
  origin.git('branch', 'feature/x');
  github.change({ issues: [item(1, { record: { branch: 'feature/x' } })], pulls: [{ number: 8, state: 'open', draft: false, title: 't', head: 'feature/x', base: 'master' }], threads: [false, true, false] });
  assert.equal((await readFacts(p, await readWork(p, 1))).pull.unresolvedThreads, 2);
});

