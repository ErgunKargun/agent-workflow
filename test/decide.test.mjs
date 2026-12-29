import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, describe, reviewedCommit, reviewOf } from '../decide.mjs';
import { approve, EMPTY, versionOf } from '../scripts/record.mjs';
import { documents, DONE } from './support.mjs';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const BOT = 'chatgpt-codex-connector[bot]';
const options = { reviewer: BOT, checks: ['check'], maxRounds: 5, documentation: ['docs/**', '*.md'] };
const clean = (sha = HEAD.slice(0, 10)) => ({ author: BOT, commit: null, body: `Codex Review: Didn't find any major issues.\n\n**Reviewed commit:** \`${sha}\`` });
const pr = (patch = {}) => ({
  draft: false, sameRepository: true, labels: [], head: HEAD, files: ['src/a.ts'], unresolvedThreads: 0, changesRequested: false,
  checks: [{ name: 'check', status: 'completed', conclusion: 'success' }, { name: 'publish', status: 'completed', conclusion: 'skipped' }],
  notes: [clean()], ...patch,
});
const action = (patch) => decide(pr(patch), options).action;

test('merges a clean, green pull request', () => assert.equal(action(), 'merge'));
test('a verdict from anyone else does not count', () => {
  assert.equal(action({ notes: [{ ...clean(), author: 'stranger' }] }), 'wait');
  assert.equal(action({ notes: [{ ...clean(), author: 'chatgpt-codex-connector' }] }), 'wait');
});
test('a verdict about an older or unnamed commit does not count', () => {
  assert.equal(action({ notes: [clean('1234567')] }), 'wait');
  assert.equal(action({ notes: [{ author: BOT, commit: null, body: "Didn't find any major issues." }] }), 'wait');
});
test('reads the summary, the only trace of an automatic review without findings', () => {
  const summary = (patch, author = BOT) => {
    const review = { commit_sha: HEAD, has_any_findings: false, has_unresolved_findings: false, status: 'completed', ...patch };
    return { notes: [{ author, commit: null, body: `<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 ${JSON.stringify({ code_review: review, security_review: { status: null } })} -->\n\nCompleted` }] };
  };
  assert.equal(action(summary()), 'merge');
  assert.equal(action(summary({}, 'stranger')), 'wait');
  assert.equal(action(summary({ commit_sha: '1'.repeat(40) })), 'wait');
  assert.equal(action(summary({ commit_sha: null })), 'wait');
  assert.equal(action(summary({ status: 'running', has_any_findings: null })), 'wait');
  assert.equal(action(summary({ status: 'running' })), 'wait');
  assert.equal(action(summary({ has_any_findings: true })), 'wait');
  // Only a review of the latest commit by the reviewer is under way.
  const running = (patch, author) => reviewOf(summary({ status: 'running', has_any_findings: null, ...patch }, author).notes, HEAD, BOT).running;
  assert.deepEqual([running(), running({ commit_sha: '1'.repeat(40) }), running({ commit_sha: null }), running({}, 'stranger'), running({ status: 'completed', has_any_findings: true })], [true, false, false, false, false]);
  assert.equal(action({ notes: [{ author: BOT, commit: null, body: `Quoted: ${summary().notes[0].body}` }] }), 'wait');
  assert.equal(action({ notes: [{ author: BOT, commit: null, body: '<!-- codex-pull-request-review-summary -->\n<!-- codex-review-state:v1 {broken} -->' }] }), 'wait');
});
test('findings are not a clean verdict', () => assert.equal(action({ notes: [{ author: BOT, commit: HEAD, body: 'Here are some suggestions.' }] }), 'wait'));
test('waits for checks', () => {
  assert.equal(action({ checks: [] }), 'wait');
  assert.equal(action({ checks: [{ name: 'check', status: 'in_progress', conclusion: null }] }), 'wait');
  assert.equal(action({ checks: [{ name: 'check', status: 'completed', conclusion: 'skipped' }] }), 'wait');
  assert.equal(action({ checks: [...pr().checks, { name: 'scan', status: 'completed', conclusion: 'failure' }] }), 'wait');
  // One that nobody asked for counts too, as long as it runs.
  assert.match(decide(pr({ checks: [...pr().checks, { name: 'scan', status: 'in_progress', conclusion: null }] }), options).reason, /"scan" is not green/);
});
test('every check of the list has to pass', () => {
  const three = { ...options, checks: ['check', 'security', 'acceptance'] };
  const green = three.checks.map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  assert.equal(decide(pr({ checks: green }), three).action, 'merge');
  for (const name of three.checks) {
    assert.match(decide(pr({ checks: green.filter((check) => check.name !== name) }), three).reason, new RegExp(`"${name}" has not run`));
    assert.equal(decide(pr({ checks: green.map((check) => (check.name === name ? { ...check, conclusion: 'skipped' } : check)) }), three).action, 'wait', name);
  }
});
test('people can stop it', () => {
  assert.equal(action({ labels: ['hold'] }), 'wait');
  assert.equal(action({ unresolvedThreads: 1 }), 'wait');
  assert.equal(action({ changesRequested: true }), 'wait');
  assert.equal(action({ draft: true }), 'wait');
  assert.equal(action({ sameRepository: false }), 'wait');
});
test('asks a person about changes to its own rules', () => {
  const rules = ['.github/workflows/ci.yml', 'AGENTS.md', 'web/AGENTS.md', 'CLAUDE.md', 'LICENSE', '.claude/settings.json', 'web/.claude/skills/x/SKILL.md', '.Claude/settings.json', '.agentic/config.json', '.gitleaks.toml', '.gitleaksignore', 'web/osv-scanner.toml'];
  for (const file of rules) assert.equal(action({ files: ['src/a.ts', file] }), 'ask', file);
  for (const file of ['.agentic/work/12/design.md', 'src/claude/a.ts', 'docs/config.json']) assert.equal(action({ files: [file] }), 'merge', file);
});

test('asks a person when GitHub does not list every file', () => {
  const described = (count) => describe({
    pull: { head: { sha: HEAD, ref: 'feature/x', repo: { full_name: 'o/r' } }, draft: false, labels: [] }, repository: 'O/r', checks: pr().checks, statuses: [], comments: [{ user: { login: BOT }, body: clean().body }], reviews: [],
    files: Array.from({ length: count }, (_, i) => ({ filename: `src/${i}.ts` })), unresolvedThreads: 0,
  });
  assert.equal(decide(described(2_999), options).action, 'merge');
  assert.match(decide(described(3_000), options).reason, /does not list every file/);
  assert.equal(decide(described(3_000), options).action, 'ask');
});

/** Item 12 with both documents approved, on the branch feature/x, after every role has worked. */
const item = ({ plan, approved = ['requirements', 'design'], state, ...patch } = {}) => {
  const texts = documents(12, plan);
  const runs = ['coder', 'tester', 'documentation'].map((role) => DONE(role, { version: versionOf(texts) }));
  return { number: 12, known: true, open: true, record: approve({ state: { ...EMPTY, branch: 'feature/x', runs, ...state }, request: 'Request', ...texts }, approved, 'then'), documents: texts, debt: false, ...patch };
};
const withItem = (patch, more) => decide(pr({ branch: 'feature/x', item: item(patch), ...more }), options);

test('a pull request without a work item goes to a person', () => {
  assert.deepEqual(decide(pr({ branch: 'feature/x', item: null }), options), { action: 'ask', reason: 'it belongs to no work item' });
  assert.deepEqual(decide(pr({ branch: 'feature/x', item: { number: 5, known: false } }), options), { action: 'ask', reason: '#5 is not a work item' });
  // Only when nothing else is open; a person should not be asked about work in progress.
  assert.equal(decide(pr({ item: null, unresolvedThreads: 1 }), options).action, 'wait');
});
test('merges only what the user approved', () => {
  assert.equal(withItem().action, 'merge');
  const waits = (patch, reason, more) => { const answer = withItem(patch, more); assert.equal(answer.action, 'wait', String(reason)); assert.match(answer.reason, reason); };
  waits({ record: null }, /record of #12 cannot be read/);
  waits({ open: false }, /#12 is closed/);
  waits({ approved: ['requirements'] }, /not approved/);
  waits({ approved: [] }, /not approved/);
  waits({ state: { blocked: 'x' } }, /#12 is blocked/);
  waits({}, /in the branch feature\/x/, { branch: 'feature/other' });
  waits({ state: { branch: null } }, /has no branch/);
  waits({ documents: { ...documents(12), design: `${documents(12).design}\nx` } }, /design\.md on the branch/);
  waits({ documents: { ...documents(12), requirements: null } }, /requirements\.md on the branch/);
  // A file that sets the rules goes to a person, but not before the item itself is in order.
  waits({ approved: [] }, /not approved/, { files: ['LICENSE'] });
  assert.equal(withItem({}, { files: ['LICENSE'] }).action, 'ask');
});
test('documentation the design asks for has to be there or be owed', () => {
  const plan = { docs: 'yes' };
  assert.match(withItem({ plan }).reason, /documentation is asked for/);
  assert.equal(withItem({ plan }).action, 'wait');
  assert.equal(withItem({ plan }, { files: ['src/a.ts', 'docs/x.mdx'] }).action, 'merge');
  assert.equal(withItem({ plan, debt: true }).action, 'merge');
  // What nobody can read is no "no".
  assert.equal(withItem({ plan: { docs: 'maybe' } }).action, 'wait');
  // The first pull request of the item had it.
  assert.equal(withItem({ plan, state: { fixes: { number: 15, label: 'defect', since: 1 } } }).action, 'merge');
  // One that pays the debt has to bring it, whatever is owed.
  const pays = { state: { fixes: { number: 16, label: 'docs-debt', since: 1 } }, debt: true };
  assert.equal(withItem(pays).action, 'wait');
  assert.equal(withItem(pays, { files: ['docs/x.mdx'] }).action, 'merge');
});
test('waits for every role that has not worked with the approved documents', () => {
  const version = versionOf(documents(12));
  const waits = (roles, patch) => { const { action: found, reason } = withItem(patch, { files: ['src/a.ts', 'docs/x.mdx'] }); assert.deepEqual([found, /documents of #12: (.*)$/.exec(reason)?.[1]], ['wait', roles]); };
  waits('coder, tester', { state: { runs: [] } });
  waits('tester', { state: { runs: [DONE('coder', { version }), DONE('tester', { version, failed: true })] } });
  // Both have done what the documents said before.
  waits('coder, tester', { state: { runs: [DONE('coder', { version: 'old' }), DONE('tester')] } });
  // One is at work, for example on what the review found.
  waits('coder', { state: { runs: [DONE('coder', { version }), DONE('tester', { version }), DONE('coder', { version, startedAt: 2, minutes: null })] } });
  waits('security, reviewer', { plan: { risk: 'high' } });
  const plan = { docs: 'yes' };
  const runs = ['coder', 'tester'].map((role) => DONE(role, { version: versionOf(documents(12, plan)) }));
  waits('documentation', { plan, state: { runs } });
  // It is owed, or the first pull request of the item had it.
  assert.equal(withItem({ plan, state: { runs }, debt: true }).action, 'merge');
  const fixes = { number: 15, label: 'defect', since: 1 };
  assert.equal(withItem({ plan, state: { runs, fixes } }).action, 'merge');
  // What was done before a merge does not count for a correction after it.
  waits('coder, tester', { state: { fixes: { ...fixes, since: 2 } } });
});
test('asks a person after too many rounds', () => {
  const notes = ['1111111', '2222222', '3333333', '4444444', '5555555'].map((commit) => ({ author: BOT, commit, body: 'Findings' }));
  assert.equal(action({ notes }), 'ask');
  assert.equal(action({ notes: notes.slice(1) }), 'wait');
  assert.equal(action({ notes: [...notes, clean()] }), 'merge');
});
test('reads the commit in the usual spellings', () => {
  assert.equal(reviewedCommit('**Reviewed commit:** `ABCDEF1234`'), 'abcdef1234');
  assert.equal(reviewedCommit('Reviewed commit: [`abcdef1`](https://example.com)'), 'abcdef1');
  assert.equal(reviewedCommit('nothing'), null);
});
