import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approve, EMPTY } from '../scripts/record.mjs';
import { failures, neededRoles, stageOf } from '../scripts/stage.mjs';
import { documents } from './support.mjs';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const BOT = 'chatgpt-codex-connector[bot]';
const options = { reviewer: BOT, checks: ['check'], maxRounds: 5, documentation: ['docs/**'] };
const verdict = (sha = HEAD) => ({ author: BOT, commit: sha, body: `Didn't find any major issues.\n**Reviewed commit:** ${sha}` });
const TEXTS = documents(12);
const PULL = {
  number: 7, url: 'u', state: 'open', draft: false, sameRepository: true, labels: [], files: ['src/a.js'], head: HEAD, unresolvedThreads: 0, changesRequested: false,
  notes: [verdict()], checks: [{ name: 'check', status: 'completed', conclusion: 'success' }], linked: true, documents: TEXTS,
};
const record = (patch = {}, texts = TEXTS) => approve({ state: { ...EMPTY, branch: 'feature/x', ...patch }, request: 'x', ...texts }, ['requirements', 'design'], 'then');
const FACTS = { number: 12, open: true, done: false, record: record(), approved: { requirements: true, design: true }, failed: null, branch: true, pull: PULL, missing: [], debt: false };
const at = (patch = {}, pull = {}) => stageOf({ ...FACTS, ...(patch.pull !== null && { pull: { ...PULL, ...pull } }), ...patch }, options);

test('every stage follows from what is on GitHub', () => {
  for (const [patch, pull, stage, waitsFor] of [
    [{ approved: {}, record: { ...record(), requirements: null }, pull: null }, {}, 'DISCOVERY', 'orchestrator'],
    [{ approved: {}, pull: null }, {}, 'DISCOVERY', 'user'],
    [{ approved: { requirements: true }, record: { ...record(), design: null }, pull: null }, {}, 'REQUIREMENTS_APPROVED', 'orchestrator'],
    [{ approved: { requirements: true }, pull: null }, {}, 'DESIGNING', 'user'],
    // A text that changed after its approval sends the work back, whether or not there is a pull request.
    [{ approved: { requirements: true } }, {}, 'DESIGNING', 'user'],
    [{ approved: {} }, { draft: true }, 'DISCOVERY', 'user'],
    [{ branch: false, pull: null }, {}, 'DESIGN_APPROVED', 'orchestrator'],
    [{ pull: null }, {}, 'IMPLEMENTING', 'orchestrator'],
    [{}, { draft: true }, 'PR_OPEN', 'orchestrator'],
    [{}, { notes: [] }, 'REVIEWING', 'github'],
    [{}, { notes: [verdict('1'.repeat(40))] }, 'REVIEWING', 'github'],
    [{}, { unresolvedThreads: 2 }, 'CHANGES_REQUESTED', 'orchestrator'],
    [{}, { changesRequested: true }, 'CHANGES_REQUESTED', 'orchestrator'],
    [{}, { checks: [{ name: 'check', status: 'in_progress', conclusion: null }] }, 'CI_VALIDATION', 'github'],
    [{}, { checks: [] }, 'CI_VALIDATION', 'github'],
    [{}, { checks: [{ name: 'check', status: 'completed', conclusion: 'failure' }] }, 'CI_VALIDATION', 'orchestrator'],
    [{}, {}, 'READY_TO_MERGE', 'github'],
    [{}, { state: 'merged' }, 'MERGED', 'orchestrator'],
    [{ open: false, done: true }, {}, 'COMPLETED', null],
    [{ open: false }, {}, 'COMPLETED', null],
    [{ record: record({ blocked: 'Codex girişi yok' }) }, {}, 'BLOCKED', 'user'],
    [{ failed: 'coder' }, {}, 'FAILED', 'user'],
    [{ failed: 'coder', approved: {} }, { state: 'merged' }, 'MERGED', 'orchestrator'],
  ]) {
    const found = at(patch, pull);
    assert.deepEqual([found.stage, found.waitsFor], [stage, waitsFor], JSON.stringify([patch, pull]));
    assert.ok(found.why);
    assert.equal(found.next === null, stage === 'COMPLETED');
  }
});

test('an unreadable record is blocked, never ready', () => {
  const found = at({ record: null, approved: {} });
  assert.deepEqual([found.stage, found.waitsFor], ['BLOCKED', 'user']);
  assert.match(at({ record: record({ blocked: 'Codex girişi yok.' }) }).why, /^Codex girişi yok\.$/);
  // Whatever else the gate may find wrong with the item, nobody is told that it will merge.
  const bare = at({ record: { ...record(), state: EMPTY } });
  assert.deepEqual([bare.stage, bare.waitsFor], ['BLOCKED', 'user']);
});

test('what needs work comes before what only takes time', () => {
  const failed = [{ name: 'check', status: 'completed', conclusion: 'failure' }];
  assert.equal(at({}, { unresolvedThreads: 1, notes: [], checks: failed }).stage, 'CHANGES_REQUESTED');
  // A failed check changes the commit, so waiting for the review of this one is lost time.
  assert.equal(at({}, { notes: [], checks: failed }).stage, 'CI_VALIDATION');
  assert.match(at({}, { notes: [], checks: failed }).why, /check/);
  assert.equal(at({}, { notes: [], checks: [] }).stage, 'REVIEWING');
});

test('a merge that the gate leaves to the user says so', () => {
  assert.match(at({}, { files: ['.github/workflows/ci.yml'] }).why, /\.github\/workflows\/ci\.yml/);
  for (const pull of [{ files: ['AGENTS.md'] }, { labels: ['hold'] }, { sameRepository: false }]) assert.deepEqual([at({}, pull).stage, at({}, pull).waitsFor], ['READY_TO_MERGE', 'user']);
  const rounds = ['1', '2', '3', '4', '5'].map((digit) => ({ author: BOT, commit: digit.repeat(40), body: 'Findings' }));
  assert.equal(at({}, { notes: rounds, unresolvedThreads: 1 }).waitsFor, 'user');
  assert.equal(at({}, { notes: rounds }).waitsFor, 'user');
  assert.equal(at({}, { notes: rounds.slice(1) }).waitsFor, 'github');
});

test('what the gate asks of the work item is work for the orchestrator', () => {
  const found = (patch, pull) => { const { stage, waitsFor, next } = at(patch, pull); return [stage, waitsFor, next]; };
  assert.deepEqual(found({}, { linked: false }), ['PR_OPEN', 'orchestrator', 'aw pr 12']);
  assert.deepEqual(found({}, { documents: { ...TEXTS, design: 'x' } }), ['PR_OPEN', 'orchestrator', 'aw start 12']);
  // Before the user is asked to merge a file that sets the rules.
  assert.deepEqual(found({}, { documents: { ...TEXTS, requirements: null }, files: ['AGENTS.md'] }), ['PR_OPEN', 'orchestrator', 'aw start 12']);
  const texts = documents(12, { docs: 'yes' });
  const owed = { record: record({}, texts) };
  const [stage, waitsFor, next] = found(owed, { documents: texts });
  assert.deepEqual([stage, waitsFor], ['DOCUMENTING', 'orchestrator']);
  assert.match(next, /documentation.*aw debt 12/);
  for (const [patch, pull] of [[{}, { files: ['docs/x.md'] }], [{ debt: true }, {}]]) assert.equal(at({ ...owed, ...patch }, { documents: texts, ...pull }).waitsFor, 'github');
  // What only takes time comes first: nothing is lost by writing it while the checks run, but one message is enough.
  assert.equal(at(owed, { documents: texts, checks: [] }).stage, 'CI_VALIDATION');
});

test('a closed pull request asks the user', () => assert.deepEqual([at({}, { state: 'closed' }).stage, at({}, { state: 'closed' }).waitsFor], ['BLOCKED', 'user']));

test('a draft names the roles that still have to work', () => {
  assert.match(at({ missing: ['tester', 'security'] }, { draft: true }).why, /tester, security/);
  assert.match(at({}, { draft: true }).next, /aw pr 12 ready/);
});

test('the design decides which roles have to work', () => {
  const done = (...roles) => roles.map((role, i) => ({ role, startedAt: i, minutes: 1, failed: false }));
  const normal = { size: 'normal', risk: 'normal', docs: 'no' };
  assert.deepEqual(neededRoles(normal, []), ['coder', 'tester']);
  assert.deepEqual(neededRoles({ ...normal, risk: 'high', docs: 'yes' }, done('coder')), ['tester', 'security', 'reviewer', 'documentation']);
  assert.deepEqual(neededRoles({ size: 'small', risk: 'normal', docs: 'no' }, done('coder')), []);
  assert.deepEqual(neededRoles(normal, [{ role: 'coder', failed: true, minutes: 1 }, { role: 'tester', failed: false, minutes: null }]), ['coder', 'tester']);
});

test('only tries since the last success or since the user said go on count', () => {
  const runs = [['coder', true], ['coder', false], ['coder', true], ['tester', true], ['coder', true]].map(([role, failed], i) => ({ role, failed, startedAt: i * 10, minutes: 1 }));
  assert.equal(failures(runs, 'coder'), 2);
  assert.equal(failures([...runs].reverse(), 'coder'), 2);
  assert.equal(failures(runs, 'coder', 25), 1);
  assert.equal(failures(runs, 'designer'), 0);
  // A role that is still working has not failed.
  assert.equal(failures([...runs, { role: 'coder', startedAt: 60, minutes: null }], 'coder'), 2);
});
