import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject, saveOverrides } from '../scripts/project.mjs';
import { readRuns } from '../scripts/runs.mjs';

const HOOK = fileURLToPath(new URL('../scripts/hook.mjs', import.meta.url));
const MAIN = { model: 'claude-opus-5-6', effort: { level: 'max' } };
const CONFIG = '.agentic/config.json';

function workcopy(root) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  return { root, git, put, commit: (message) => { git('add', '-A'); git('commit', '-q', '-m', message); } };
}

/** A project cloned from an "origin" whose default branch holds these settings. `hook` runs the script as Claude Code does. */
function project(t, settings = { version: 1 }) {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'aw-hook-')));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  mkdirSync(join(folder, 'origin'));
  const origin = workcopy(join(folder, 'origin'));
  origin.git('init', '-q', '-b', 'master');
  origin.put('src/a.js', 'one\n');
  if (settings) origin.put(CONFIG, typeof settings === 'string' ? settings : JSON.stringify(settings));
  origin.commit('first');
  origin.git('clone', '-q', origin.root, join(folder, 'work'));
  const work = workcopy(join(folder, 'work'));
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

test('temporary settings last for one session and their end is announced', (t) => {
  const { work, hook, agentFile } = project(t);
  hook('SessionStart', { source: 'startup' });
  saveOverrides(openProject({ dir: work.root }), { agents: { coder: { effort: 'max' } } });
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
  assert.match(readFileSync(agentFile('coder'), 'utf8'), /\neffort: max\n/);
  assert.match(contextOf(hook('SessionStart', { source: 'resume' })), /geçici ayarı: agents\.coder\.effort = "max"/);
  assert.match(contextOf(hook('SessionStart', { source: 'startup' }, { session: 's2' })), /sona erdi: agents\.coder\.effort = "max"/);
  assert.match(readFileSync(agentFile('coder'), 'utf8'), /\neffort: high\n/);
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
  assert.match(contextOf(hook('SessionStart', { source: 'startup', cwd: folder }, { env: { CLAUDE_PROJECT_DIR: folder } })), /kapalı.*origin, work/);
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
  for (const { hooks: [entry] } of Object.values(hooks).flat()) assert.ok(existsSync(entry.args[0].replace('${CLAUDE_PLUGIN_ROOT}', fileURLToPath(new URL('..', import.meta.url)))));
});
