import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EMPTY } from '../scripts/record.mjs';
import { failures, neededRoles, stageOf } from '../scripts/stage.mjs';
import { GATE } from '../scripts/work.mjs';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const BOT = 'chatgpt-codex-connector[bot]';
const options = { reviewer: BOT, checks: ['check'], maxRounds: 5 };
const verdict = (sha = HEAD) => ({ author: BOT, commit: sha, body: `Didn't find any major issues.\n**Reviewed commit:** ${sha}` });
const PULL = {
  number: 7, url: 'u', state: 'open', draft: false, sameRepository: true, labels: [], files: ['src/a.js'], head: HEAD, unresolvedThreads: 0, changesRequested: false,
  notes: [verdict()], checks: [{ name: 'check', status: 'completed', conclusion: 'success' }],
};
const record = (patch = {}) => ({ state: { ...EMPTY, ...patch }, request: 'x', requirements: 'r', design: 'd' });
const FACTS = { number: 12, open: true, done: false, record: record(), approved: { requirements: true, design: true }, failed: null, branch: true, pull: PULL, missing: [] };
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

test('a closed pull request asks the user', () => assert.deepEqual([at({}, { state: 'closed' }).stage, at({}, { state: 'closed' }).waitsFor], ['BLOCKED', 'user']));

test('a draft names the roles that still have to work', () => {
  assert.match(at({ missing: ['tester', 'security'] }, { draft: true }).why, /tester, security/);
  assert.match(at({}, { draft: true }).next, /aw pr 12 ready/);
});

test('a role that has to work again comes before a review of what there is', () => {
  const again = (pull) => { const { stage, waitsFor, why, next } = at({ missing: ['coder', 'tester'] }, pull); return [stage, waitsFor, /coder, tester/.test(why), next]; };
  // Nothing says that the gate will merge, and nobody waits for a review that the work of the role makes void.
  for (const pull of [{}, { notes: [] }, { checks: [] }]) assert.deepEqual(again(pull), ['PR_OPEN', 'orchestrator', true, 'coder rolünü başlat.']);
  // What was found is part of that work.
  assert.equal(again({ unresolvedThreads: 1 })[0], 'CHANGES_REQUESTED');
});

test('the design decides which roles have to work', () => {
  const done = (...roles) => roles.map((role, i) => ({ role, startedAt: i, minutes: 1, failed: false }));
  const normal = { size: 'normal', risk: 'normal', docs: 'no' };
  assert.deepEqual(neededRoles(normal, []), ['coder', 'tester']);
  assert.deepEqual(neededRoles({ ...normal, risk: 'high', docs: 'yes' }, done('coder')), ['tester', 'security', 'reviewer', 'documentation']);
  assert.deepEqual(neededRoles({ size: 'small', risk: 'normal', docs: 'no' }, done('coder')), []);
  assert.deepEqual(neededRoles(normal, [{ role: 'coder', failed: true, minutes: 1 }, { role: 'tester', failed: false, minutes: null }]), ['coder', 'tester']);
});

test('a role is through only with the documents that are approved now', () => {
  const plan = { size: 'normal', risk: 'normal', docs: 'no', version: 'b' };
  const run = (role, version, startedAt, more = {}) => ({ role, version, startedAt, minutes: 1, failed: false, ...more });
  assert.deepEqual(neededRoles(plan, [run('coder', 'a', 1), run('tester', 'a', 2)]), ['coder', 'tester']);
  assert.deepEqual(neededRoles(plan, [run('coder', 'a', 1), run('tester', 'a', 2), run('coder', 'b', 3)]), ['tester']);
  // Going back to an earlier text does not bring its result back when the role has changed something since.
  assert.deepEqual(neededRoles({ ...plan, version: 'a' }, [run('coder', 'a', 1), run('tester', 'a', 2), run('coder', 'b', 3)]), ['coder']);
  assert.deepEqual(neededRoles(plan, [run('coder', undefined, 1), run('tester', null, 2)]), ['coder', 'tester']);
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

test('says whether a review of the latest commit is under way', () => {
  const state = (review) => ({ author: BOT, commit: null, body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${JSON.stringify({ code_review: { commit_sha: HEAD, has_any_findings: null, ...review } })} -->` });
  const told = (...notes) => { const { stage, why, noReview = false } = at({}, { notes }); return [stage, /inceliyor/.test(why), noReview]; };
  assert.deepEqual(told(state({ status: 'running' })), ['REVIEWING', true, false]);
  // Neither of these brings a new review by itself: none at all, one of an older commit, one that is over.
  for (const notes of [[], [state({ status: 'running', commit_sha: '1'.repeat(40) })], [state({ status: 'completed', has_any_findings: true })]]) assert.deepEqual(told(...notes), ['REVIEWING', false, true]);
  // The gate merges on a clean result, also while somebody has asked for another look.
  assert.equal(told(verdict(), state({ status: 'running' }))[0], 'READY_TO_MERGE');
});

test('the work items follow the same rules as the gate', () => {
  const action = readFileSync(new URL('../action.yml', import.meta.url), 'utf8');
  const standard = (name) => new RegExp(`\\n  ${name}:\\n.*\\n    default: '?([^'\\n]+)`).exec(action)[1];
  assert.deepEqual([GATE.reviewer, String(GATE.maxRounds)], [standard('reviewer'), standard('max-rounds')]);
  assert.equal(GATE.maxRounds, 10);
});
