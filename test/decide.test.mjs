import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, reviewedCommit, reviewOf } from '../decide.mjs';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const BOT = 'chatgpt-codex-connector[bot]';
const options = { reviewer: BOT, requiredCheck: 'check', maxRounds: 5 };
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
});
test('people can stop it', () => {
  assert.equal(action({ labels: ['hold'] }), 'wait');
  assert.equal(action({ unresolvedThreads: 1 }), 'wait');
  assert.equal(action({ changesRequested: true }), 'wait');
  assert.equal(action({ draft: true }), 'wait');
  assert.equal(action({ sameRepository: false }), 'wait');
});
test('asks a person about changes to its own rules', () => {
  for (const file of ['.github/workflows/ci.yml', 'AGENTS.md', 'web/AGENTS.md', 'CLAUDE.md', 'LICENSE']) assert.equal(action({ files: ['src/a.ts', file] }), 'ask', file);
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
