import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defaults, readSession, saveSession } from '../scripts/project.mjs';
import { begin, readRuns, saveRun } from '../scripts/runs.mjs';
import { clone, CONFIG } from './support.mjs';

const HOOK = fileURLToPath(new URL('../scripts/hook.mjs', import.meta.url));
const MAIN = { model: 'claude-opus-5-6', effort: { level: 'max' } };

/** A project whose hooks run as Claude Code runs them. */
function project(t, settings) {
  const { folder, origin, work } = clone(t, settings);
  const hook = (event, input = {}, { env = {}, session = 's1' } = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ session_id: session, cwd: work.root, hook_event_name: event, ...input }), encoding: 'utf8',
      env: { ...process.env, CLAUDE_PROJECT_DIR: work.root, CLAUDE_CODE_REMOTE: '', ...env },
    });
    assert.equal(status, 0, stderr);
    return stdout ? JSON.parse(stdout) : null;
  };
  const role = (name, more = {}) => ({ agent_id: `id-${name}`, agent_type: name, model: 'claude-opus-5-6', effort: { level: ['coder', 'devops', 'refactor'].includes(name) ? 'high' : 'max' }, ...more });
  const start = (type, more = {}) => hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x', ...more } })?.hookSpecificOutput;
  const uses = (who, tool_name, tool_input, more = {}) => hook('PreToolUse', { ...(who ? role(who) : MAIN), tool_name, tool_input, ...more })?.hookSpecificOutput;
  const runs = () => readRuns(join(work.root, '.git', 'agentic'));
  return { folder, origin, work, hook, role, start, uses, runs, agentFile: (name) => join(work.root, '.claude', 'agents', `${name}.md`) };
}
const contextOf = (answer) => answer?.hookSpecificOutput?.additionalContext ?? '';

test('a project without settings is left alone', (t) => {
  const { work, hook, start } = project(t, null);
  assert.equal(hook('SessionStart', { source: 'startup' }), null);
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
  assert.equal(start('general-purpose'), undefined);
  assert.equal(hook('PreToolUse', { ...MAIN, tool_name: 'Bash', tool_input: { command: 'git push origin master' } }), null);
  assert.equal(existsSync(join(work.root, '.git', 'agentic')), false);
  assert.equal(existsSync(join(work.root, '.claude')), false);
});

test('the start of a session introduces the workflow and writes the role files', (t) => {
  const { work, hook, agentFile } = project(t, { version: 1, agents: { coder: { effort: 'xhigh' } } });
  const text = contextOf(hook('SessionStart', { source: 'startup' }));
  assert.match(text, /You are the orchestrator/);
  assert.match(text, /node "[^"\\]+\/scripts\/aw\.mjs"/);
  assert.match(text, /origin\/master \([0-9a-f]{7}\)\. Ortam: bilgisayar/);
  assert.match(text, /\| coder \| Claude \| claude-opus-5-6 \| xhigh \|/);
  assert.ok(text.length < 10_000);
  assert.match(readFileSync(agentFile('coder'), 'utf8'), /\neffort: xhigh\n/);
  assert.equal(work.git('status', '--porcelain'), '');
  assert.match(contextOf(hook('SessionStart', { source: 'compact' }, { env: { CLAUDE_CODE_REMOTE: 'true' } })), /Ortam: bulut/);
});

test('only the settings on the default branch count', (t) => {
  const { origin, work, hook, start } = project(t);
  hook('SessionStart', { source: 'startup' });
  work.put(CONFIG, '{"version":1,"agents":{"refactor":{"enabled":true}}}');
  hook('UserPromptSubmit', { prompt: 'x' });
  assert.match(start('refactor').permissionDecisionReason, /kapalı/);
  work.git('checkout', '-q', '--', CONFIG);
  // A merged change arrives with the next session.
  origin.put(CONFIG, '{"version":1,"agents":{"refactor":{"enabled":true}}}');
  origin.commit('switched on');
  hook('SessionStart', { source: 'startup' }, { session: 's2' });
  assert.equal(start('refactor').permissionDecision, 'ask');
});

test('settings that were not merged yet are announced and change nothing', (t) => {
  const { work, hook, start } = project(t, null);
  work.put(CONFIG, '{"version":1}');
  assert.match(contextOf(hook('SessionStart', { source: 'startup' })), /PR birleşince/);
  assert.equal(start('general-purpose'), undefined);
});

test('a project without "origin" uses the file on disk', (t) => {
  const { work, hook } = project(t);
  work.git('remote', 'remove', 'origin');
  assert.match(contextOf(hook('SessionStart', { source: 'startup' })), /Ayar: çalışma kopyası/);
});

test('a wrong setting stops every role and is shown to the user', (t) => {
  for (const settings of [{ version: 1, agents: { coder: { effort: 'maximum' } } }, '{ "version": 1, ']) {
    const { hook, start, agentFile } = project(t, settings);
    const expected = typeof settings === 'string' ? /JSON nesnesi/ : /agents\.coder\.effort: "maximum" olamaz/;
    const answer = hook('SessionStart', { source: 'startup' });
    assert.match(contextOf(answer), expected);
    assert.match(answer.systemMessage, expected);
    assert.match(start('analyst').permissionDecisionReason, expected);
    assert.equal(existsSync(agentFile('analyst')), false);
  }
});

test('a default branch that cannot be read stops every role', (t) => {
  const { work, hook, start } = project(t);
  work.git('update-ref', '-d', 'refs/remotes/origin/master');
  work.git('remote', 'set-url', 'origin', join(work.root, 'gone'));
  assert.match(hook('SessionStart', { source: 'startup' }).systemMessage, /okunamadı/);
  assert.match(start('analyst').permissionDecisionReason, /okunamadı/);
});

test('a project that was known stays one when its settings can no longer be read', (t) => {
  const { folder, work, hook, start, uses } = project(t);
  const push = () => uses('coder', 'Bash', { command: 'git push origin master' })?.permissionDecision;
  hook('SessionStart', { source: 'startup' });
  // Without the file here and without the branch it comes from nobody can tell what counts.
  rmSync(join(work.root, CONFIG));
  work.git('update-ref', '-d', 'refs/remotes/origin/master');
  for (const change of [() => {}, () => work.git('remote', 'remove', 'origin'), () => work.put(CONFIG, '{ "version": 1, "agents": { "refactor": { "enabled": true } } }')]) {
    change();
    for (const session of ['s1', 's2']) hook('UserPromptSubmit', { prompt: 'x' }, { session });
    assert.match(start('analyst').permissionDecisionReason, /okunamadı/);
    assert.equal(push(), 'deny');
  }
  work.git('remote', 'add', 'origin', join(folder, 'origin'));
  work.git('fetch', '-q', 'origin');
  hook('UserPromptSubmit', { prompt: 'x' });
  assert.equal(start('analyst'), undefined);
  assert.match(start('refactor').permissionDecisionReason, /kapalı/);
});

test('a project that nobody has seen with settings is left alone, whatever can be read of it', (t) => {
  const { work, hook, start } = project(t, null);
  work.git('update-ref', '-d', 'refs/remotes/origin/master');
  work.git('remote', 'set-url', 'origin', join(work.root, 'gone'));
  assert.equal(hook('SessionStart', { source: 'startup' }), null);
  assert.equal(start('general-purpose'), undefined);
});

test('starts a role only as the settings say', (t) => {
  const { hook, start, agentFile } = project(t);
  hook('SessionStart', { source: 'startup' });
  assert.equal(start('analyst'), undefined);
  assert.equal(start('Explore'), undefined);
  assert.match(start('analyst', { model: 'sonnet' }).permissionDecisionReason, /"model"/);
  assert.match(start('general-purpose').permissionDecisionReason, /kayıtlı bir rol değil/);
  assert.match(start('coder').permissionDecisionReason, /onay/i);
  assert.match(hook('PreToolUse', { model: 'claude-sonnet-5-6', effort: { level: 'max' }, tool_name: 'Agent', tool_input: { subagent_type: 'analyst' } }).hookSpecificOutput.permissionDecisionReason, /\/model claude-opus-5-6/);
  // Claude Code would run what stands in the file, so a file that does not match the settings is put right first.
  writeFileSync(agentFile('analyst'), readFileSync(agentFile('analyst'), 'utf8').replace('effort: max', 'effort: low'));
  assert.match(start('analyst').permissionDecisionReason, /yeniden yazıldı/);
  assert.match(readFileSync(agentFile('analyst'), 'utf8'), /effort: max/);
  assert.equal(start('analyst'), undefined);
});

test('a role on another model is stopped, and the main session hears of it once', (t) => {
  const { hook, role, runs } = project(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('analyst'));
  assert.equal(hook('PreToolUse', { ...role('analyst'), tool_name: 'Read', tool_input: { file_path: '/x' } }), null);
  const answer = hook('PreToolUse', { ...role('analyst', { model: 'claude-opus-4-8' }), tool_name: 'Read', tool_input: { file_path: '/x' } });
  assert.equal(answer.continue, false);
  assert.match(answer.stopReason, /claude-opus-5-6.*claude-opus-4-8/);
  assert.equal(answer.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_response: { status: 'completed', agentId: 'id-analyst' } })), /analyst rolünün sonucu.*claude-opus-4-8/);
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
});

test('a role that never used a tool is checked at its end', (t) => {
  const { hook, role } = project(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('analyst'));
  assert.equal(hook('SubagentStop', role('analyst', { effort: { level: 'low' } })), null);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /max eforuyla.*low/);
});

test('a role that ends with an API error no longer counts as working', (t) => {
  const { hook, role, runs } = project(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('coder'));
  assert.equal(hook('StopFailure', { ...role('coder'), error: 'model_not_found', last_assistant_message: 'It may not exist.' }), null);
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: '<task-notification>' })), /coder.*model_not_found.*It may not exist/);
  // The same event of the main session concerns no role.
  assert.equal(hook('StopFailure', { ...MAIN, error: 'rate_limit' }), null);
});

test('a path is judged by the file it reaches', (t) => {
  const { folder, work, hook, uses } = project(t);
  hook('SessionStart', { source: 'startup' });
  const refuses = (who, path, more) => assert.equal(uses(who, 'Write', { file_path: path, content: '' }, more)?.permissionDecision, 'deny', `${who} ${path}`);
  const allows = (who, path, more) => assert.equal(uses(who, 'Write', { file_path: path, content: '' }, more), undefined, `${who} ${path}`);
  const at = (...parts) => join(work.root, ...parts);
  allows('coder', at('src', 'new', 'b.js'));
  allows('coder', 'src/b.js');
  refuses('coder', at('.github', 'workflows', 'ci.yml'));
  refuses('coder', `${at('src')}/../.github/x.yml`);
  refuses('coder', at('.GitHub', 'x.yml'));
  refuses('coder', at('.git', 'config'));
  refuses('coder', at(CONFIG));
  // "junction" matters on Windows only, where other links need special rights.
  mkdirSync(at('.github'));
  symlinkSync(at('.github'), at('src', 'link'), 'junction');
  refuses('coder', at('src', 'link', 'ci.yml'));
  symlinkSync(at('.claude', 'later'), at('src', 'open'), 'junction');
  refuses('coder', at('src', 'open'));
  if (process.platform === 'win32') refuses('coder', at('src').replaceAll('\\', '/') + '/..\\.github/x.yml');
  // The main session may use the usual places outside of the project, a role only those for drafts.
  const home = join(dirname(folder), '..', 'elsewhere', 'x.md');
  allows(null, home);
  refuses('coder', join(process.cwd(), 'x.md'));
  allows('coder', join(process.cwd(), 'drafts', 'x.md'), { scratchpad_dir: join(process.cwd(), 'drafts') });
  refuses(null, at('src', 'a.js'));
  allows(null, at('.agentic', 'work', '12', 'design.md'));
  // An agent nobody registered, such as one a skill starts, only reads.
  assert.match(hook('PreToolUse', { agent_id: 'x', agent_type: 'general-purpose', tool_name: 'Write', tool_input: { file_path: at('src', 'a.js') } }).hookSpecificOutput.permissionDecisionReason, /general-purpose/);
});

test('in a worktree the files there are judged, with the settings of the project', (t) => {
  const { folder, work, hook, uses } = project(t);
  hook('SessionStart', { source: 'startup' });
  const tree = join(folder, 'tree');
  work.git('worktree', 'add', '-q', '-b', 'side', tree);
  const inTree = { cwd: tree };
  assert.equal(uses('coder', 'Edit', { file_path: join(tree, 'src', 'a.js') }, inTree), undefined);
  assert.equal(uses('coder', 'Edit', { file_path: join(tree, 'AGENTS.md') }, inTree).permissionDecision, 'deny');
  assert.equal(uses('coder', 'Bash', { command: 'git push' }, inTree), undefined);
  assert.match(uses('coder', 'Bash', { command: 'git push' }).permissionDecisionReason, /master/);
});

test('commands of the main session and of roles are checked', (t) => {
  const { work, hook, uses } = project(t);
  hook('SessionStart', { source: 'startup' });
  assert.match(uses(null, 'Bash', { command: 'gh pr merge 1' }).permissionDecisionReason, /birleştir/);
  assert.match(uses(null, 'Bash', { command: 'echo x > src/a.js' }).permissionDecisionReason, /src\/a\.js/);
  assert.match(uses('coder', 'PowerShell', { command: 'git push origin master' }).permissionDecisionReason, /master/);
  assert.match(uses('coder', 'Monitor', { command: 'gh release create v1' }).permissionDecisionReason, /release/);
  assert.equal(uses(null, 'Bash', { command: 'aw config set agents.coder.effort max' }).permissionDecision, 'ask');
  assert.equal(uses(null, 'mcp__github__merge_pull_request', {}).permissionDecision, 'deny');
  work.git('switch', '-q', '-c', 'feature/x');
  assert.equal(uses('coder', 'Bash', { command: 'npm test && git push -u origin HEAD' }), undefined);
});

test('a push follows the settings that Git has in this project', (t) => {
  const { work, hook, uses } = project(t);
  hook('SessionStart', { source: 'startup' });
  work.git('switch', '-q', '-c', 'feature', '--track', 'origin/master');
  const push = (command) => uses('coder', 'Bash', { command })?.permissionDecision;
  assert.equal(push('git push'), undefined);
  work.git('config', 'push.default', 'upstream');
  for (const command of ['git push', 'git push origin feature']) assert.equal(push(command), 'deny', command);
  assert.equal(push('git push --no-follow-tags --no-recurse-submodules -u origin HEAD:refs/heads/feature'), undefined);
  work.git('config', '--unset', 'push.default');
  assert.equal(push('git push'), undefined);
  work.git('config', 'alias.p', 'push origin master');
  assert.equal(push('git p'), 'deny');
});

test('files a role changed without permission send it back twice, then its result is marked', (t) => {
  const { work, hook, role, runs } = project(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'changed through the shell\n');
  for (let round = 1; round <= 2; round++) {
    const answer = hook('SubagentStop', role('security'));
    assert.equal(answer.decision, 'block');
    assert.match(answer.reason, /src\/a\.js \(değişti\)/);
    // It may be the user who is editing, so the role must not undo what is not its own.
    assert.match(answer.reason, /Sen yapmadıysan dokunma/);
  }
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('PreToolUse', { ...MAIN, tool_name: 'Read', tool_input: { file_path: '/x' } })), /security.*src\/a\.js/);
  assert.equal(hook('PreToolUse', { ...MAIN, tool_name: 'Read', tool_input: { file_path: '/x' } }), null);
  // Going on does not make it forget.
  hook('PreToolUse', { ...role('security'), tool_name: 'Read', tool_input: { file_path: '/x' } });
  assert.equal(runs()[0].problem, null);
  hook('SubagentStop', role('security'));
  assert.match(runs()[0].problem, /src\/a\.js/);
});

test('neither Git\'s ignore rules nor another working copy hide what a role changed', (t) => {
  const { work, hook, role, runs } = project(t);
  work.put('.git/info/exclude', '.claude/settings.local.json\n.env\nnode_modules/\n');
  const other = join(work.root, 'copies', 'other');
  // The same goes for a command of the main session, also while it runs in the background.
  const command = (event, more = {}) => hook(event, { ...MAIN, tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'node setup.js' }, ...more });
  hook('SessionStart', { source: 'startup' });
  command('PreToolUse');
  work.put('.env', 'KEY=1\n');
  assert.match(contextOf(command('PostToolUse', { tool_response: { backgroundTaskId: 'b1' } })), /: \.env \(yeni\)\./);
  work.put('.env', 'KEY=2\n');
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /: \.env \(değişti\)\./);
  hook('Stop', { background_tasks: [] });
  work.git('worktree', 'add', '-q', '-b', 'other', other);
  /** What a role hears at its end after it did this. */
  const ends = (name, act, id = `id-${name}`) => { const who = role(name, { agent_id: id }); hook('SubagentStart', who); act(); return hook('SubagentStop', who)?.reason ?? ''; };
  const settings = (value) => work.put('.claude/settings.local.json', JSON.stringify(value));
  const allowed = { permissions: { allow: ['Bash(npm test:*)'] } };

  assert.match(ends('security', () => settings({ disableAllHooks: true })), /: \.claude\/settings\.local\.json \(yeni\)\./);
  settings(allowed);
  assert.equal(hook('SubagentStop', role('security')), null);
  // What programs leave behind and what the user allowed while the role worked is none of its business.
  assert.equal(ends('tester', () => { work.put('node_modules/p/i.js', 'x'); settings({ permissions: { allow: [...allowed.permissions.allow, 'Bash(ls:*)'] } }); }), '');

  assert.match(ends('analyst', () => work.put('copies/other/src/a.js', 'two\n')), /: copies\/other\/src\/a\.js \(değişti\)\./);
  work.put('copies/other/src/a.js', 'one\n');
  assert.equal(hook('SubagentStop', role('analyst')), null);
  work.put('copies/other/.env', 'KEY=3\n');
  assert.match(ends('security', () => rmSync(other, { recursive: true }), 'gone'), /: copies\/other\/\.env \(silindi\)\./);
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
  assert.match(runs().find((run) => run.id === 'late').problem, /okunamadı/);
});

test('the main session hears once of what was allowed for good', (t) => {
  const { work, hook } = project(t);
  const allow = (...rules) => work.put('.claude/settings.local.json', JSON.stringify({ permissions: { allow: rules } }));
  const next = (more) => contextOf(hook('UserPromptSubmit', { prompt: 'x' }, more));
  allow('Bash(ls:*)');
  hook('SessionStart', { source: 'startup' });
  allow('Bash(ls:*)', 'Bash(npm test:*)', 'WebFetch');
  assert.match(contextOf(hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_use_id: 'a1', tool_input: {}, tool_response: { status: 'completed', agentId: 'x' } })), /eklendi: `Bash\(npm test:\*\)`, `WebFetch`\./);
  assert.equal(next(), '');
  allow('WebFetch');
  assert.equal(next(), '');
  // The temporary settings of the session stay as they are.
  const place = { common: join(work.root, '.git') };
  saveSession(place, { ...readSession(place, 's1'), overrides: { agents: { coder: { effort: 'max' } } } });
  allow('Read');
  assert.match(next(), /eklendi: `Read`/);
  const { allowed, ...session } = readSession(place, 's1');
  assert.deepEqual(session.overrides, { agents: { coder: { effort: 'max' } } });
  // Without a record of the start nobody can say what is new.
  saveSession(place, session);
  assert.equal(next(), '');
});

test('the report waits until the files are in order again', (t) => {
  const { work, hook, role, runs } = project(t);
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
  const { work, hook, role, runs } = project(t);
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
  const { work, hook, role } = project(t);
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
  assert.match(runs('node build.js', () => work.put('src/a.js', 'two\n')), /`node build\.js` komutundan sonra: .*src\/a\.js \(değişti\)\. Değişikliği kullanıcı yapmış olabilir/);
  // Each change is told once, and what was there before a command is not its work.
  assert.equal(runs('node look.js', nothing), '');
  assert.equal(next(), '');
  assert.match(runs('npm run format', () => work.put('src/b.js', 'x\n'), { event: 'PostToolUseFailure' }), /src\/b\.js \(yeni\)/);
  assert.equal(runs('node notes.js', () => work.put('.agentic/work/1-a/notes.md', 'x\n')), '');
  // The work of others can also get lost.
  assert.match(runs('git restore .', () => work.git('restore', 'src/a.js')), /src\/a\.js \(değişti\)/);
  assert.match(runs('git clean -fd src', () => rmSync(join(work.root, 'src', 'user.js'))), /src\/user\.js \(silindi\)/);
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
  assert.match(contextOf(hook('PostToolUse', done)), /`node look\.js` komutundan sonra: .*src\/e\.js/);
  assert.equal(next(), '');
});

test('a command that goes on in the background is watched until it has ended', (t) => {
  const { work, hook } = project(t);
  hook('SessionStart', { source: 'startup' });
  const watched = () => readdirSync(join(work.root, '.git', 'agentic', 'commands')).length;
  const next = () => contextOf(hook('UserPromptSubmit', { prompt: 'x' }));
  const task = (id, type = 'shell') => ({ id, type, status: 'running' });
  /** The end of a turn, at which Claude Code names the tasks that still run. */
  const ends = (...tasks) => contextOf(hook('Stop', { background_tasks: tasks }));
  let count = 0;
  const writes = () => work.put('src/a.js', `${count++}\n`);
  const told = (text) => assert.match(text, /komutundan sonra: .*src\/a\.js \(değişti\)/);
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
  const { hook, role, uses, runs } = project(t);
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
    assert.match(latest(who).problem, /arka plan/, who);
    assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), new RegExp(`${who} rolünün sonucu bu hâliyle kullanılamaz`));
  }
});

test('a role that goes on after its end stands behind whoever started to write meanwhile', (t) => {
  const { hook, role, uses, runs } = project(t);
  hook('SessionStart', { source: 'startup' });
  for (const who of ['coder', 'devops']) hook('SubagentStart', role(who));
  assert.equal(uses('coder', 'Read', { file_path: '/x' }), undefined);
  assert.match(uses('devops', 'Read', { file_path: '/x' }).permissionDecisionReason, /coder/);
  hook('SubagentStop', role('coder'));
  hook('SubagentStart', role('devops'));
  assert.match(uses('coder', 'Read', { file_path: '/x' }).permissionDecisionReason, /devops/);
  assert.equal(uses('devops', 'Read', { file_path: '/x' }), undefined);
  hook('SubagentStop', role('devops'));
  assert.equal(uses('coder', 'Read', { file_path: '/x' }), undefined);
  assert.equal(runs().find((run) => run.role === 'coder').problem, null);
});

test('a role gets its place behind whoever writes already, whatever the time says there', (t) => {
  const { work, hook, role, uses } = project(t);
  hook('SessionStart', { source: 'startup' });
  const other = begin({ id: 'other', role: 'devops', session: 's2', root: work.root, config: defaults });
  saveRun(join(work.root, '.git', 'agentic'), { ...other, startedAt: other.startedAt + 60_000 });
  hook('SubagentStart', role('coder'));
  assert.match(uses('coder', 'Read', { file_path: '/x' }).permissionDecisionReason, /devops/);
  // The start of this one was not reported.
  assert.match(uses('tester', 'Read', { file_path: '/x' }).permissionDecisionReason, /devops/);
});

test('the files of a role that never reached its own end are looked at as well', (t) => {
  const { work, hook, role, runs } = project(t);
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

test('a damaged record is made anew instead of switching the rules off', (t) => {
  const { work, hook, start } = project(t);
  hook('SessionStart', { source: 'startup' });
  for (const content of ['{ broken', '{}', '']) {
    writeFileSync(join(work.root, '.git', 'agentic', 'state.json'), content);
    assert.match(start('refactor').permissionDecisionReason, /kapalı/);
  }
  rmSync(join(work.root, '.git', 'agentic'), { recursive: true });
  assert.match(start('refactor').permissionDecisionReason, /kapalı/);
});

test('a plugin that was loaded late introduces itself with the first message', (t) => {
  const { work, hook } = project(t);
  rmSync(join(work.root, '.agentic'), { recursive: true });
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /You are the orchestrator/);
  assert.equal(hook('UserPromptSubmit', { prompt: 'y' }), null);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' }, { session: 's2' })), /You are the orchestrator/);
});

test('temporary settings belong to one session', (t) => {
  const { work, hook, agentFile } = project(t);
  const place = { common: join(work.root, '.git') };
  const effort = () => /\neffort: (.+)\n/.exec(readFileSync(agentFile('coder'), 'utf8'))[1];
  hook('SessionStart', { source: 'startup' });
  saveSession(place, { ...readSession(place, 's1'), overrides: { agents: { coder: { effort: 'max' } } } });
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
  assert.equal(effort(), 'max');
  // The next session works with the settings of the project and says so. The first one keeps its own.
  assert.match(contextOf(hook('SessionStart', { source: 'startup' }, { session: 's2' })), /bu oturumda geçerli değil: agents\.coder\.effort = "max"/);
  assert.equal(effort(), 'high');
  hook('UserPromptSubmit', { prompt: 'x' });
  assert.equal(effort(), 'max');
  assert.match(contextOf(hook('SessionStart', { source: 'resume' })), /Bu oturumun geçici ayarı: agents\.coder\.effort = "max"/);
  assert.doesNotMatch(contextOf(hook('SessionStart', { source: 'clear' }, { session: 's3' })), /geçici ayar/);
});

test('the settings of another session do not hide who writes', (t) => {
  const { work, hook, role, runs } = project(t);
  const place = { common: join(work.root, '.git') };
  for (const session of ['s1', 's2']) hook('SessionStart', { source: 'startup' }, { session });
  const change = (session, agents) => saveSession(place, { ...readSession(place, session), overrides: { agents } });
  const starts = (session, type) => hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x' } }, { session })?.hookSpecificOutput;
  const reads = (session) => hook('PreToolUse', { ...role('coder'), tool_name: 'Read', tool_input: {} }, { session });
  hook('SubagentStart', role('coder'));
  change('s2', { coder: { write: [], timeoutMinutes: 1 } });
  hook('UserPromptSubmit', { prompt: 'x' }, { session: 's2' });
  assert.match(starts('s2', 'analyst').permissionDecisionReason, /coder.*id-coder/);
  // What counts are the settings of the session the role works for, also when they change on the way.
  change('s1', { coder: { write: [], timeoutMinutes: 5 } });
  assert.equal(reads('s1'), null);
  const [{ write, until, startedAt }] = runs();
  assert.deepEqual([write, until - startedAt], [[], 15 * 60_000]);
  assert.equal(starts('s2', 'analyst'), undefined);
});

test('removing the settings from the default branch switches everything off', (t) => {
  const { origin, work, hook, start, agentFile } = project(t);
  hook('SessionStart', { source: 'startup' });
  origin.git('rm', '-q', CONFIG);
  origin.commit('removed');
  work.git('pull', '-q');
  assert.equal(hook('SessionStart', { source: 'startup' }), null);
  assert.equal(existsSync(agentFile('coder')), false);
  assert.equal(start('general-purpose'), undefined);
});

test('a session above several repositories says that the system is off', (t) => {
  const { folder, hook } = project(t);
  const above = { env: { CLAUDE_PROJECT_DIR: folder } };
  assert.match(contextOf(hook('SessionStart', { source: 'startup', cwd: folder }, above)), /kapalı.*origin, work/);
  assert.equal(hook('PreToolUse', { ...MAIN, cwd: folder, tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose' } }, above), null);
});

test('a guard that breaks refuses risky tools and lets reading go on', (t) => {
  const { work, hook, uses } = project(t);
  hook('SessionStart', { source: 'startup' });
  // A file where the folder of the runs should be makes every record fail.
  writeFileSync(join(work.root, '.git', 'agentic', 'runs'), '');
  assert.match(uses('coder', 'Bash', { command: 'ls' }).permissionDecisionReason, /çalışamadı/);
  const { status } = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 's1', cwd: work.root, hook_event_name: 'SubagentStart', agent_id: 'a', agent_type: 'coder' }), env: { ...process.env, CLAUDE_PROJECT_DIR: work.root } });
  assert.equal(status, 1);
});

test('the hooks are connected so that a failed start check blocks', () => {
  const { hooks } = JSON.parse(readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8'));
  const [agent, others] = hooks.PreToolUse;
  assert.equal(agent.matcher, 'Agent');
  assert.equal(agent.hooks[0].onFailure, 'block');
  for (const [tool, expected] of [['Bash', true], ['mcp__x__y', true], ['Agent', false]]) assert.equal(new RegExp(others.matcher).test(tool), expected, tool);
  const after = (event) => hooks[event][0].matcher.split('|').sort();
  assert.deepEqual(after('PostToolUse'), ['Agent', 'Bash', 'Monitor', 'PowerShell']);
  assert.deepEqual(after('PostToolUseFailure'), ['Bash', 'Monitor', 'PowerShell']);
  assert.ok(['SessionStart', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'SubagentStop', 'StopFailure'].every((event) => hooks[event]));
  for (const { hooks: [entry] } of Object.values(hooks).flat()) assert.ok(existsSync(entry.args[0].replace('${CLAUDE_PLUGIN_ROOT}', fileURLToPath(new URL('..', import.meta.url)))));
});
