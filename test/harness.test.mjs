/** The rules in Codex and GitHub Copilot. The events here have the form these programs send; see docs/validation.md for the trial with the real ones. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fromHarness, HARNESSES, mainOf, patchedFiles, toHarness } from '../scripts/harness.mjs';
import { documents, folder, HOOK, installed, item } from './support.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MODEL = { codex: 'gpt-6.3-astra', copilot: 'gemini-4-neon' };
/** Settings with which the main session runs in this program. */
const settings = (harness, more = {}) => ({ version: 1, agents: { orchestrator: { provider: HARNESSES[harness].provider, model: MODEL[harness], effort: 'high' }, ...more } });

/** A project with an open session "s1" of Codex or Copilot, on item 12 when it is open. Its events and answers have the form of the program. */
function sessionIn(t, harness, { project: given = settings(harness), begin = true } = {}) {
  const it = installed(t, given);
  const own = folder(t);
  const record = harness === 'codex' ? join(own, 'rollout.jsonl') : join(own, 'session-state', 's1', 'events.jsonl');
  Object.assign(it.env, { CLAUDE_CODE_SESSION_ID: '', COPILOT_HOME: own, [HARNESSES[harness].id]: 's1' });
  /** What the program itself notes about the model and the effort of the session. */
  const runs = (model = MODEL[harness], effort = 'high') => {
    mkdirSync(dirname(record), { recursive: true });
    const lines = harness === 'codex'
      ? [{ type: 'turn_context', payload: { model: 'older', effort: 'low' } }, { type: 'turn_context', payload: { model, effort } }, { type: 'event_msg', payload: {} }]
      : [{ type: 'session.start', data: { selectedModel: 'older', reasoningEffort: 'low' } }, { type: 'session.model_change', data: { newModel: model, reasoningEffort: effort } }, { type: 'user.message', data: {} }];
    writeFileSync(record, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n{"broken`);
  };
  runs();
  const raw = (event, input = {}, { cwd = it.work.root, args = [harness, '50'] } = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [HOOK, ...args], {
      cwd: harness === 'codex' ? it.work.root : ROOT, encoding: 'utf8', env: { ...it.env, CLAUDE_PROJECT_DIR: '', ...(harness === 'copilot' && { COPILOT_PROJECT_DIR: it.work.root }) },
      input: JSON.stringify({ session_id: 's1', cwd, hook_event_name: event, ...(harness === 'codex' && { model: MODEL.codex, transcript_path: record }), ...input }),
    });
    return { status, stderr, answer: stdout ? JSON.parse(stdout) : null };
  };
  const hook = (...given) => {
    const { status, stderr, answer } = raw(...given);
    assert.equal(status, 0, stderr);
    return answer;
  };
  const fields = (answer) => (harness === 'codex' ? answer?.hookSpecificOutput : answer) ?? {};
  const uses = (tool_name, tool_input, more = {}, options) => fields(hook('PreToolUse', { tool_name, tool_input, tool_use_id: 'u1', ...more }, options));
  /** Why a shell command may not run, or undefined. */
  const refused = (command, more, options) => uses('Bash', { command }, more, options).permissionDecisionReason;
  const write = (path) => (harness === 'codex' ? uses('apply_patch', { command: `*** Begin Patch\n*** Update File: ${path}\n@@\n-a\n+b\n*** End Patch` }) : uses('Edit', { path, old_str: 'a', new_str: 'b' })).permissionDecisionReason;
  const prompt = (text) => fields(hook('UserPromptSubmit', { prompt: text })).additionalContext ?? '';
  const start = () => fields(hook('SessionStart', { source: harness === 'codex' ? 'startup' : 'new' })).additionalContext ?? '';
  const stop = () => hook('Stop', { stop_hook_active: false });
  /** Opens item 12 with documents that wait for their approval. */
  const open = (more = {}) => {
    const texts = documents(12);
    it.github.change({ issues: [item(12, { ...texts, ...more })] });
    for (const [name, text] of Object.entries(texts)) it.work.put(`.agentic/work/12/${name}.md`, text);
    it.session({ work: 12 });
  };
  if (begin) start();
  return { ...it, harness, runs, raw, hook, fields, uses, refused, write, prompt, start, stop, open };
}

/** Commands that open a prompt, and some that look like it. */
const OPEN = [
  'node --require /dev/null', 'node --import ./x.mjs', 'node --no-warnings --require ./x.js', 'node --inspect', 'node --some-new-option x', 'node -C development', 'node -e 1 -i', 'node inspect x.js', 'deno', 'deno repl', 'bun repl',
  'bash -eo pipefail', 'bash -O extglob', 'bash -norc', 'bash -C', 'bash --rcfile x', 'fish -C ls', 'pwsh -WorkingDirectory /x', 'pwsh -NoExit -Command ls', 'powershell -ExecutionPolicy Bypass', 'cmd', 'cmd /k dir',
  'python3 -Bi x.py', 'python3 -X dev', 'python3 -m code', 'python3 -m pdb x.py', 'py', 'py -3', 'irb', 'ipython', 'php -a', 'lua', 'ruby',
];
const CLOSED = [
  'node --require ./x.js y.js', 'node --no-warnings x.js', 'node --inspect-brk x.js', 'node --require=./x.js y.js', 'node --env-file=.env x.js', 'node --max-old-space-size=4096 x.js', 'node x.js -i', 'node --import ./x.mjs --test', 'node -pe 1', 'deno run x.ts', 'bun test', 'bun x.ts',
  'bash -eo pipefail x.sh', "bash -euo pipefail -c 'ls'", 'bash -ce ls', 'bash x.sh -i', 'bash --noprofile x.sh', 'pwsh -NoProfile x.ps1', 'pwsh -ExecutionPolicy Bypass -File x.ps1', 'powershell -NoProfile -Command ls', 'cmd /c dir', 'cmd /d /s /c dir',
  'python3 -I x.py', 'python3 -um pytest', 'python3 -W error x.py', 'python3 -c 1', 'python3 --version', 'py -3 x.py', 'irb -v', "perl -pe 's/a/b/' x", 'ruby x.rb', 'php -v', 'lua x.lua',
];

/** A test that runs in both programs. */
const both = (name, action) => { for (const harness of ['codex', 'copilot']) test(`${HARNESSES[harness].name}: ${name}`, (t) => action(t, harness)); };
/** The sentence a card asks for. */
const phraseIn = (text) => /tam olarak şunu yaz: (Onayla \S+)/.exec(text)[1];

test('a patch names every file it touches, or is not understood', () => {
  assert.deepEqual(patchedFiles('*** Begin Patch\n*** Add File: a b.txt\n+x\n*** Update File: src/a.js\n*** Move to: src/c.js\n@@\n-x\n+y\n*** Delete File: d.js\r\n*** End Patch'), ['a b.txt', 'src/a.js', 'src/c.js', 'd.js']);
  for (const patch of ['', 'x', undefined, '*** Begin Patch\n*** End Patch']) assert.equal(patchedFiles(patch), null);
});

test('every program calls its tools by other names, and the rules see one', () => {
  const seen = (harness, tool_name, tool_input) => { const { tool_name: name, tool_input: input } = fromHarness(harness, { tool_name, tool_input }, { env: {}, at: '/p' }); return [name, input]; };
  for (const tool of ['collaborationspawn_agent', 'spawn_agent']) assert.equal(seen('codex', tool, {})[0], 'Agent');
  for (const tool of ['Agent', 'task', 'write_agent', 'run_dynamic_workflow']) assert.equal(seen('copilot', tool, {})[0], 'Agent');
  assert.deepEqual(seen('copilot', 'Edit', '*** Begin Patch\n*** Add File: a\n+x\n*** End Patch'), ['Edit', { files: ['a'] }]);
  assert.deepEqual(seen('copilot', 'Write', { path: 'a', file_text: 'x' }), ['Edit', { files: ['a'] }]);
  // A call that does not say what it writes is no permission to write anything.
  assert.deepEqual(seen('copilot', 'Edit', {}), ['Edit', { files: null }]);
  assert.equal(seen('copilot', 'github-mcp-server-merge_pull_request', { pullNumber: 1 })[0], 'mcp__github-mcp-server__merge_pull_request');
  assert.equal(seen('codex', 'mcp__shell__run', { command: 'x' })[0], 'mcp__shell__run');
  assert.deepEqual(seen('copilot', 'powershell', { command: 'dir' }), ['Bash', { command: 'dir', run_in_background: false }]);
  assert.equal(seen('copilot', 'Bash', { command: 'x', mode: 'async' })[1].run_in_background, true);
  assert.deepEqual(seen('copilot', 'ask_user', { question: 'x', choices: ['Onayla'] })[1].questions, [{ question: 'x', options: [{ label: 'Onayla' }] }]);
  // The name of a role gives an agent of such a program none of its rights.
  assert.equal(fromHarness('codex', { agent_id: 'a', agent_type: 'coder' }, { at: '/p' }).agent_type, 'helper');
  assert.equal(toHarness('copilot', { systemMessage: 'x' }), null);
});

test('what cannot be read about the main session is unknown', (t) => {
  const own = folder(t);
  assert.deepEqual(mainOf('codex', { model: 'm', transcript_path: join(own, 'gone') }), { provider: 'openai', model: 'm', effort: undefined });
  assert.deepEqual(mainOf('copilot', { session_id: '../x' }, { COPILOT_HOME: own }), { provider: 'github', model: undefined, effort: undefined });
  const say = (...lines) => { mkdirSync(join(own, 'session-state', 's'), { recursive: true }); writeFileSync(join(own, 'session-state', 's', 'events.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n')); return mainOf('copilot', { session_id: 's' }, { COPILOT_HOME: own }); };
  const first = { type: 'session.start', data: { selectedModel: 'a', reasoningEffort: 'high' } };
  // A session that goes on does not always repeat its model, and a new model does not keep the effort of the old one.
  assert.deepEqual(say(first, { type: 'session.resume', data: {} }), { provider: 'github', model: 'a', effort: 'high' });
  assert.deepEqual(say(first, { type: 'session.model_change', data: { newModel: 'b', reasoningEffort: null } }), { provider: 'github', model: 'b', effort: undefined });
});

both('the workflow introduces itself and says what is different there', (t, harness) => {
  const it = sessionIn(t, harness, { begin: false });
  const text = it.start();
  assert.match(text, /^# You are the orchestrator/);
  assert.match(text, new RegExp(`\n## In ${HARNESSES[harness].name}\n`));
  assert.match(text, new RegExp(`\\| orchestrator \\| ${harness === 'codex' ? 'Codex' : 'Copilot'} \\| ${MODEL[harness]} \\| high \\|`));
  assert.equal(it.session().harness, harness);
  // Only Claude Code reads the files of the roles.
  assert.equal(existsSync(join(it.work.root, '.claude')), false);
  assert.equal(it.prompt('x'), '');
});

both('the main session writes neither product code nor settings', (t, harness) => {
  const { write, uses, refused } = sessionIn(t, harness);
  for (const path of ['src/a.js', '.agentic/config.json', '.git/config']) assert.ok(write(path), path);
  assert.equal(write('.agentic/work/12/design.md'), undefined);
  assert.match(uses('Edit', {}).permissionDecisionReason, /could not be read/);
  assert.match(refused('echo x > src/a.js'), /cannot change src\/a\.js/);
  assert.match(refused('git push origin HEAD:refs/heads/master'), /does not commit or push/);
  assert.match(refused('gh pr merge 3'), /merge gate/);
  assert.equal(refused('git status'), undefined);
});

test('Codex: one forbidden file in a patch stops the whole patch, and a command in another folder is still one of this project', (t) => {
  const { uses, refused, work } = sessionIn(t, 'codex');
  const patch = (text) => uses('apply_patch', { command: `*** Begin Patch\n${text}\n*** End Patch` }).permissionDecisionReason;
  assert.match(patch('*** Update File: .agentic/work/12/design.md\n*** Move to: src/a.js'), /cannot change src\/a\.js/);
  assert.match(patch('*** Add File: .agentic/work/12/design.md\n+x\n*** Add File: src/b.js\n+x'), /cannot change src\/b\.js/);
  assert.match(refused('git push origin HEAD:refs/heads/master', {}, { cwd: folder(t) }), /does not commit or push/);
  assert.match(refused(`echo x > "${join(work.root, 'src/a.js')}"`, {}, { cwd: folder(t) }), /cannot change src\/a\.js/);
});

test('Copilot: a tool of a GitHub connector keeps to the rules', (t) => {
  const { uses } = sessionIn(t, 'copilot');
  assert.match(uses('github-mcp-server-merge_pull_request', { pullNumber: 3 }).permissionDecisionReason, /merge gate/);
  assert.equal(uses('github-mcp-server-get_issue', { issue_number: 3 }).permissionDecisionReason, undefined);
});

both('no agent of the program itself takes part', (t, harness) => {
  const { uses, refused } = sessionIn(t, harness);
  for (const tool of harness === 'codex' ? ['collaborationspawn_agent'] : ['Agent', 'write_agent', 'run_dynamic_workflow']) assert.match(uses(tool, { agent_type: 'coder', prompt: 'x' }).permissionDecisionReason, /aw run <role>/, tool);
  assert.match(uses('Agent', {}, { agent_id: 'a1', agent_type: 'coder' }).permissionDecisionReason, /aw run <role>|cannot start another agent/);
  // One that runs anyway only reads, also when it has the name of a role.
  assert.match(refused('git commit -m x', { agent_id: 'a1', agent_type: 'coder' }), /only reads/);
  assert.match(refused('codex exec x'), /Start a role with aw run <role>/);
});

both('a role starts only when the session runs as the settings say', (t, harness) => {
  const { refused, runs, env } = sessionIn(t, harness);
  assert.equal(refused('aw run documentation'), undefined);
  runs(MODEL[harness], 'low');
  assert.match(refused('aw run documentation'), /effort of the main session is low, the settings say high\. Ask the user to type \/model and choose/);
  if (harness === 'copilot') {
    runs('gpt-5');
    assert.match(refused('aw run documentation'), /runs with gpt-5, the settings say gemini-4-neon/);
    rmSync(join(env.COPILOT_HOME, 'session-state'), { recursive: true });
    assert.match(refused('aw run documentation'), /model of the main session cannot be read\. Ask the user to type \/model and choose/);
  }
  const other = sessionIn(t, harness, { project: { version: 1 } });
  assert.match(other.refused('aw run documentation'), new RegExp(`This session runs in ${HARNESSES[harness].name}, but the settings want the main session in Claude Code.*agents\\.orchestrator\\.provider ${HARNESSES[harness].provider} `));
});

test('a Claude session does not start a role when the settings want the main session elsewhere', (t) => {
  const { hook } = installed(t, settings('codex'));
  hook('SessionStart', { source: 'startup' });
  const reason = (tool_name, tool_input) => hook('PreToolUse', { model: 'claude-opus-5-6', effort: { level: 'high' }, tool_name, tool_input }).hookSpecificOutput.permissionDecisionReason;
  assert.match(reason('Agent', { subagent_type: 'analyst', prompt: 'x' }), /settings want the main session in Codex/);
  assert.match(reason('Bash', { command: 'aw run documentation' }), /settings want the main session in Codex/);
});

both('a document is approved with the sentence of its card, once the turn is over', (t, harness) => {
  const it = sessionIn(t, harness);
  it.open();
  const { status, text } = it.aw('card 12 requirements');
  assert.equal(status, 0, text);
  assert.match(text, /end your turn/);
  assert.match(text, /\*\*Gereksinim\*\* #12 "Item 12": gereksinimleri onaylıyor musun\? 1 gereksinim/);
  const phrase = phraseIn(text);
  assert.match(phrase, /^Onayla 12-[0-9a-f]{4}$/);
  const approvals = () => Object.keys(JSON.parse(/agent-workflow:state (.*?) ?-->/s.exec(it.github.read().issues[0].body)[1]).approvals);

  // Nobody can have read the card yet.
  assert.match(it.prompt(phrase), /before the turn with the card had ended.*aw card 12 requirements/);
  assert.deepEqual(approvals(), []);

  const again = phraseIn(it.aw('card 12 requirements').text);
  it.stop();
  assert.match(it.prompt('Onaylıyorum, başla'), /does not approve the card for #12.*have to write exactly: Onayla 12-/);
  assert.match(it.prompt(`${again}x`), /does not approve/);
  assert.equal(it.prompt('Bir sorum var: kaç kriter var?'), '');
  assert.deepEqual(approvals(), []);
  assert.match(it.prompt(` **${again.toUpperCase()}**. `), /approval is in the record of #12 \(requirements\.md\)/);
  assert.deepEqual(approvals(), ['requirements']);
  // The sentence counts once.
  assert.equal(it.prompt(again), '');
});

both('an approval counts only for the text the card showed', (t, harness) => {
  const it = sessionIn(t, harness);
  it.open();
  const phrase = phraseIn(it.aw('card 12 requirements').text);
  it.stop();
  it.github.change({ issues: [item(12, { ...documents(12), requirements: `${documents(12).requirements}\nanother line` })] });
  assert.match(it.prompt(phrase), /has changed.*aw card 12 requirements/);
  assert.equal(it.session().card, undefined);
});

both('a question of the program cannot take the place of the sentence', (t, harness) => {
  const it = sessionIn(t, harness);
  it.open();
  it.aw('card 12 requirements');
  const asks = (label) => it.uses(harness === 'codex' ? 'request_user_input_async' : 'AskUserQuestion', harness === 'codex' ? { questions: [{ title: 'x', options: [label, 'No'] }] } : { question: 'x', choices: [label, 'No'] }).permissionDecisionReason;
  assert.match(asks('Onayla'), /Only what the user writes approves a card here/);
  assert.equal(asks('Mavi'), undefined);
});

both('a command that needs a yes waits for it and then runs as it was shown', (t, harness) => {
  const { refused, stop, prompt } = sessionIn(t, harness);
  const command = 'aw config set agents.coder.effort max';
  const shown = refused(command);
  assert.match(shown, /The user has to agree to this first/);
  assert.match(shown, /Bu oturumun ayarı değişsin mi\? agents\.coder\.effort max/);
  assert.ok(shown.includes(`\`\`\`\n${command}\n\`\`\``));
  stop();
  assert.match(prompt(phraseIn(shown)), /The user agreed/);
  // What was approved is this text and nothing else.
  assert.match(refused('aw config set agents.coder.effort low'), /has to agree/);
  const other = folder(t);
  assert.ok(refused(command, {}, { cwd: other }).includes(`Klasör: ${other}`));
  assert.ok(!shown.includes('Klasör'));
  stop();
  const next = refused(command);
  stop();
  prompt(phraseIn(next));
  assert.equal(refused(command), undefined, 'the command that was shown');
  // In Codex the first try can fail in its sandbox.
  if (harness === 'codex') assert.equal(refused(command), undefined);
  assert.match(refused(command), /has to agree/);

  stop();
  const last = refused(command);
  stop();
  prompt(phraseIn(last));
  assert.match(refused(command, {}, { cwd: other }), /has to agree/, 'a permission belongs to one folder');
  stop();
  assert.match(refused(command), /has to agree/, 'a permission ends with the turn');
});

both('a permission is not used more often when many commands ask at the same moment', async (t, harness) => {
  const { refused, prompt, stop, work, env } = sessionIn(t, harness);
  const command = 'gh issue close 12';
  const card = refused(command);
  stop();
  prompt(phraseIn(card));
  const event = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: work.root, tool_name: 'Bash', tool_input: { command }, tool_use_id: 'u1', model: MODEL.codex });
  const ask = () => new Promise((done) => {
    const hook = spawn(process.execPath, [HOOK, harness, '50'], { cwd: work.root, env: { ...env, COPILOT_PROJECT_DIR: work.root } });
    let said = '';
    hook.stdout.on('data', (data) => { said += data; });
    hook.on('close', () => done(/has to agree/.test(said)));
    hook.stdin.end(event);
  });
  const answers = await Promise.all(Array.from({ length: 12 }, ask));
  assert.equal(answers.filter((isRefused) => !isRefused).length, harness === 'codex' ? 2 : 1);
});

test('Codex: a shell that waits for input is not opened, because nobody checks what is typed there', (t) => {
  const { refused } = sessionIn(t, 'codex');
  for (const command of ['bash', 'bash --norc', 'cat x || sh -l', 'python3', 'node -i', 'python3 -i x.py', 'powershell -NoProfile', 'sudo bash', 'tmux new -s a', 'screen', "bash -c 'bash'", ...OPEN]) assert.match(refused(command) ?? '', /waits for commands/, command);
  for (const command of ['bash -lc "ls"', 'bash x.sh', 'bash <<E\nls\nE', 'echo ls | sh', 'python3 - <<E\n1\nE', 'python3 -m pytest', 'node --test', 'node -e 1', 'powershell -File x.ps1', 'tmux ls', 'npm test', ...CLOSED]) assert.equal(refused(command), undefined, command);
});

both('files that a command changed are reported once it has ended', (t, harness) => {
  const { refused, hook, fields, work, prompt } = sessionIn(t, harness);
  const after = (command, more) => fields(hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'u1', tool_input: { command }, ...more })).additionalContext ?? '';
  assert.equal(refused('make'), undefined);
  work.put('src/b.js', 'x');
  assert.match(after('make', { tool_response: 'done', tool_result: { text_result_for_llm: 'done' } }), /After the command `make`.*src\/b\.js \(new\)/);

  work.git('clean', '-fdq', 'src');
  assert.equal(refused('make'), undefined);
  // Codex says nothing until the command ends, Copilot that it still runs.
  if (harness === 'copilot') assert.equal(after('make', { tool_result: { text_result_for_llm: '<command with shellId: 1 is still running after 30 seconds>' } }), '');
  assert.equal(prompt('x'), '');
  work.put('src/c.js', 'x');
  assert.match(prompt('x'), /src\/c\.js \(new\)/);
});

both('a hook that breaks refuses risky tools and lets reading go on', (t, harness) => {
  const { raw, refused, work } = sessionIn(t, harness);
  // A file where the folder of the commands should be makes every record fail.
  writeFileSync(join(work.root, '.git', 'agentic', 'commands'), '');
  assert.match(refused('make'), /could not run, so this was stopped/);
  assert.equal(refused('ls'), undefined);
  // Without the project there is nothing to go by. Codex and Copilot would take an error code as a refusal.
  rmSync(join(work.root, '.git', 'agentic'), { recursive: true });
  writeFileSync(join(work.root, '.git', 'agentic'), '');
  assert.match(refused('make'), /could not run, so this was stopped/);
  assert.deepEqual([raw('PreToolUse', { tool_name: 'view', tool_input: { path: 'x' } })].map(({ status, answer }) => [status, answer]), [[0, null]]);
  assert.equal(raw('UserPromptSubmit', { prompt: 'x' }).status, 1);
});

both('aw belongs to the session it is called in, and changes nothing when nobody checks it', (t, harness) => {
  const it = sessionIn(t, harness, { begin: false });
  for (const args of ['new x', 'config set agents.coder.effort max', 'config publish', 'run documentation', 'runs end x']) {
    const { status, text } = it.aw(args, { input: 'x' });
    assert.equal(status, 1, args);
    assert.match(text, harness === 'codex' ? /do not run in this session of Codex.*\/hooks/ : /do not run in this session of GitHub Copilot.*copilot plugin list/, args);
  }
  assert.equal(it.aw('agents').status, 0);
  it.start();
  if (harness === 'codex') {
    assert.match(it.aw('config set agents.coder.effort max', { CODEX_SANDBOX_NETWORK_DISABLED: '1' }).text, /ran in the sandbox of Codex.*require_escalated/);
    assert.equal(it.aw('agents', { CODEX_SANDBOX_NETWORK_DISABLED: '1' }).status, 0);
  }
  assert.match(it.aw('config set agents.coder.effort max').text, /In force from the next message/);
  assert.equal(it.session().overrides.agents.coder.effort, 'max');
  // A session around it whose hooks do not run cannot be told from one inside of it.
  const unseen = it.aw('config set agents.coder.effort low', { CLAUDE_CODE_SESSION_ID: 'unseen' });
  assert.match(unseen.text, /do not run in this session of Claude Code.*\/plugin.*inside Claude Code and (Codex|GitHub Copilot) at once/);
  assert.equal(it.session().overrides.agents.coder.effort, 'max');
  // A Claude session around it is not meant. The one that was opened last is.
  it.session({ startedAt: 0 }, 'outer');
  it.aw('config set agents.coder.effort low', { CLAUDE_CODE_SESSION_ID: 'outer' });
  assert.equal(it.session().overrides.agents.coder.effort, 'low');
  assert.match(it.aw(`config set agents.orchestrator.effort max`).text, /The user changes the main session: type \/model and choose/);
});

test('a program inside a Claude session changes nothing there while its own hooks do not run', (t) => {
  const it = installed(t, settings('codex'));
  it.session({ harness: 'claude' });
  for (const { id, name } of [HARNESSES.codex, HARNESSES.copilot]) {
    const { status, text } = it.aw('config set agents.coder.effort max', { [id]: 'unseen' });
    assert.equal(status, 1);
    assert.match(text, new RegExp(`do not run in this session of ${name}`));
  }
  assert.deepEqual(it.session().overrides, {});
});

both('a session that is opened again is the inner one, although it started before the other', (t, harness) => {
  const it = sessionIn(t, harness);
  it.session({ startedAt: 1, openedAt: 1 });
  it.session({ startedAt: 2, openedAt: 2 }, 'outer');
  it.hook('SessionStart', { source: 'resume' });
  it.aw('config set agents.coder.effort max', { CLAUDE_CODE_SESSION_ID: 'outer' });
  assert.deepEqual([it.session().overrides.agents?.coder.effort, it.session(null, 'outer').overrides], ['max', {}]);
});

test('the files for each program name its own hook file and the same version', () => {
  const read = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
  const claude = read('.claude-plugin/plugin.json');
  const own = { codex: read('.codex-plugin/plugin.json'), copilot: read('.github/plugin/plugin.json') };
  for (const [harness, { hooks, ...rest }] of Object.entries(own)) {
    assert.deepEqual(rest, claude);
    assert.equal(join(hooks), join('hooks', `${harness}.json`));
  }
});

both('the commands in its hook file reach the hook', (t, harness) => {
  const it = sessionIn(t, harness);
  const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', `${harness}.json`), 'utf8'));
  assert.deepEqual(Object.keys(hooks).filter((event) => event !== 'PostToolUseFailure'), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  // The folder of a plugin can have a space in its name.
  const plugin = join(folder(t), 'the plugin');
  symlinkSync(ROOT, plugin, 'junction');
  const windows = process.platform === 'win32';
  for (const [event, [{ hooks: [handler] }]] of Object.entries(hooks)) {
    const command = harness === 'codex' ? handler[windows ? 'commandWindows' : 'command'] : handler[windows ? 'powershell' : 'bash'];
    const shell = windows && harness === 'copilot' ? 'powershell.exe' : true;
    const { status, stdout, stderr } = spawnSync(command, {
      shell, cwd: it.work.root, encoding: 'utf8', env: { ...it.env, PLUGIN_ROOT: plugin, CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PROJECT_DIR: '', COPILOT_PROJECT_DIR: it.work.root },
      input: JSON.stringify({ session_id: 's2', cwd: it.work.root, hook_event_name: event, source: 'startup', prompt: 'x', tool_name: 'Bash', tool_use_id: 'u', tool_input: { command: 'gh pr merge 3' } }),
    });
    assert.equal(status, 0, `${event}: ${stderr}`);
    if (event === 'SessionStart') assert.match(stdout, /You are the orchestrator/);
    if (event === 'PreToolUse') assert.match(stdout, /"permissionDecision":"deny"/);
  }
  const { timeout, timeoutSec = timeout, onFailure } = hooks.PreToolUse[0].hooks[0];
  assert.ok(timeoutSec > 50);
  if (harness === 'codex') assert.equal(onFailure, 'block');
});
