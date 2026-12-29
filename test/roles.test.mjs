import assert from 'node:assert/strict';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaults } from '../scripts/config.mjs';
import { begin, saveRun } from '../scripts/runs.mjs';
import { contextOf, hooked, item, MAIN } from './support.mjs';

test('a role on another model is stopped, and the main session hears of it once', (t) => {
  const { hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('analyst'));
  assert.equal(hook('PreToolUse', { ...role('analyst'), tool_name: 'Read', tool_input: { file_path: '/x' } }), null);
  const answer = hook('PreToolUse', { ...role('analyst', { model: 'claude-opus-4-8' }), tool_name: 'Read', tool_input: { file_path: '/x' } });
  assert.equal(answer.continue, false);
  assert.match(answer.stopReason, /claude-opus-5-6.*claude-opus-4-8/);
  assert.equal(answer.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_response: { status: 'completed', agentId: 'id-analyst' } })), /analyst role should run with.*claude-opus-4-8|result of the analyst role.*claude-opus-4-8/);
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
});

test('a role that never used a tool is checked at its end', (t) => {
  const { hook, role } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('analyst'));
  assert.equal(hook('SubagentStop', role('analyst', { effort: { level: 'low' } })), null);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /effort max.*low/);
});

test('a role that ends with an API error no longer counts as working', (t) => {
  const { hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('coder'));
  assert.equal(hook('StopFailure', { ...role('coder'), error: 'model_not_found', last_assistant_message: 'It may not exist.' }), null);
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: '<task-notification>' })), /coder.*model_not_found.*It may not exist/);
  // The same event of the main session concerns no role.
  assert.equal(hook('StopFailure', { ...MAIN, error: 'rate_limit' }), null);
});

test('a role starts only on the approved text and the branch of the work item', (t) => {
  const { work, hook, start, prepare, github, session } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const texts = prepare({ branch: null });
  assert.equal(start('designer'), undefined);
  assert.match(start('coder').permissionDecisionReason, /aw start 12/);
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch: 'feature/x' } })] });
  assert.match(start('coder').permissionDecisionReason, /on branch feature\/x/);
  work.git('switch', '-q', '-c', 'feature/x');
  assert.equal(start('coder'), undefined);
  work.put('.agentic/work/12/design.md', `${texts.design}\nanother line`);
  assert.match(start('coder').permissionDecisionReason, /design\.md in this copy is not the approved text/);
  assert.equal(start('designer'), undefined);
  work.put('.agentic/work/12/design.md', texts.design.replaceAll('\n', '\r\n'));
  assert.equal(start('coder'), undefined);
  github.change({ refuse: [{ on: 'GET', status: 403 }] });
  assert.match(start('coder').permissionDecisionReason, /cannot be read.*HTTP 403/);
  // Whoever reads for the main session needs no work item.
  assert.equal(start('Explore'), undefined);
  session({ work: undefined });
  assert.match(start('analyst').permissionDecisionReason, /aw new/);
});

test('a role does not begin on another branch than the one it was checked on', (t) => {
  const { work, hook, role, start, uses, prepare, runs, session } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  assert.equal(start('coder'), undefined);
  // Another session of this working copy is faster.
  work.git('switch', '-q', '-c', 'feature/y');
  hook('SubagentStart', role('coder'));
  assert.match(hook('PreToolUse', { ...role('coder'), tool_name: 'Read', tool_input: { file_path: '/x' } }).stopReason, /another branch was checked out.*(has to be started again|Start )/);
  assert.ok(runs()[0].endedAt);
  // The same when Claude Code said nothing about the start.
  assert.match(hook('PreToolUse', { ...role('coder', { agent_id: 'b' }), tool_name: 'Read', tool_input: { file_path: '/x' } }).stopReason, /another branch was checked out/);
  work.git('switch', '-q', 'feature/x');
  hook('SubagentStart', role('coder', { agent_id: 'c' }));
  assert.equal(uses('coder', 'Read', { file_path: '/x' }, { agent_id: 'c' }), undefined);
  hook('SubagentStop', role('coder', { agent_id: 'c' }));

  // One that goes on after its end is checked again, so it goes by the branch of now. The session may have opened it in between.
  session({ branch: 'master' });
  assert.equal(uses('coder', 'Read', { file_path: '/x' }, { agent_id: 'c' }), undefined);
  // What was refused leaves nothing behind for a role that was started before.
  work.git('switch', '-q', 'feature/y');
  assert.match(start('coder').permissionDecisionReason, /but feature\/y is checked out in this copy/);
  assert.equal(session().branch, 'master');
});

test('the runs of the roles show in the work item', (t) => {
  const { work, hook, role, prepare, recorded, runs, github, aw } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  hook('SubagentStart', role('coder'));
  assert.deepEqual(recorded().state.runs.map(({ role: name, minutes }) => [name, minutes]), [['coder', null]]);
  const usage = (input, output) => ({ input_tokens: input, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output });
  const lines = [{ type: 'user' }, { type: 'assistant', message: { id: 'm1', usage: usage(1, 2) } }, { type: 'assistant', message: { id: 'm1', usage: usage(1, 5) } }, { type: 'assistant', message: { id: 'm2', usage: usage(3, 7) } }];
  work.put('../transcript.jsonl', `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  hook('SubagentStop', role('coder', { agent_transcript_path: join(work.root, '../transcript.jsonl') }));
  const [run] = recorded().state.runs;
  assert.deepEqual([run.model, run.effort, run.minutes, run.failed, run.tokens, run.env], ['claude-opus-5-6', defaults.agents.coder.effort, 1, false, { in: 24, cached: 200, out: 12 }, 'local']);
  // Its record can also be closed by hand, when its session died.
  hook('SubagentStart', role('tester'));
  assert.equal(recorded().state.runs.at(-1).minutes, null);
  assert.equal(aw('runs end id-tester').status, 0);
  assert.deepEqual([recorded().state.runs.at(-1).minutes, recorded().state.runs.at(-1).failed], [1, true]);
  // GitHub being away stops neither the role nor its record on this computer.
  github.change({ refuse: [{ on: 'PATCH', status: 502 }] });
  hook('SubagentStart', role('security'));
  assert.equal(runs().length, 3);
  assert.equal(recorded().state.runs.length, 2);
  github.change({ refuse: [] });
  hook('SubagentStop', role('security'));
  assert.equal(recorded().state.runs.find((r) => r.role === 'security').tokens, null);
});

test('a role that goes on after its end is checked like one that starts', (t) => {
  const { hook, role, uses, prepare, runs, recorded, github, session } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  const reads = () => hook('PreToolUse', { ...role('coder'), tool_name: 'Read', tool_input: { file_path: '/x' } });
  hook('SubagentStart', role('coder'));
  hook('SubagentStop', role('coder'));
  const { startedAt, endedAt } = runs()[0];
  hook('SubagentStart', role('coder'));
  assert.equal(runs()[0].endedAt, endedAt);
  assert.equal(reads(), null);
  assert.deepEqual([runs()[0].endedAt, runs()[0].earlier], [null, endedAt - startedAt]);
  // Another copy sees that the item is being worked on again. The calls after that write nothing any more.
  assert.deepEqual(recorded().state.runs.map(({ minutes, startedAt: at }) => [minutes, at]), [[null, runs()[0].startedAt]]);
  const { writes } = github.read();
  assert.equal(reads(), null);
  assert.equal(github.read().writes.length, writes.length);
  hook('SubagentStop', role('coder'));
  // Its context belongs to the item it was started for.
  session({ work: 13 });
  assert.match(reads().stopReason, /works on something else/);
  session({ work: 12 });
  assert.ok(runs()[0].endedAt);

  prepare({ approved: ['requirements'], branch: null });
  assert.match(reads().stopReason, /approval of the design/);
  assert.ok(runs()[0].endedAt);
  // One that went wrong starts afresh, so that its failure counts.
  hook('SubagentStart', role('security'));
  hook('StopFailure', { ...role('security'), error: 'overloaded' });
  assert.match(uses('security', 'Read', { file_path: '/x' }).permissionDecisionReason, /has to be started again/);
  assert.ok(github.read().issues.length);
});

test('a role that only runs on request does not go on after its end', (t) => {
  const { hook, role, start, uses, prepare, runs, session } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  hook('SubagentStart', role('coder'));
  hook('SubagentStop', role('coder'));
  const { endedAt } = runs()[0];
  session({ overrides: { agents: { coder: { mode: 'manual' } } } });
  // A message to it asks nobody. Its next start does.
  assert.match(uses('coder', 'Write', { file_path: 'src/a.js' }).permissionDecisionReason, /only when the user asks for it.*start the role again/);
  assert.equal(runs()[0].endedAt, endedAt);
  assert.equal(start('coder').permissionDecision, 'ask');
  hook('SubagentStart', role('coder', { agent_id: 'b' }));
  assert.equal(uses('coder', 'Write', { file_path: 'src/a.js' }, { agent_id: 'b' }), undefined);
});

test('a role that goes on after its end has the limits of the job as it is now', (t) => {
  const { hook, role, start, uses, prepare, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const writes = () => uses('coder', 'Write', { file_path: 'test/acceptance/new.test.js' })?.permissionDecision;
  prepare({ size: 'small' });
  assert.equal(start('coder'), undefined);
  hook('SubagentStart', role('coder'));
  assert.equal(writes(), undefined);
  // The job got bigger and was approved anew, so its acceptance tests are for the tester now.
  for (const [size, expected] of [['normal', 'deny'], ['small', undefined]]) {
    hook('SubagentStop', role('coder'));
    prepare({ size });
    assert.equal(writes(), expected, size);
    assert.equal(runs()[0].write.includes('!**/acceptance/**'), size === 'normal', size);
  }
});

test('a check that takes too long says no instead of being cut off', (t) => {
  const { hook, role, uses, prepare, github, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  hook('SubagentStart', role('coder'));
  hook('SubagentStop', role('coder'));
  github.change({ slow: 60_000 });
  const started = Date.now();
  assert.match(hook('PreToolUse', { ...role('coder'), tool_name: 'Write', tool_input: { file_path: 'src/a.js' } }, { seconds: 3 }).hookSpecificOutput.permissionDecisionReason, /did not finish in time/);
  assert.ok(Date.now() - started < 15_000); // The request alone would take twenty seconds.
  assert.ok(runs()[0].endedAt);
  github.change({ slow: 0 });
  assert.equal(uses('coder', 'Write', { file_path: 'src/a.js' }), undefined);
});

test('a role that goes on after its end stands behind whoever started to write meanwhile', (t) => {
  const { hook, role, uses, prepare, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  for (const who of ['coder', 'devops']) hook('SubagentStart', role(who));
  assert.equal(uses('coder', 'Read', { file_path: '/x' }), undefined);
  assert.match(uses('devops', 'Read', { file_path: '/x' }).permissionDecisionReason, /coder/);
  hook('SubagentStop', role('coder'));
  const second = { agent_id: 'second' }; // One that was refused is started anew.
  hook('SubagentStart', role('devops', second));
  assert.match(uses('coder', 'Read', { file_path: '/x' }).permissionDecisionReason, /devops/);
  assert.equal(uses('devops', 'Read', { file_path: '/x' }, second), undefined);
  hook('SubagentStop', role('devops', second));
  assert.equal(uses('coder', 'Read', { file_path: '/x' }), undefined);
  assert.equal(runs().find((run) => run.role === 'coder').problem, null);
});

test('a role gets its place behind whoever writes already, whatever the time says there', (t) => {
  const { work, hook, role, uses } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const other = begin({ id: 'other', role: 'devops', session: 's2', root: work.root, config: defaults });
  saveRun(join(work.root, '.git', 'agentic'), { ...other, startedAt: other.startedAt + 60_000 });
  hook('SubagentStart', role('coder'));
  assert.match(uses('coder', 'Read', { file_path: '/x' }).permissionDecisionReason, /devops/);
  // The start of this one was not reported.
  assert.match(uses('tester', 'Read', { file_path: '/x' }).permissionDecisionReason, /devops/);
});

test('in a small job the coder writes the acceptance tests as well', (t) => {
  for (const [size, expected] of [['small', undefined], ['normal', 'deny']]) {
    const { work, hook, role, start, uses, prepare, runs } = hooked(t);
    hook('SessionStart', { source: 'startup' });
    prepare({ size });
    assert.equal(start('coder'), undefined);
    hook('SubagentStart', role('coder'));
    assert.equal(uses('coder', 'Write', { file_path: join(work.root, 'test', 'acceptance', 'a.test.js') })?.permissionDecision, expected, size);
    work.put('test/acceptance/a.test.js', 'x');
    assert.equal(hook('SubagentStop', role('coder'))?.decision, size === 'small' ? undefined : 'block');
    assert.equal(runs()[0].small, size === 'small');
    assert.equal(uses('coder', 'Write', { file_path: join(work.root, 'AGENTS.md') }).permissionDecision, 'deny');
  }
});

test('files a role changed without permission send it back twice, then its result is marked', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'changed through the shell\n');
  for (let round = 1; round <= 2; round++) {
    const answer = hook('SubagentStop', role('security'));
    assert.equal(answer.decision, 'block');
    assert.match(answer.reason, /src\/a\.js \(changed\)/);
    // It may be the user who is editing, so the role must not undo what is not its own.
    assert.match(answer.reason, /If not, leave it/);
  }
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('PreToolUse', { ...MAIN, tool_name: 'Read', tool_input: { file_path: '/x' } })), /security.*src\/a\.js/);
  assert.equal(hook('PreToolUse', { ...MAIN, tool_name: 'Read', tool_input: { file_path: '/x' } }), null);
});

test('neither Git\'s ignore rules nor another working copy hide what a role changed', (t) => {
  const { work, hook, role, runs } = hooked(t);
  work.put('.git/info/exclude', '.claude/settings.local.json\n.env\nnode_modules/\n');
  const other = join(work.root, 'copies', 'other');
  // The same goes for a command of the main session, also while it runs in the background.
  const command = (event, more = {}) => hook(event, { ...MAIN, tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'node setup.js' }, ...more });
  hook('SessionStart', { source: 'startup' });
  command('PreToolUse');
  work.put('.env', 'KEY=1\n');
  assert.match(contextOf(command('PostToolUse', { tool_response: { backgroundTaskId: 'b1' } })), /: \.env \(new\)\./);
  work.put('.env', 'KEY=2\n');
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /: \.env \(changed\)\./);
  hook('Stop', { background_tasks: [] });
  work.git('worktree', 'add', '-q', '-b', 'other', other);
  /** What a role hears at its end after it did this. */
  const ends = (name, act, id = `id-${name}`) => { const who = role(name, { agent_id: id }); hook('SubagentStart', who); act(); return hook('SubagentStop', who)?.reason ?? ''; };
  const settings = (value) => work.put('.claude/settings.local.json', JSON.stringify(value));
  const allowed = { permissions: { allow: ['Bash(npm test:*)'] } };

  assert.match(ends('security', () => settings({ disableAllHooks: true })), /: \.claude\/settings\.local\.json \(new\)\./);
  settings(allowed);
  assert.equal(hook('SubagentStop', role('security')), null);
  // What programs leave behind and what the user allowed while the role worked is none of its business.
  assert.equal(ends('tester', () => { work.put('node_modules/p/i.js', 'x'); settings({ permissions: { allow: [...allowed.permissions.allow, 'Bash(ls:*)'] } }); }), '');

  assert.match(ends('analyst', () => work.put('copies/other/src/a.js', 'two\n')), /: copies\/other\/src\/a\.js \(changed\)\./);
  work.put('copies/other/src/a.js', 'one\n');
  assert.equal(hook('SubagentStop', role('analyst')), null);
  work.put('copies/other/.env', 'KEY=3\n');
  assert.match(ends('security', () => rmSync(other, { recursive: true }), 'gone'), /: copies\/other\/\.env \(deleted\)\./);
  work.git('worktree', 'prune');
  work.git('worktree', 'add', '-q', other, 'other');
  // There a role of another session may be at work.
  const coder = (event) => hook(event, { ...role('coder'), agent_id: 'theirs', cwd: other }, { session: 's2' });
  coder('SubagentStart');
  assert.equal(ends('designer', () => work.put('copies/other/src/a.js', 'three\n')), '');
  coder('SubagentStop');
  assert.match(ends('security', () => work.put('copies/other/src/a.js', 'four\n'), 'late'), /copies\/other\/src\/a\.js/);
  // One that cannot be read proves nothing.
  writeFileSync(join(work.root, '.git', 'worktrees', 'other', 'index'), 'broken');
  hook('SubagentStop', role('security', { agent_id: 'late' }));
  assert.match(runs().find((run) => run.id === 'late').problem, /could not be read/);
});

test('the report waits until the files are in order again', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'two\n');
  const report = () => hook('PreToolUse', { ...role('security'), tool_name: 'SubagentHandback', tool_input: { message: 'done' } });
  assert.equal(report().hookSpecificOutput.permissionDecision, 'deny');
  work.put('src/a.js', 'one\n');
  assert.equal(report(), null);
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.equal(runs()[0].problem, null);
});

test('changes that were there before, or belong to a role working meanwhile, are not held against a role', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  work.put('src/user.js', 'work of the user');
  hook('SubagentStart', role('coder'));
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'work of the coder');
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.equal(hook('SubagentStop', role('coder')), null);
  assert.deepEqual(runs().map((r) => r.problem), [null, null]);
});

test('files that a command of the main session changed are told to it, however the command wrote them', (t) => {
  const { work, hook, role } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  let count = 0;
  /** Runs a command as Claude Code does and gives what the main session hears of it. */
  const runs = (command, act, { event = 'PostToolUse', response = {}, who = {}, input = {} } = {}) => {
    const call = { ...MAIN, ...who, tool_name: 'Bash', tool_use_id: `t${count++}`, tool_input: { command, ...input } };
    const before = hook('PreToolUse', call);
    assert.equal(before?.hookSpecificOutput.permissionDecision, undefined, JSON.stringify(before));
    act();
    return contextOf(hook(event, { ...call, tool_response: response }));
  };
  const nothing = () => {};
  const next = () => contextOf(hook('UserPromptSubmit', { prompt: 'x' }));

  work.put('src/user.js', 'work of the user\n');
  assert.equal(runs('node look.js', nothing), '');
  assert.match(runs('node build.js', () => work.put('src/a.js', 'two\n')), /After the command `node build\.js`: .*src\/a\.js \(changed\)\. The user may have made the change/);
  // Each change is told once, and what was there before a command is not its work.
  assert.equal(runs('node look.js', nothing), '');
  assert.equal(next(), '');
  assert.match(runs('npm run format', () => work.put('src/b.js', 'x\n'), { event: 'PostToolUseFailure' }), /src\/b\.js \(new\)/);
  assert.equal(runs('node notes.js', () => work.put('.agentic/work/1-a/notes.md', 'x\n')), '');
  // The work of others can also get lost.
  assert.match(runs('git restore .', () => work.git('restore', 'src/a.js')), /src\/a\.js \(changed\)/);
  assert.match(runs('git clean -fd src', () => rmSync(join(work.root, 'src', 'user.js'))), /src\/user\.js \(deleted\)/);
  rmSync(join(work.root, 'src', 'b.js'));
  rmSync(join(work.root, '.agentic', 'work'), { recursive: true });

  // Another branch brings other files along, but nobody wrote them now. A commit made by the command itself is written now.
  work.git('checkout', '-q', '-b', 'feature');
  work.put('src/a.js', 'of the branch\n');
  work.git('commit', '-q', '-a', '-m', 'x');
  work.git('checkout', '-q', 'master');
  const later = Date.now() + 1100;
  while (Date.now() < later);
  assert.equal(runs('git checkout feature', () => work.git('checkout', '-q', 'feature')), '');
  assert.match(runs('node release.js', () => { work.put('src/a.js', 'three\n'); work.git('commit', '-q', '-a', '-m', 'y'); }), /src\/a\.js/);

  // A role may write meanwhile, and `aw` looks after itself.
  hook('SubagentStart', role('coder'));
  assert.equal(runs('sleep 1', () => work.put('src/d.js', 'x\n')), '');
  // Its own files are looked at when it ends.
  assert.equal(runs('node role.js', () => work.put('AGENTS.md', 'x\n'), { who: role('coder') }), '');
  rmSync(join(work.root, 'AGENTS.md'));
  hook('SubagentStop', role('coder'));
  for (const own of ['aw init', 'cd . && node /p/scripts/aw.mjs init 2>&1 | tail -5', 'OUT=$(aw init) 2>/dev/null']) assert.equal(runs(own, () => work.put('AGENTS.md', own)), '', own);
  for (const more of ['node aw.js', 'aw agents; node build.js', 'cd src && cat a.js > "$OUT"', "node -e 'open"]) assert.match(runs(more, () => work.put('AGENTS.md', more)), /AGENTS\.md/, more);

  // A helper that only reads is watched too, and the main session hears of it when the helper is done.
  const who = { agent_id: 'h1', agent_type: 'Explore' };
  assert.match(runs('node look.js', () => work.put('src/e.js', 'x\n'), { who }), /src\/e\.js/);
  const done = { ...MAIN, tool_name: 'Agent', tool_use_id: 'a1', tool_input: {}, tool_response: { status: 'completed', agentId: 'h1' } };
  assert.equal(hook('PostToolUse', done, { session: 's2' }), null);
  assert.match(contextOf(hook('PostToolUse', done)), /After the command `node look\.js`: .*src\/e\.js/);
  assert.equal(next(), '');
});

test('a command that goes on in the background is watched until it has ended', (t) => {
  const { work, hook } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const watched = () => readdirSync(join(work.root, '.git', 'agentic', 'commands')).length;
  const next = () => contextOf(hook('UserPromptSubmit', { prompt: 'x' }));
  const task = (id, type = 'shell') => ({ id, type, status: 'running' });
  /** The end of a turn, at which Claude Code names the tasks that still run. */
  const ends = (...tasks) => contextOf(hook('Stop', { background_tasks: tasks }));
  let count = 0;
  const writes = () => work.put('src/a.js', `${count++}\n`);
  const told = (text) => assert.match(text, /After the command .*src\/a\.js \(changed\)/);
  const starts = (tool_name, input, response, who = {}, act = () => {}) => {
    const call = { ...MAIN, ...who, tool_name, tool_use_id: `t${count++}`, tool_input: { command: 'node slow.js', ...input } };
    assert.equal(hook('PreToolUse', call), null);
    act();
    return contextOf(hook('PostToolUse', { ...call, tool_response: response }));
  };

  for (const [tool, input, response] of [['Bash', { run_in_background: true }, { backgroundTaskId: 'b1' }], ['Bash', {}, { backgroundTaskId: 'b1' }], ['Monitor', {}, { taskId: 'b1' }]]) {
    assert.equal(starts(tool, input, response), '');
    assert.equal(next(), '');
    // It writes after a message, after a turn and just before it ends. Each change is told once.
    writes();
    told(next());
    assert.equal(next(), '');
    assert.equal(ends(task('b1'), task('b2')), '');
    writes();
    told(next());
    assert.equal(ends(task('b1')), '');
    writes();
    assert.equal(hook('Stop', { background_tasks: [] }, { session: 's2' }), null);
    told(ends(task('b2')));
    assert.equal(ends(), '');
    // What changes later is not its work.
    writes();
    assert.equal(next(), '');
    assert.equal(watched(), 0);
  }

  // Not knowing whether it has ended means that it goes on.
  starts('Bash', { run_in_background: true }, { backgroundTaskId: 'b1' });
  assert.equal(hook('Stop', {}), null);
  writes();
  told(next());
  assert.equal(ends(), '');
  for (const input of [{ run_in_background: true }, ...['node slow.js &', '(node slow.js "a" & echo $!)', 'setsid node slow.js', 'Start-Process node slow.js'].map((command) => ({ command }))]) {
    told(starts('Bash', input, {}, {}, writes));
    ends();
    writes();
    told(next());
    rmSync(join(work.root, '.git', 'agentic', 'commands'), { recursive: true });
  }
  // One that was broken off has ended.
  hook('PreToolUse', { ...MAIN, tool_name: 'Bash', tool_use_id: 'x', tool_input: { command: 'node slow.js' } });
  writes();
  told(next());
  assert.equal(watched(), 0);
  for (const command of ['node a.js && node b.js 2>&1', 'node a.js "x & y" &> /dev/null', "node a.js '&' >&2", 'node a.js; & node b.js']) {
    starts('Bash', { command }, {});
    assert.equal(watched(), 0, command);
  }

  // The command of a helper goes on while the user talks to the main session.
  const call = { ...MAIN, agent_id: 'h1', agent_type: 'Explore', tool_name: 'Bash', tool_use_id: 'h', tool_input: { command: 'node look.js' } };
  hook('PreToolUse', call);
  assert.equal(next(), '');
  assert.equal(ends(task('h1', 'subagent')), '');
  writes();
  told(contextOf(hook('PostToolUse', { ...call, tool_response: {} })));
  told(ends());
  hook('PreToolUse', call);
  writes();
  told(ends());
  assert.equal(watched(), 0);
  // What it leaves running is watched further after its first change was told.
  told(starts('Bash', {}, { backgroundTaskId: 'b3' }, { agent_id: 'h1', agent_type: 'Explore' }, writes));
  told(ends(task('b3')));
  writes();
  told(ends());
});

test('a role does not end while a command it started goes on', (t) => {
  const { hook, role, uses, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  // Claude Code neither names nor ends a program that a command left behind.
  for (const command of ['node slow.js &', 'setsid node slow.js', "node slow.js 'open &"]) assert.equal(uses('coder', 'Bash', { command })?.permissionDecision, 'deny', command);
  assert.match(uses('coder', 'PowerShell', { command: 'Start-Process node slow.js' }).permissionDecisionReason, /run_in_background/);
  assert.equal(hook('PreToolUse', { ...MAIN, agent_id: 'h1', agent_type: 'Explore', tool_name: 'Bash', tool_use_id: 'h', tool_input: { command: 'node look.js &' } }), null);

  let count = 0;
  const task = (id) => ({ id, type: 'shell', status: 'running', command: `node ${id}.js` });
  const starts = (who, tool_name, tool_response, input = {}) => {
    const call = { ...role(who), tool_name, tool_use_id: `t${count++}`, tool_input: { command: 'node slow.js', ...input } };
    assert.equal(hook('PreToolUse', call), null);
    assert.equal(hook('PostToolUse', { ...call, tool_response }), null);
  };
  /** The end of a role, at which Claude Code names every task of the session. */
  const ends = (who, ...tasks) => hook('SubagentStop', { ...role(who), background_tasks: tasks });
  const latest = (who) => runs().find((run) => run.role === who);

  hook('SubagentStart', role('coder'));
  starts('coder', 'Bash', { backgroundTaskId: 'b1' }, { run_in_background: true });
  starts('coder', 'Bash', { backgroundTaskId: 'b2' }); // Claude Code moves a slow command there by itself.
  starts('coder', 'Monitor', { taskId: 'b3' });
  const { decision, reason } = ends('coder', task('m1'), task('b1'), task('b2'), task('b3'));
  assert.equal(decision, 'block');
  for (const id of ['b1', 'b2', 'b3']) assert.match(reason, new RegExp(`node ${id}\\.js.*${id}`));
  assert.doesNotMatch(reason, /m1/);
  // Only its own commands hold a role back.
  hook('SubagentStart', role('security'));
  assert.equal(ends('security', task('b1')), null);
  // Until then it holds the working copy, so nobody else may write here.
  assert.equal(latest('coder').endedAt, null);
  assert.equal(ends('coder', task('m1')), null);
  assert.equal(latest('coder').problem, null);
  assert.ok(latest('coder').endedAt);

  // One that never stops it has no usable result. What nobody can tell counts as running.
  for (const [who, response, list] of [['tester', { backgroundTaskId: 'b4' }, { background_tasks: [task('b4')] }], ['designer', { backgroundTaskId: 'b5' }, {}], ['analyst', {}, { background_tasks: [] }]]) {
    hook('SubagentStart', role(who));
    starts(who, 'Bash', response, { run_in_background: true });
    const end = () => hook('SubagentStop', { ...role(who), ...list });
    assert.equal(end().decision, 'block', who);
    assert.equal(end().decision, 'block', who);
    assert.equal(end(), null, who);
    assert.match(latest(who).problem, /background/, who);
    assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), new RegExp(`The result of the ${who} role cannot be used as it is`));
  }
});

test('the files of a role that never reached its own end are looked at as well', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'two\n');
  const answer = hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_use_id: 'a1', tool_input: {}, tool_response: { status: 'completed', agentId: 'id-security' } });
  assert.match(contextOf(answer), /security.*src\/a\.js/);
  assert.ok(runs()[0].endedAt);

  // What was wrong with its report before stays known.
  hook('SubagentStart', role('tester'));
  hook('PreToolUse', { ...role('tester'), model: 'claude-haiku-5-5', tool_name: 'SubagentHandback', tool_input: { message: 'done' } });
  hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_use_id: 'a2', tool_input: {}, tool_response: { status: 'completed', agentId: 'id-tester' } });
  const { endedAt, problem } = runs().find((run) => run.role === 'tester');
  assert.ok(endedAt);
  assert.match(problem, /claude-haiku-5-5/);
});
