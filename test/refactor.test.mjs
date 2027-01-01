import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaults } from '../scripts/config.mjs';
import { afterWaiting } from '../scripts/extras.mjs';
import { linkOf } from '../scripts/record.mjs';
import { begin, saveRun } from '../scripts/runs.mjs';
import { acting, contextOf, DESCRIPTION, land, MAIN, onItem } from './support.mjs';

/** Most of what is tested here is the same for both programs. The hooks see only what Claude runs. */
const settings = (refactor) => ({ version: 1, agents: { refactor: { provider: 'anthropic', model: 'claude-opus-5-6', ...refactor } } });
const ON = settings({ enabled: true });
const WEEKLY = settings({ enabled: true, mode: 'scheduled', schedule: 'weekly' });
const ROLE = acting('refactor');

/** A project whose refactor role is on. The session starts on item 12. */
function project(t, rules = ON, plans) {
  const it = onItem(t, { settings: rules, plans });
  it.hook('SessionStart', { source: 'startup' });
  const start = (type, session) => it.hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x' } }, { session })?.hookSpecificOutput;
  /** The role starts on the branch that is checked out, commits these files there and ends. */
  const refactor = (id, files = {}, session = 's1') => {
    it.hook('SubagentStart', { ...ROLE, agent_id: id }, { session });
    for (const [path, text] of Object.entries(files)) it.work.put(path, text);
    if (Object.keys(files).length) it.work.commit('refactor: simpler', ...Object.keys(files));
    return it.hook('SubagentStop', { ...ROLE, agent_id: id, last_assistant_message: 'x' }, { session });
  };
  /** An open pull request of the role, made by this session. */
  const opened = () => {
    it.ok('refactor start');
    refactor('r1', { 'src/a.js': 'simple\n' });
    it.ok('refactor pr Simpler a', { input: DESCRIPTION });
    return it.branch();
  };
  const pulls = () => it.github.read().pulls;
  /** The review finds nothing in the newest commit, and the checks pass. */
  const clean = (branch) => it.github.change({
    comments: [{ user: { login: 'chatgpt-codex-connector[bot]' }, body: `Didn't find any major issues. Reviewed commit: ${it.origin.git('rev-parse', branch)}` }],
    checks: ['check', 'security', 'acceptance'].map((name) => ({ name, status: 'completed', conclusion: 'success' })),
  });
  return { ...it, start, refactor, opened, pulls, clean };
}

test('nothing starts while the role is off', (t) => {
  const { ok, fails, start, branch, session, github } = project(t, { version: 1 });
  assert.match(ok('refactor'), /refactor role is off.*aw config set agents\.refactor\.enabled true\nThere is no open refactoring pull request\.\n$/);
  for (const args of ['refactor start', 'refactor start --scheduled']) fails(args, /refactor role is off, so nothing starts/);
  assert.match(start('refactor').permissionDecisionReason, /refactor role is off/);
  assert.deepEqual([branch(), session().refactor, session().work, github.read().writes], ['master', undefined, 12, []]);

  // "Switch the refactor agent on" counts in this session at once, but it is no schedule.
  ok('config set agents.refactor.enabled true');
  assert.match(ok('refactor'), /refactor role: only on request\nThere is no open refactoring pull request\.\nNext step: aw refactor start\n/);
  fails('refactor start --scheduled', /no schedule for refactoring, so a scheduled run does nothing/);
  ok('refactor start');
  assert.match(branch(), /^refactor\//);
});

test('a refactoring gets a branch of its own', (t) => {
  const { ok, fails, origin, work, branch, session, hook } = project(t, WEEKLY);
  origin.put('src/b.js', 'new\n');
  origin.commit('news');
  work.put('src/half.js', 'x');
  fails('refactor start', /changes that are not committed: src\/half\.js/);
  rmSync(join(work.root, 'src/half.js'));
  // The default branch has got a file that Git ignores here.
  appendFileSync(join(work.root, '.git/info/exclude'), '.env\n');
  work.put('.env', 'KEY=only here');
  origin.put('.env', 'x');
  origin.commit('env');
  fails('refactor start', /Could not switch to[^]*\.env/);
  assert.equal(readFileSync(join(work.root, '.env'), 'utf8'), 'KEY=only here');
  origin.git('reset', '-q', '--hard', 'HEAD~1');
  // Somebody else's role is at work in this copy.
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'a1', role: 'coder', session: 's2', root: work.root, config: defaults }));
  fails('refactor start', /coder still seems to be at work in this copy.*aw runs end a1/);
  assert.deepEqual([branch(), session().refactor, session().work], ['master', undefined, 12]);
  ok('runs end a1');
  assert.match(ok('refactor'), /refactor role: scheduled \(weekly\)/);

  assert.match(ok('refactor start --scheduled'), /^Branch refactor\/\d{4}-\d\d-\d\d is ready\.\nNext step: start the refactor role\. Afterwards: aw refactor pr <title>\n$/);
  assert.match(branch(), /^refactor\/\d{4}-\d\d-\d\d$/);
  assert.ok(existsSync(join(work.root, 'src/b.js')));
  assert.deepEqual([session().refactor, session().work], [branch(), undefined]);
  ok('refactor start', { CLAUDE_CODE_REMOTE: 'true' });
  assert.match(branch(), /^claude\/refactor-\d{4}-\d\d-\d\d$/);
  ok('refactor start claude/only-this-one --scheduled');
  assert.deepEqual([branch(), session().refactor], ['claude/only-this-one', 'claude/only-this-one']);
  assert.match(contextOf(hook('SessionStart', { source: 'compact' })), /This session works on: a refactoring, branch claude\/only-this-one\n/);

  // It never goes on where somebody works on something else.
  work.git('switch', '-q', '-c', 'feature/x');
  work.put('src/a.js', 'feature\n');
  work.commit('feature', 'src/a.js');
  fails('refactor start feature/x', /Branch feature\/x has commits of other work.*aw refactor start <branch>/);
  fails('refactor start master', /"master" cannot be a work branch/);
  fails('refactor start a b', /Usage|aw refactor start/);
  fails('refactor start --other', /aw refactor start/);
  fails('refactor later', /aw refactor start/);
  fails('refactor start', /only done in an open session/, { CLAUDE_CODE_SESSION_ID: 'unknown' });
});

test('the role works only on that branch', (t) => {
  const { ok, start, hook, work, session, branch, runs } = project(t);
  const uses = (tool_name, tool_input, more = {}) => hook('PreToolUse', { ...ROLE, agent_id: 'r1', tool_name, tool_input, ...more });
  const refused = (...call) => uses(...call)?.hookSpecificOutput?.permissionDecisionReason;
  assert.match(start('refactor').permissionDecisionReason, /refactor role works only on a branch of its own\. First: aw refactor start/);
  ok('refactor start');
  const own = branch();
  assert.equal(start('refactor').permissionDecision, 'ask');
  for (const role of ['analyst', 'coder', 'tester', 'documentation']) assert.match(start(role).permissionDecisionReason, role === 'documentation' ? /aw run documentation/ : /only the refactor role works.*aw resume <no>/, role);
  work.git('switch', '-q', 'master');
  assert.match(start('refactor').permissionDecisionReason, new RegExp(`refactoring is on branch ${own}, but master is checked out in this copy: aw refactor start ${own}$`));
  ok(`refactor start ${own}`);

  hook('SubagentStart', { ...ROLE, agent_id: 'r1' });
  assert.equal(refused('Write', { file_path: join(work.root, 'src/a.js'), content: 'x' }), undefined);
  assert.match(refused('Write', { file_path: join(work.root, '.github/workflows/ci.yml'), content: 'x' }), /refactor role cannot change \.github\/workflows\/ci\.yml/);
  assert.equal(refused('Bash', { command: 'git commit -m x' }), undefined);
  assert.match(refused('Bash', { command: `git push -u origin ${own}` }), /workflow pushes the branch/);
  for (const verb of ['start', 'pr x', 'wait']) assert.match(refused('Bash', { command: `aw refactor ${verb}` }), /Only the orchestrator/, verb);
  hook('SubagentStop', { ...ROLE, agent_id: 'r1', last_assistant_message: 'x' });
  assert.deepEqual([runs()[0].refactor, runs()[0].work, runs()[0].problem], [own, null, null]);

  // It runs on request, so one that ended does not go on by a message. The user is asked about its next start.
  assert.match(uses('Read', { file_path: 'x' }).stopReason, /only when the user asks for it/);
  assert.equal(start('refactor').permissionDecision, 'ask');
  ok('refactor start refactor/other');
  assert.match(uses('Read', { file_path: 'x' }).stopReason, /works on something else/);
  ok('resume 12');
  assert.deepEqual([session().refactor, session().work], [undefined, 12]);
  assert.match(start('refactor').permissionDecisionReason, /only on a branch of its own/);
});

test('by default GitHub Copilot does it, started with aw run', (t) => {
  const { ok, start, work, runs } = project(t, { version: 1, agents: { refactor: { enabled: true } } }, { copilot: { record: '../record.json' } });
  ok('refactor start');
  assert.match(start('refactor').permissionDecisionReason, /aw run refactor/);
  ok('run refactor', { input: 'Look at src/a.js.' });
  const { args } = JSON.parse(readFileSync(join(work.root, '../record.json'), 'utf8'));
  const { model, effort } = defaults.agents.refactor;
  assert.deepEqual([model, ...['--model', '--reasoning-effort'].map((name) => args[args.indexOf(name) + 1])], ['gemini-4-neon', model, effort]);
  assert.equal(runs()[0].problem, null);
});

test('when Codex does it, the workflow commits what it wrote', (t) => {
  const events = [{ type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'Simpler.\n\nCommit: refactor: one way to read a' } }, { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 3 } }];
  const { ok, fails, start, work, session, runs, pulls } = project(t, settings({ enabled: true, provider: 'openai', model: 'gpt-6.3-astra' }), { codex: { write: 'src/a.js', events, record: '../record.json' } });
  const input = { input: 'Look at src/a.js.' };
  fails('run refactor', /works only on a branch of its own\. First: aw refactor start/, input);
  ok('refactor start');
  assert.match(start('refactor').permissionDecisionReason, /aw run refactor/);
  assert.match(ok('run refactor', input), /Committed: src\/a\.js/);
  const { args } = JSON.parse(readFileSync(join(work.root, '../record.json'), 'utf8'));
  assert.deepEqual(['--model', '--effort', '--sandbox'].map((name) => args[args.indexOf(name) + 1]), ['gpt-6.3-astra', defaults.agents.refactor.effort, 'workspace-write']);
  assert.equal(work.git('log', '-1', '--format=%s'), 'refactor: one way to read a');
  assert.deepEqual([runs()[0].refactor, runs()[0].work, runs()[0].problem], [session().refactor, null, null]);
  ok('refactor pr Simpler a', { input: DESCRIPTION });
  assert.deepEqual([pulls().length, pulls()[0].draft], [1, false]);
});

test('its pull request names no work item, so the merge is up to the user', (t) => {
  const { ok, fails, hook, work, refactor, branch, pulls, clean, github } = project(t);
  const send = (expected, input = DESCRIPTION) => fails('refactor pr Simpler a', expected, { input });
  send(/No refactoring branch is checked out in this copy\. First: aw refactor start/);
  ok('refactor start');
  const own = branch();
  send(/role has not worked on this branch yet/);
  work.git('switch', '-q', 'master');
  send(/No refactoring branch is checked out in this copy/);
  work.git('switch', '-q', own);
  hook('SubagentStart', { ...ROLE, agent_id: 'r1' });
  send(/role is still at work/);
  refactor('r1');
  send(/no commit to send/);
  refactor('r2', { 'src/a.js': 'simple\n' });
  work.put('src/x.js', 'x');
  send(/changes that are not committed: src\/x\.js/);
  rmSync(join(work.root, 'src/x.js'));
  send(/lacks these headings: Tests/, DESCRIPTION.replace('## Tests', 'Tests'));
  send(/description of the pull request is empty/, ' ');
  fails('refactor pr', /A title is needed/, { input: DESCRIPTION });
  assert.deepEqual(github.read().writes, []);

  assert.match(ok('refactor pr Refactor: Simpler a', { input: DESCRIPTION }), /Refactoring pull request #13 is open for review: https:\/\/github\.com\/o\/r\/pull\/13\n.*aw refactor wait/);
  const [pull] = pulls();
  assert.deepEqual([pull.draft, pull.title, pull.head, pull.base], [false, 'refactor: Simpler a', branch(), 'master']);
  assert.equal(pull.body, `Refactor: behaviour stays the same. No work item stands behind it, the user merges it.\n\n${DESCRIPTION}\n`);
  assert.equal(linkOf(pull.body), null);

  assert.match(ok('refactor'), /Refactoring pull request #13 refactor: Simpler a: https.*\nThere is no clean review of the last commit \(\w{7}\)\.\nWaiting for: GitHub\nNext step: Wait: aw refactor wait\n/);
  clean(branch());
  assert.match(ok('refactor wait'), /merge is up to the user\.\nWaiting for: the user\n/);
  assert.match(afterWaiting({ waitsFor: 'github', noReview: true }), /For 15 minutes[^]*`@codex review`/);
  assert.match(afterWaiting({ waitsFor: 'github' }), /^(?!.*@codex).*Wait once more/);
  assert.equal(afterWaiting({ waitsFor: 'user' }), null);
  assert.match(ok('status'), /\| #12 [^]*\n\nRefactoring pull request #13 is open: https:\/\/github\.com\/o\/r\/pull\/13\nThe review is clean/);
});

test('an open refactoring holds up the next one', (t) => {
  const it = project(t, WEEKLY);
  const { ok, fails, opened, refactor, github, pulls, clean, origin, work, session } = it;
  const mine = opened();
  const S2 = { CLAUDE_CODE_SESSION_ID: 's2' };
  session({}, 's2');
  work.git('switch', '-q', 'master');
  fails('refactor start --scheduled', /last refactoring pull request is still open, and no new one begins before it is finished: https:\/\/github\.com\/o\/r\/pull\/13\nThere is no clean review of the last commit/, S2);
  clean(mine);
  fails('refactor start --scheduled', /merge is up to the user/, S2);
  // The user can ask for a change to it, but not for another one beside it.
  assert.match(ok('refactor start refactor/next', S2), new RegExp(`no new one was begun\\. Now on its branch: ${mine}\nPR #13: .*\n.*merge is up to the user\\.\n.*Afterwards: aw refactor pr\n`));
  assert.equal(session(null, 's2').refactor, mine);

  // A finding is work for the role, also when a schedule started the session.
  work.git('switch', '-q', 'master');
  github.change({ threads: [false] });
  assert.match(ok('refactor start --scheduled', S2), /1 review comments are open/);
  fails('refactor pr', /description of the pull request|no commit/, { ...S2, input: '## Summary' });
  refactor('r2', { 'src/a.js': 'simpler\n' }, 's2');
  // New commits are not sent to a pull request that is still open for the review.
  github.change({ refuse: [{ on: 'pulls/13/draft', status: 502, times: 1 }] });
  fails('refactor pr', /PR #13 could not be turned into a draft: .*502/, S2);
  assert.equal(origin.git('show', `${mine}:src/a.js`), 'simple');
  const { length } = github.read().writes;
  ok('refactor pr', S2);
  assert.deepEqual(github.read().writes.slice(length).map(({ method, path }) => `${method} ${path}`), ['POST pulls/13/draft', 'PATCH pulls/13', 'POST pulls/13/ready']);
  assert.deepEqual([pulls().length, pulls()[0].title, pulls()[0].draft, pulls()[0].body.includes(DESCRIPTION)], [1, 'refactor: Simpler a', false, true]);
  assert.equal(origin.git('show', `${mine}:src/a.js`), 'simpler');

  // What was broken off on its way to the review is only opened again.
  github.change({ pulls: pulls().map((pull) => ({ ...pull, draft: true })), threads: [] });
  assert.match(ok('refactor'), /was broken off[^]*Waiting for: orchestrator/);
  ok('refactor start --scheduled', { CLAUDE_CODE_SESSION_ID: 's2' });
  ok('refactor pr', S2);
  assert.equal(pulls()[0].draft, false);

  land(it, 13);
  fails('refactor pr', /Pull request #13 was merged.*aw refactor start/, S2);
  fails(`refactor start ${mine}`, new RegExp(`Branch ${mine} has commits of other work`), S2);
  ok('refactor start refactor/next', S2);
  assert.equal(it.branch(), 'refactor/next');
});

test('a branch name that is used again gets a pull request of its own', (t) => {
  const { ok, fails, opened, refactor, branch, pulls, origin, work, ...it } = project(t);
  const mine = opened();
  land({ origin, ...it }, 13);
  // GitHub has deleted the merged branch, and this copy is a fresh one. A second refactoring of the same day has the same name.
  origin.git('update-ref', '-d', `refs/heads/${mine}`);
  work.git('switch', '-q', 'master');
  work.git('branch', '-qD', mine);
  ok(`refactor start ${mine}`);
  assert.equal(branch(), mine);
  refactor('r2', { 'src/a.js': 'simpler\n' });
  // It is broken off before its pull request and goes on.
  work.git('switch', '-q', 'master');
  ok('refactor start');
  assert.equal(branch(), mine);
  ok('refactor pr Another a', { input: DESCRIPTION });
  assert.deepEqual(pulls().map(({ number, state }) => [number, state]), [[13, 'closed'], [14, 'open']]);
  // One that was closed without a merge is no reason to send its commits again.
  it.github.change({ pulls: pulls().map((pull) => ({ ...pull, state: 'closed', sha: pull.sha ?? origin.git('rev-parse', mine) })) });
  fails('refactor pr', /Pull request #14 was closed without a merge/, { input: DESCRIPTION });
});

test('a branch whose commits were merged one by one is used again like a new one', (t) => {
  const { ok, opened, refactor, pulls, origin, work, github } = project(t);
  const mine = opened();
  // The user has merged it on GitHub without squashing, and the branch is still there.
  const sha = origin.git('rev-parse', mine);
  origin.git('merge', '--quiet', '--no-ff', '-m', 'merged', mine);
  github.change({ pulls: pulls().map((pull) => ({ ...pull, state: 'closed', sha, merged_at: 'now', merge_commit_sha: origin.git('rev-parse', 'HEAD') })) });
  work.git('switch', '-q', 'master');
  ok('refactor start');
  refactor('r2', { 'src/a.js': 'simpler\n' });
  ok('refactor pr Another a', { input: DESCRIPTION });
  assert.deepEqual(pulls().map(({ number, state }) => [number, state]), [[13, 'closed'], [14, 'open']]);
});

test('an open pull request stays the one of its branch when GitHub and this copy have gone different ways', (t) => {
  const { fails, opened, refactor, pulls, origin, work } = project(t);
  const mine = opened();
  // Somebody has added a commit on GitHub.
  origin.git('switch', '-q', mine);
  origin.put('src/b.js', 'b\n');
  origin.commit('b');
  origin.git('switch', '-q', 'master');
  refactor('r2', { 'src/a.js': 'simpler\n' });
  const before = work.git('rev-parse', 'HEAD');
  fails('refactor pr', new RegExp(`${mine} could not be pushed`), { input: DESCRIPTION });
  assert.deepEqual([work.git('rev-parse', 'HEAD'), pulls().length], [before, 1]);
});

test('only a pull request of the owner from this repository counts as one of the role', (t) => {
  const { ok, opened, github, pulls } = project(t);
  opened();
  const [pull] = pulls();
  for (const change of [{ user: { login: 'stranger' } }, { from: 'stranger/r' }, { from: null }, { body: 'x' }, { body: null }, { body: `x\n${pull.body}`.replace('Refactor: ', 'Work item: #12 Refactor: ') }]) {
    github.change({ pulls: [{ ...pull, ...change }] });
    assert.match(ok('refactor'), /There is no open refactoring pull request/, JSON.stringify(change).slice(0, 60));
  }
  github.change({ pulls: [{ ...pull, user: { login: 'O' } }] });
  assert.match(ok('refactor'), /#13/);
});

test('a refactoring that was broken off goes on where it was', (t) => {
  const it = project(t);
  const { ok, refactor, branch, work, session, pulls, fails, github } = it;
  // One that has changed nothing left nothing to go on with.
  ok('refactor start refactor/2019-01-01');
  refactor('r0');
  assert.match(ok('refactor start'), /^Branch refactor\/\d{4}-\d\d-\d\d is ready\./);
  assert.notEqual(branch(), 'refactor/2019-01-01');
  // It was begun on another day, so its branch does not have the name of today.
  const own = 'refactor/2020-01-01';
  ok(`refactor start ${own}`);
  refactor('r1', { 'src/a.js': 'simple\n' });
  // A name says which one is meant.
  assert.match(ok('refactor start refactor/next'), /^Branch refactor\/next is ready\./);
  assert.match(ok(`refactor start ${own}`), /^A refactoring that was broken off goes on: /);
  // Another session of this computer finds the commits of the first one.
  session({}, 's2');
  work.git('switch', '-q', 'master');
  github.change({ refuse: [{ on: 'POST repos/o/r/pulls', status: 500 }] });
  assert.match(ok('refactor start', { CLAUDE_CODE_SESSION_ID: 's2' }), new RegExp(`^A refactoring that was broken off goes on: ${own}\n.*aw refactor pr <title>\n$`));
  assert.equal(branch(), own);
  fails('refactor pr Simpler a', /HTTP 500/, { CLAUDE_CODE_SESSION_ID: 's2', input: DESCRIPTION });
  github.change({ refuse: [] });
  ok('refactor pr Simpler a', { CLAUDE_CODE_SESSION_ID: 's2', input: DESCRIPTION });
  assert.equal(pulls().length, 1);
  // Once it is merged there is nothing left of it, and the next one begins.
  land(it, 13);
  assert.match(ok('refactor start', { CLAUDE_CODE_SESSION_ID: 's2' }), /^Branch refactor\/\d{4}-\d\d-\d\d is ready\./);
  assert.notEqual(branch(), own);
});

test('a role that keeps failing waits for the user, also without an item', (t) => {
  const { ok, fails, start, hook, work } = project(t);
  const fail = (id) => {
    hook('SubagentStart', { ...ROLE, agent_id: id });
    hook('StopFailure', { ...ROLE, agent_id: id, error: 'x' });
  };
  fails('retry refactor', /number of a work item is needed: aw retry <no> refactor/);
  ok('refactor start');
  fail('r1');
  assert.equal(start('refactor').permissionDecision, 'ask');
  fail('r2');
  assert.match(start('refactor').permissionDecisionReason, /refactor has failed 2 times in a row on this item.*aw retry refactor$/);
  ok('retry refactor');
  assert.equal(start('refactor').permissionDecision, 'ask');
  fail('r3');
  fail('r4');
  assert.match(start('refactor').permissionDecisionReason, /2 times in a row/);
  // Another branch starts anew.
  ok('refactor start refactor/other');
  assert.equal(start('refactor').permissionDecision, 'ask');
  assert.equal(work.git('status', '--porcelain'), '');
});
