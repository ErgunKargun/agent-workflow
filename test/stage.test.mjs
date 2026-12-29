import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { neededRoles } from '../decide.mjs';
import { approve, EMPTY } from '../scripts/record.mjs';
import { failures, refactorStep, stageOf } from '../scripts/stage.mjs';
import { GATE } from '../scripts/work.mjs';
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
const AFTER = { tests: { state: 'passed', url: 'run' }, defects: [], debts: [], others: [], manual: [], release: null };
const release = (state, out = false) => ({ after: { ...AFTER, release: { state, tag: 'v1.3.0', url: 'run', out } } });
/** What the portfolio says about a release that is out. */
const shown = (portfolio) => ({ ...release('done', true), portfolio });
const inReview = (pull) => shown({ state: 'review', record: { number: 20 }, pull: { ...PULL, url: 'p', ...pull } });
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
    [{ open: false, done: true }, {}, 'COMPLETED', null],
    [{ open: false }, {}, 'COMPLETED', null],
    [{ record: record({ blocked: 'No login for Codex' }) }, {}, 'BLOCKED', 'user'],
    [{ failed: 'coder' }, {}, 'FAILED', 'user'],
    [{ after: { ...AFTER, tests: { state: 'unknown' } } }, { state: 'merged' }, 'MERGED', 'orchestrator'],
    [{ after: { ...AFTER, tests: { state: 'none' } } }, { state: 'merged' }, 'MERGED', 'github'],
    [{ after: { ...AFTER, tests: { state: 'running', url: 'run' } } }, { state: 'merged' }, 'POST_MERGE_TESTING', 'github'],
    [{ after: { ...AFTER, tests: { state: 'failed', url: 'run' } } }, { state: 'merged' }, 'POST_MERGE_TESTING', 'orchestrator'],
    [{ after: { ...AFTER, defects: [{ number: 15 }] } }, { state: 'merged' }, 'POST_MERGE_TESTING', 'orchestrator'],
    [{ after: { ...AFTER, debts: [{ number: 16 }] } }, { state: 'merged' }, 'DOCUMENTING', 'orchestrator'],
    [{ after: { ...AFTER, manual: ['AC-12-3'] } }, { state: 'merged' }, 'RELEASE_READY', 'user'],
    [release('none'), { state: 'merged' }, 'RELEASE_READY', 'user'],
    [release('running'), { state: 'merged' }, 'RELEASE_READY', 'github'],
    [release('failed'), { state: 'merged' }, 'RELEASE_READY', 'orchestrator'],
    [release('running', true), { state: 'merged' }, 'DEPLOYING', 'github'],
    [release('waiting', true), { state: 'merged' }, 'DEPLOYING', 'user'],
    [release('failed', true), { state: 'merged' }, 'DEPLOYING', 'orchestrator'],
    [release('lost', true), { state: 'merged' }, 'DEPLOYING', 'user'],
    [release('done', true), { state: 'merged' }, 'COMPLETED', 'orchestrator'],
    [{ after: AFTER }, { state: 'merged' }, 'COMPLETED', 'orchestrator'],
    [shown({ state: 'none' }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'orchestrator'],
    [shown({ state: 'open', record: { number: 20 } }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'orchestrator'],
    [shown({ state: 'unknown', record: { number: 20 }, problem: 'x' }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'orchestrator'],
    [shown({ state: 'closed', pull: { url: 'p' } }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'user'],
    [inReview({ notes: [] }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'github'],
    [inReview({ unresolvedThreads: 1 }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'orchestrator'],
    [inReview({ checks: [{ name: 'build', status: 'completed', conclusion: 'failure' }] }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'orchestrator'],
    [inReview({ checks: [{ name: 'build', status: 'queued', conclusion: null }] }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'github'],
    // The checks this project asks for mean nothing in the repository of the site.
    [inReview({ checks: [] }), { state: 'merged' }, 'PORTFOLIO_UPDATING', 'user'],
    [shown({ state: 'done' }), { state: 'merged' }, 'COMPLETED', 'orchestrator'],
    // What went wrong on the way there does not count any more.
    [{ after: AFTER, failed: 'coder', approved: {} }, { state: 'merged' }, 'COMPLETED', 'orchestrator'],
  ]) {
    const found = at(patch, pull);
    assert.deepEqual([found.stage, found.waitsFor], [stage, waitsFor], JSON.stringify([patch, pull]));
    assert.ok(found.why);
    assert.equal(found.next === null, waitsFor === null);
  }
});

test('an unreadable record is blocked, never ready', () => {
  const found = at({ record: null, approved: {} });
  assert.deepEqual([found.stage, found.waitsFor], ['BLOCKED', 'user']);
  assert.match(at({ record: record({ blocked: 'No login for Codex.' }) }).why, /^No login for Codex\.$/);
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
  for (const pull of [{ files: ['AGENTS.md'] }, { isCut: true }, { labels: ['hold'] }, { sameRepository: false }]) assert.deepEqual([at({}, pull).stage, at({}, pull).waitsFor], ['READY_TO_MERGE', 'user']);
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

test('the steps after the merge name what they are about', () => {
  const after = (patch) => at({ after: { ...AFTER, ...patch } }, { state: 'merged' });
  assert.match(after({ tests: { state: 'unknown' } }).next, /aw init/);
  // As long as the tests run, nobody works on what an older run has found.
  assert.equal(after({ tests: { state: 'running', url: 'run' }, defects: [{ number: 15 }] }).waitsFor, 'github');
  const defect = after({ tests: { state: 'failed', url: 'run' }, defects: [{ number: 15 }, { number: 17 }], debts: [{ number: 16 }] });
  assert.match(defect.why, /#15, #17/);
  assert.match(defect.next, /aw fix 12 15[^]*aw test$/);
  const elsewhere = after({ tests: { state: 'failed', url: 'run' }, others: [{ number: 20 }] });
  assert.match(elsewhere.why, /run[^]*#20/);
  assert.match(elsewhere.next, /aw test$/);
  assert.match(after({ debts: [{ number: 16 }], manual: ['AC-12-3'] }).next, /aw fix 12 16/);
  // The user looks at what is merged before it comes out, not after.
  const manual = after({ manual: ['AC-12-3', 'AC-12-4'], release: release('none').after.release });
  assert.match(`${manual.why} ${manual.next}`, /AC-12-3, AC-12-4[^]*aw card 12 manual/);
  assert.match(after({}).next, /aw done 12/);
  const released = (...args) => { const { why, next } = at(release(...args), { state: 'merged' }); return `${why} ${next}`; };
  assert.match(released('none'), /is in no release yet[^]*aw release/);
  assert.match(released('running'), /v1\.3\.0 is being prepared: run[^]*aw wait 12/);
  assert.match(released('failed'), /v1\.3\.0 did not come out: run[^]*aw release/);
  assert.match(released('waiting', true), /waits for the user's approval on GitHub.*: run[^]*Review deployments/);
  assert.match(released('failed', true), /did not finish: run[^]*roll back/);
  assert.match(released('done', true), /v1\.3\.0 is out[^]*aw done 12/);
});

test('the portfolio keeps an item open, and the user can leave the release out of it', () => {
  const text = (patch) => { const { why, next } = at(patch, { state: 'merged' }); return `${why} ${next}`; };
  assert.match(text(shown({ state: 'none' })), /v1\.3\.0 is out[^]*aw portfolio\. [^]*aw portfolio skip <reason>/);
  assert.match(text(shown({ state: 'open', record: { number: 20, failure: null } })), /#20\. Go on: aw portfolio/);
  assert.match(text(shown({ state: 'open', record: { number: 20, failure: 'npm run build failed.' } })), /#20\. Last try: npm run build failed\. Go on/);
  assert.match(text(shown({ state: 'unknown', problem: 'HTTP 404' })), /could not be read: HTTP 404 [^]*aw portfolio skip/);
  assert.match(text(shown({ state: 'closed', pull: { url: 'p' } })), /closed without a merge: p [^]*aw portfolio skip/);
  assert.match(text(inReview({ unresolvedThreads: 1 })), /pull request p: 1 review comments are open[^]*aw portfolio send/);
  assert.match(text(inReview({ notes: [] })), /pull request p: [^]*aw wait 12/);
  assert.match(text(inReview({ checks: [{ name: 'build', status: 'completed', conclusion: 'success' }, { name: 'build', status: 'completed', conclusion: 'success' }] })), /merge is up to the user: p\. Checks that passed there: build The merge publishes the site/);
  for (const checks of [[], [{ name: 'build', status: 'completed', conclusion: 'skipped' }]]) assert.match(text(inReview({ checks })), /no check has passed there\. Whether the site builds is unknown: p/);
  // Before the release is out it is not asked about.
  assert.equal(at({ ...release('running'), portfolio: { state: 'none' } }, { state: 'merged' }).stage, 'RELEASE_READY');
});

test('a correction names the issue it is about', () => {
  const fixes = (label) => ({ record: record({ fixes: { number: 15, label, since: 1, pull: 7 } }), pull: null });
  const found = at({ ...fixes('defect'), missing: ['coder', 'tester'] });
  assert.deepEqual([found.stage, found.waitsFor], ['IMPLEMENTING', 'orchestrator']);
  assert.match(`${found.why} ${found.next}`, /#15[^]*Start the coder role[^]*#15[^]*aw pr 12/);
  assert.match(at({ ...fixes('docs-debt'), missing: ['documentation'] }).next, /Start the documentation role/);
});

test('a closed pull request asks the user', () => assert.deepEqual([at({}, { state: 'closed' }).stage, at({}, { state: 'closed' }).waitsFor], ['BLOCKED', 'user']));

test('a draft names the roles that still have to work', () => {
  assert.match(at({ missing: ['tester', 'security'] }, { draft: true }).why, /tester, security/);
  assert.match(at({}, { draft: true }).next, /aw pr 12 ready/);
});

test('a role that has to work again comes before a review of what there is', () => {
  const again = (pull) => { const { stage, waitsFor, why, next } = at({ missing: ['coder', 'tester'] }, pull); return [stage, waitsFor, /coder, tester/.test(why), next]; };
  // Nothing says that the gate will merge, and nobody waits for a review that the work of the role makes void.
  for (const pull of [{}, { notes: [] }, { checks: [] }]) assert.deepEqual(again(pull), ['PR_OPEN', 'orchestrator', true, 'Start the coder role.']);
  // What was found is part of that work.
  assert.equal(again({ unresolvedThreads: 1 })[0], 'CHANGES_REQUESTED');
});

test('the design decides which roles have to work', () => {
  const done = (...roles) => roles.map((role, i) => ({ role, startedAt: i, minutes: 1, failed: false }));
  const normal = { size: 'normal', risk: 'normal', docs: 'no' };
  assert.deepEqual(neededRoles(normal, []), ['coder', 'tester']);
  assert.deepEqual(neededRoles({ ...normal, risk: 'high', docs: 'yes' }, done('coder')), ['tester', 'security', 'reviewer', 'documentation']);
  assert.deepEqual(neededRoles({ size: 'small', risk: 'normal', docs: 'no' }, done('coder')), []);
  // What nobody can read asks for every role.
  assert.deepEqual(neededRoles({}, []), ['coder', 'tester', 'security', 'reviewer', 'documentation']);
  assert.deepEqual(neededRoles(normal, [{ role: 'coder', failed: true, minutes: 1 }, { role: 'tester', failed: false, minutes: null }]), ['coder', 'tester']);
});

test('a correction needs the roles for what it corrects', () => {
  const plan = { size: 'normal', risk: 'high', docs: 'yes' };
  const needed = (label, patch, runs = []) => neededRoles({ ...plan, ...patch }, runs, { number: 15, label });
  assert.deepEqual(needed('defect'), ['coder', 'tester', 'security', 'reviewer']);
  assert.deepEqual(needed('defect', { size: 'small', risk: 'normal' }), ['coder']);
  assert.deepEqual(needed('docs-debt'), ['documentation']);
  assert.deepEqual(needed('docs-debt', { docs: 'no' }), ['documentation']);
  assert.deepEqual(needed('docs-debt', {}, [{ role: 'documentation', startedAt: 1, minutes: 1, failed: false }]), []);
});

test('a role is through only with the documents that are approved now', () => {
  const plan = { size: 'normal', risk: 'normal', docs: 'no', version: 'b' };
  const run = (role, version, startedAt, more = {}) => ({ role, version, startedAt, minutes: 1, failed: false, ...more });
  assert.deepEqual(neededRoles(plan, [run('coder', 'a', 1), run('tester', 'a', 2)]), ['coder', 'tester']);
  assert.deepEqual(neededRoles(plan, [run('coder', 'a', 1), run('tester', 'a', 2), run('coder', 'b', 3)]), ['tester']);
  assert.deepEqual(neededRoles(plan, [run('coder', 'b', 3), run('coder', 'a', 1), run('tester', 'a', 2)]), ['tester']);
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
  const told = (...notes) => { const { stage, why, noReview = false } = at({}, { notes }); return [stage, /is reviewing/.test(why), noReview]; };
  assert.deepEqual(told(state({ status: 'running' })), ['REVIEWING', true, false]);
  // Neither of these brings a new review by itself: none at all, one of an older commit, one that is over.
  for (const notes of [[], [state({ status: 'running', commit_sha: '1'.repeat(40) })], [state({ status: 'completed', has_any_findings: true })]]) assert.deepEqual(told(...notes), ['REVIEWING', false, true]);
  // The pull requests of the portfolio and of a refactoring say so as well.
  for (const [notes, noReview] of [[[], true], [[state({ status: 'running' })], undefined]]) {
    assert.equal(refactorStep({ ...PULL, notes }, options).noReview, noReview);
    const portfolio = at(inReview({ notes }), { state: 'merged' });
    assert.deepEqual([portfolio.stage, portfolio.noReview], ['PORTFOLIO_UPDATING', noReview]);
  }
  // The gate merges on a clean result, also while somebody has asked for another look.
  assert.equal(told(verdict(), state({ status: 'running' }))[0], 'READY_TO_MERGE');
});

test('the work items follow the same rules as the gate', () => {
  const action = readFileSync(new URL('../action.yml', import.meta.url), 'utf8');
  const standard = (name) => new RegExp(`\\n  ${name}:\\n.*\\n    default: '?([^'\\n]+)`).exec(action)[1];
  assert.deepEqual([GATE.reviewer, String(GATE.maxRounds)], [standard('reviewer'), standard('max-rounds')]);
  assert.equal(GATE.maxRounds, 10);
});
