import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readSession, saveSession } from '../scripts/project.mjs';
import { defaults } from '../scripts/config.mjs';
import { CONFIG, contextOf, HOOK, hooked, item, MAIN } from './support.mjs';


test('a project without settings is left alone', (t) => {
  const { work, hook, start } = hooked(t, null);
  assert.equal(hook('SessionStart', { source: 'startup' }), null);
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
  assert.equal(start('general-purpose'), undefined);
  assert.equal(hook('PreToolUse', { ...MAIN, tool_name: 'Bash', tool_input: { command: 'git push origin master' } }), null);
  assert.equal(existsSync(join(work.root, '.git', 'agentic')), false);
  assert.equal(existsSync(join(work.root, '.claude')), false);
});

test('the start of a session introduces the workflow and writes the role files', (t) => {
  const { work, hook, agentFile } = hooked(t, { version: 1, agents: { coder: { effort: 'low' } } });
  const text = contextOf(hook('SessionStart', { source: 'startup' }));
  assert.match(text, /You are the orchestrator/);
  assert.match(text, /node "[^"\\]+\/scripts\/aw\.mjs"/);
  assert.match(text, /origin\/master \([0-9a-f]{7}\)\. Environment: computer/);
  assert.match(text, /\| coder \| Claude \| claude-opus-5-6 \| low \|/);
  assert.ok(text.length < 10_000);
  assert.match(readFileSync(agentFile('coder'), 'utf8'), /\neffort: low\n/);
  assert.equal(work.git('status', '--porcelain'), '');
  assert.match(contextOf(hook('SessionStart', { source: 'compact' }, { env: { CLAUDE_CODE_REMOTE: 'true' } })), /Environment: cloud/);
});

test('only the settings on the default branch count', (t) => {
  const { origin, work, hook, start } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  work.put(CONFIG, '{"version":1,"agents":{"refactor":{"enabled":true}}}');
  hook('UserPromptSubmit', { prompt: 'x' });
  assert.match(start('refactor').permissionDecisionReason, /role is off/);
  work.git('checkout', '-q', '--', CONFIG);
  // A merged change arrives with the next session.
  origin.put(CONFIG, '{"version":1,"agents":{"refactor":{"enabled":true}}}');
  origin.commit('switched on');
  hook('SessionStart', { source: 'startup' }, { session: 's2' });
  assert.match(start('refactor').permissionDecisionReason, /aw run refactor/);
});

test('settings that were not merged yet are announced and change nothing', (t) => {
  const { work, hook, start } = hooked(t, null);
  work.put(CONFIG, '{"version":1}');
  assert.match(contextOf(hook('SessionStart', { source: 'startup' })), /pull request that adds it is merged/);
  assert.equal(start('general-purpose'), undefined);
});

test('a project without "origin" uses the file on disk', (t) => {
  const { work, hook } = hooked(t);
  work.git('remote', 'remove', 'origin');
  assert.match(contextOf(hook('SessionStart', { source: 'startup' })), /Settings: the working copy/);
});

test('a wrong setting stops every role and is shown to the user', (t) => {
  for (const settings of [{ version: 1, agents: { coder: { effort: 'maximum' } } }, '{ "version": 1, ']) {
    const { hook, start, agentFile } = hooked(t, settings);
    const expected = typeof settings === 'string' ? /must hold a JSON object/ : /agents\.coder\.effort: "maximum" is not possible/;
    const answer = hook('SessionStart', { source: 'startup' });
    assert.match(contextOf(answer), expected);
    assert.match(answer.systemMessage, expected);
    assert.match(start('analyst').permissionDecisionReason, expected);
    assert.equal(existsSync(agentFile('analyst')), false);
  }
});

test('a default branch that cannot be read stops every role', (t) => {
  const { work, hook, start } = hooked(t);
  work.git('update-ref', '-d', 'refs/remotes/origin/master');
  work.git('remote', 'set-url', 'origin', join(work.root, 'gone'));
  assert.match(hook('SessionStart', { source: 'startup' }).systemMessage, /could not be read/);
  assert.match(start('analyst').permissionDecisionReason, /could not be read/);
});

test('a project that was known stays one when its settings can no longer be read', (t) => {
  const { work, hook, start, uses } = hooked(t);
  const address = work.git('config', 'remote.origin.url').trim();
  const push = () => uses('coder', 'Bash', { command: 'git push origin master' })?.permissionDecision;
  hook('SessionStart', { source: 'startup' });
  // Without the file here and without the branch it comes from nobody can tell what counts.
  rmSync(join(work.root, CONFIG));
  work.git('update-ref', '-d', 'refs/remotes/origin/master');
  for (const change of [() => {}, () => work.git('remote', 'remove', 'origin'), () => work.put(CONFIG, '{ "version": 1, "agents": { "refactor": { "enabled": true } } }')]) {
    change();
    for (const session of ['s1', 's2']) hook('UserPromptSubmit', { prompt: 'x' }, { session });
    assert.match(start('analyst').permissionDecisionReason, /could not be read/);
    assert.equal(push(), 'deny');
  }
  work.git('remote', 'add', 'origin', address);
  work.git('fetch', '-q', 'origin');
  hook('UserPromptSubmit', { prompt: 'x' });
  assert.equal(start('analyst'), undefined);
  assert.match(start('refactor').permissionDecisionReason, /role is off/);
});

test('a project that nobody has seen with settings is left alone, whatever can be read of it', (t) => {
  const { work, hook, start } = hooked(t, null);
  work.git('update-ref', '-d', 'refs/remotes/origin/master');
  work.git('remote', 'set-url', 'origin', join(work.root, 'gone'));
  assert.equal(hook('SessionStart', { source: 'startup' }), null);
  assert.equal(start('general-purpose'), undefined);
});

test('starts a role only as the settings say', (t) => {
  const { hook, start, agentFile } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  assert.equal(start('analyst'), undefined);
  assert.equal(start('Explore'), undefined);
  assert.match(start('analyst', { model: 'sonnet' }).permissionDecisionReason, /"model"/);
  assert.match(start('general-purpose').permissionDecisionReason, /not a registered role/);
  assert.match(start('coder').permissionDecisionReason, /approval of the requirements and the design/);
  assert.match(hook('PreToolUse', { model: 'claude-sonnet-5-6', effort: { level: 'max' }, tool_name: 'Agent', tool_input: { subagent_type: 'analyst' } }).hookSpecificOutput.permissionDecisionReason, /\/model claude-opus-5-6/);
  // Claude Code would run what stands in the file, so a file that does not match the settings is put right first.
  writeFileSync(agentFile('analyst'), readFileSync(agentFile('analyst'), 'utf8').replace('effort: max', 'effort: low'));
  assert.match(start('analyst').permissionDecisionReason, /written again/);
  assert.match(readFileSync(agentFile('analyst'), 'utf8'), /effort: max/);
  assert.equal(start('analyst'), undefined);
});

test('a path is judged by the file it reaches', (t) => {
  const { folder, work, hook, uses } = hooked(t);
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
  refuses('coder', resolve('/x.md'));
  allows('coder', resolve('/drafts/x.md'), { scratchpad_dir: resolve('/drafts') });
  refuses(null, at('src', 'a.js'));
  allows(null, at('.agentic', 'work', '12', 'design.md'));
  // An agent nobody registered, such as one a skill starts, only reads.
  assert.match(hook('PreToolUse', { agent_id: 'x', agent_type: 'general-purpose', tool_name: 'Write', tool_input: { file_path: at('src', 'a.js') } }).hookSpecificOutput.permissionDecisionReason, /general-purpose/);
});

test('in a worktree the files there are judged, with the settings of the project', (t) => {
  const { folder, work, hook, uses } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const tree = join(folder, 'tree');
  work.git('worktree', 'add', '-q', '-b', 'side', tree);
  const inTree = { cwd: tree };
  assert.equal(uses('coder', 'Edit', { file_path: join(tree, 'src', 'a.js') }, inTree), undefined);
  assert.equal(uses('coder', 'Edit', { file_path: join(tree, 'AGENTS.md') }, inTree).permissionDecision, 'deny');
  assert.equal(uses('coder', 'Bash', { command: 'git push' }, inTree), undefined);
  assert.match(uses('coder', 'Bash', { command: 'git push' }).permissionDecisionReason, /master/);
});

test('a session starts with the open work items', (t) => {
  const { hook, github } = hooked(t, { version: 1, agents: { refactor: { enabled: true, mode: 'scheduled', schedule: 'monthly' } } });
  const many = (from, make) => Array.from({ length: 11 }, (_, i) => make(from + i, { title: 'x'.repeat(250) }));
  const items = [item(12, { title: 'The e-mail can change' }), item(13, { state: 'closed' }), ...many(1020, item)];
  github.change({ issues: items });
  const answer = hook('SessionStart', { source: 'startup' });
  assert.equal(answer.systemMessage, undefined);
  const text = contextOf(answer);
  assert.match(text, /repository is public[^]*Open work items[^]*#12 The e-mail can change[^]*and 7 more/);
  assert.doesNotMatch(text, /#13|This session works on|hold up a release/);
  // Claude Code cuts off what is longer.
  github.change({ issues: [...items, ...many(2020, (number, more) => ({ number, state: 'open', user: { login: 'o' }, body: 'Work item: #1020', labels: [{ name: 'defect' }], ...more }))] });
  const full = contextOf(hook('SessionStart', { source: 'startup' }, { session: 's2' }));
  assert.match(full, /hold up a release[^]*#2020 x[^]*and 6 more/);
  assert.ok(full.length < 9_800, `${full.length} characters`);
  const { calls } = github.read();
  // After a summary the session goes on with what it knows.
  assert.match(contextOf(hook('SessionStart', { source: 'compact' })), /This session works on: #12/);
  assert.equal(github.read().calls, calls);
  const record = (number, label) => ({ number, title: `Record ${number}`, state: 'open', user: { login: 'github-actions[bot]' }, body: 'Work item: #12', labels: [{ name: label }] });
  github.change({ issues: [record(40, 'defect'), record(41, 'docs-debt'), record(42, 'bug')], private: true });
  const quiet = contextOf(hook('SessionStart', { source: 'resume' }));
  assert.match(quiet, /repository is private[^]*No open work items[^]*records that hold up a release[^]*#40 Record 40[^]*#41 Record 41/);
  assert.doesNotMatch(quiet, /#42/);
  github.change({ refuse: [{ on: 'GET', status: 401 }] });
  assert.match(contextOf(hook('SessionStart', { source: 'startup' }, { session: 's2' })), /could not be read.*HTTP 401/);
});

test('commands of the main session and of roles are checked', (t) => {
  const { work, hook, uses } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  assert.match(uses(null, 'Bash', { command: 'gh pr merge 1' }).permissionDecisionReason, /merges a pull request/);
  assert.match(uses(null, 'Bash', { command: 'echo x > src/a.js' }).permissionDecisionReason, /src\/a\.js/);
  assert.match(uses('coder', 'PowerShell', { command: 'git push origin master' }).permissionDecisionReason, /master/);
  assert.match(uses('coder', 'Monitor', { command: 'gh release create v1' }).permissionDecisionReason, /release/);
  assert.equal(uses(null, 'Bash', { command: 'aw config set agents.coder.effort max' }).permissionDecision, 'ask');
  assert.equal(uses(null, 'mcp__github__merge_pull_request', {}).permissionDecision, 'deny');
  work.git('switch', '-q', '-c', 'feature/x');
  assert.equal(uses('coder', 'Bash', { command: 'npm test && git push -u origin HEAD' }), undefined);
});

test('a push follows the settings that Git has in this project', (t) => {
  const { work, hook, uses } = hooked(t);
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

test('the main session hears once of what was allowed for good', (t) => {
  const { work, hook } = hooked(t);
  const allow = (...rules) => work.put('.claude/settings.local.json', JSON.stringify({ permissions: { allow: rules } }));
  const next = (more) => contextOf(hook('UserPromptSubmit', { prompt: 'x' }, more));
  allow('Bash(ls:*)');
  hook('SessionStart', { source: 'startup' });
  allow('Bash(ls:*)', 'Bash(npm test:*)', 'WebFetch');
  assert.match(contextOf(hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_use_id: 'a1', tool_input: {}, tool_response: { status: 'completed', agentId: 'x' } })), /added to .*: `Bash\(npm test:\*\)`, `WebFetch`\./);
  assert.equal(next(), '');
  allow('WebFetch');
  assert.equal(next(), '');
  // The temporary settings of the session stay as they are.
  const place = { common: join(work.root, '.git') };
  saveSession(place, { ...readSession(place, 's1'), overrides: { agents: { coder: { effort: 'max' } } } });
  allow('Read');
  assert.match(next(), /added to .*: `Read`/);
  const { allowed, ...session } = readSession(place, 's1');
  assert.deepEqual(session.overrides, { agents: { coder: { effort: 'max' } } });
  // Without a record of the start nobody can say what is new.
  saveSession(place, session);
  assert.equal(next(), '');
});

test('a damaged record is made anew instead of switching the rules off', (t) => {
  const { work, hook, start } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  for (const content of ['{ broken', '{}', '']) {
    writeFileSync(join(work.root, '.git', 'agentic', 'state.json'), content);
    assert.match(start('refactor').permissionDecisionReason, /role is off/);
  }
  rmSync(join(work.root, '.git', 'agentic'), { recursive: true });
  assert.match(start('refactor').permissionDecisionReason, /role is off/);
});

test('a plugin that was loaded late introduces itself with the first message', (t) => {
  const { work, hook } = hooked(t);
  rmSync(join(work.root, '.agentic'), { recursive: true });
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /You are the orchestrator/);
  assert.equal(hook('UserPromptSubmit', { prompt: 'y' }), null);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' }, { session: 's2' })), /You are the orchestrator/);
});

test('temporary settings belong to one session', (t) => {
  const { work, hook, agentFile } = hooked(t);
  const place = { common: join(work.root, '.git') };
  const effort = () => /\neffort: (.+)\n/.exec(readFileSync(agentFile('coder'), 'utf8'))[1];
  hook('SessionStart', { source: 'startup' });
  saveSession(place, { ...readSession(place, 's1'), overrides: { agents: { coder: { effort: 'max' } } } });
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
  assert.equal(effort(), 'max');
  // The next session works with the settings of the project and says so. The first one keeps its own.
  assert.match(contextOf(hook('SessionStart', { source: 'startup' }, { session: 's2' })), /do not count in this one: agents\.coder\.effort = "max"/);
  assert.equal(effort(), defaults.agents.coder.effort);
  hook('UserPromptSubmit', { prompt: 'x' });
  assert.equal(effort(), 'max');
  assert.match(contextOf(hook('SessionStart', { source: 'resume' })), /Temporary settings of this session: agents\.coder\.effort = "max"/);
  assert.doesNotMatch(contextOf(hook('SessionStart', { source: 'clear' }, { session: 's3' })), /temporary settings/);
});

test('the settings of another session do not hide who writes', (t) => {
  const { work, hook, role, runs } = hooked(t);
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
  const { origin, work, hook, start, agentFile } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  origin.git('rm', '-q', CONFIG);
  origin.commit('removed');
  work.git('pull', '-q');
  assert.equal(hook('SessionStart', { source: 'startup' }), null);
  assert.equal(existsSync(agentFile('coder')), false);
  assert.equal(start('general-purpose'), undefined);
});

test('a session above several repositories says that the system is off', (t) => {
  const { folder, hook } = hooked(t);
  const above = { env: { CLAUDE_PROJECT_DIR: folder } };
  assert.match(contextOf(hook('SessionStart', { source: 'startup', cwd: folder }, above)), /is off in this session.*origin, work/);
  assert.equal(hook('PreToolUse', { ...MAIN, cwd: folder, tool_name: 'Agent', tool_input: { subagent_type: 'general-purpose' } }, above), null);
});

test('a guard that breaks refuses risky tools and lets reading go on', (t) => {
  const { work, hook, uses } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  // A file where the folder of the runs should be makes every record fail.
  writeFileSync(join(work.root, '.git', 'agentic', 'runs'), '');
  assert.match(uses('coder', 'Bash', { command: 'ls' }).permissionDecisionReason, /could not run/);
  const { status } = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ session_id: 's1', cwd: work.root, hook_event_name: 'SubagentStart', agent_id: 'a', agent_type: 'coder' }), env: { ...process.env, CLAUDE_PROJECT_DIR: work.root } });
  assert.equal(status, 1);
});

test('the hooks are connected so that a failed start check blocks', () => {
  const { hooks } = JSON.parse(readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8'));
  const [agent, others] = hooks.PreToolUse;
  assert.equal(agent.matcher, 'Agent');
  assert.equal(agent.hooks[0].onFailure, 'block');
  for (const [tool, expected] of [['Bash', true], ['AskUserQuestion', true], ['mcp__x__y', true], ['Agent', false]]) assert.equal(new RegExp(others.matcher).test(tool), expected, tool);
  // The hook has to say no before Claude Code stops waiting for it and lets the call through.
  for (const { hooks: [{ args, timeout }] } of hooks.PreToolUse) assert.ok(Number(args[1]) > 0 && Number(args[1]) + 8 <= timeout);
  const after = (event) => hooks[event][0].matcher.split('|').sort();
  assert.deepEqual(after('PostToolUse'), ['Agent', 'AskUserQuestion', 'Bash', 'Monitor', 'PowerShell']);
  assert.deepEqual(after('PostToolUseFailure'), ['Bash', 'Monitor', 'PowerShell']);
  assert.ok(['SessionStart', 'UserPromptSubmit', 'Stop', 'SubagentStart', 'SubagentStop', 'StopFailure'].every((event) => hooks[event]));
  for (const { hooks: [entry] } of Object.values(hooks).flat()) assert.ok(existsSync(entry.args[0].replace('${CLAUDE_PLUGIN_ROOT}', fileURLToPath(new URL('..', import.meta.url)))));
});
