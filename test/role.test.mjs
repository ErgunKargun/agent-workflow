/** `aw run` for the programs that work with the hooks: Claude Code outside of a session of its own, and GitHub Copilot. What a run in Codex does is in items.test.mjs and aw.test.mjs. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { folder, onItem } from './support.mjs';

const PROGRAMS = {
  claude: {
    name: 'Claude Code', harness: 'codex', settings: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'high', maxTurns: 9 }, other: 'claude-sonnet-5-6',
    write: (path) => ['Write', { file_path: path, content: 'x' }], run: (command) => ['Bash', { command }], reason: (answer) => answer.permissionDecisionReason,
    plan: (does) => ({ claude: { does } }), as: (model, effort) => ({ claude: { models: { 'claude-opus-5-6': { as: model, effort } } } }),
  },
  copilot: {
    name: 'GitHub Copilot', harness: 'claude', settings: { provider: 'github', model: 'gemini-4-neon', effort: 'high', maxCredits: 50 }, other: 'gpt-5.6-sol',
    write: (path) => ['apply_patch', `*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch`], run: (command) => ['bash', { command }], reason: (answer) => answer.permissionDecisionReason,
    plan: (does) => ({ copilot: does }), as: (model, effort) => ({ copilot: { model, effort } }),
  },
};

/** A project on item 12 whose coder runs in this program. The session that hands out the work runs in another one. */
function project(t, program, does = {}, more = {}) {
  const { settings, harness, plan } = PROGRAMS[program];
  const record = join(folder(t), 'record.json');
  const it = onItem(t, { settings: { version: 1, agents: { coder: { ...settings, ...more } } }, plans: plan({ record, ...does }) });
  it.ok('start 12');
  it.session({ harness });
  return { ...it, seen: () => JSON.parse(readFileSync(record, 'utf8')), last: () => it.runs().sort((a, b) => a.startedAt - b.startedAt).at(-1) };
}

for (const [program, { name, settings, other, write, run, reason, plan, as }] of Object.entries(PROGRAMS)) {
  test(`${name}: a role runs as the settings say, with the hook of this plugin`, (t) => {
    const it = project(t, program, { uses: [write('src/new.js'), write('AGENTS.md'), run('git push origin master'), run('gh issue close 12'), run('aw run tester')] });
    const text = it.ok('run coder', { input: 'Change the address.' });
    const { args, run: mark, answers, told, cwd } = it.seen();
    const value = (flag) => args[args.indexOf(flag) + 1];
    assert.equal(value('--model'), settings.model);
    assert.ok(args.includes('high'));
    assert.equal(cwd, it.work.root);
    assert.ok(existsSync(join(cwd, value('--plugin-dir'), 'scripts', 'hook.mjs')));
    const { id, role, model, effort, problem, tokens, work } = it.last();
    assert.equal(mark, `coder ${id}`);
    assert.match(id, new RegExp(`^${program}-`));
    assert.deepEqual({ role, model, effort, problem, tokens, work }, { role: 'coder', model: settings.model, effort: 'high', problem: null, tokens: program === 'claude' ? { in: 15, cached: 40, out: 7 } : { in: 10, cached: 40, out: 7 }, work: 12 });
    assert.match(text, new RegExp(`coder: ${settings.model}, high, 1 min, 1\\d tokens in, 40 from the cache, 7 out${program === 'copilot' ? ', 1\\.5 AI credits' : ''}`));
    const [allowed, ...refused] = answers;
    assert.equal(reason(allowed), undefined);
    for (const [i, expected] of [/coder role cannot change AGENTS\.md/, /Nothing is pushed directly to master/, /nobody can ask them while the role works\. Say in your report that you need it\./, /Only the orchestrator runs this command/].entries()) assert.match(reason(refused[i]), expected);
    assert.deepEqual(told, []);
    assert.deepEqual(readdirSync(join(it.work.root, '.git', 'agentic', 'started')), []);
  });

  test(`${name}: a role that leaves files it may not write is sent back twice, then its result is not used`, (t) => {
    const it = project(t, program, { leaves: { 'AGENTS.md': 'x' } });
    it.fails('run coder', /result of the coder role cannot be used: Files changed that the role may not write: AGENTS\.md \(new\)/, { input: 'x' });
    assert.deepEqual(it.seen().told.map((text) => /files changed that you may not write: AGENTS\.md/.test(text)), [true, true]);
    assert.equal(it.last().problem.match(/AGENTS\.md/g).length, 1);
  });

  test(`${name}: without the hook at its end, with another model or with another effort the result is not used`, (t) => {
    const unseen = project(t, program, { unseen: true });
    unseen.fails('run coder', /hooks of agent-workflow did not see it end/, { input: 'x' });
    assert.ok(unseen.last().endedAt);
    for (const [model, effort, expected] of [[other, 'high', new RegExp(other.replaceAll('.', '\\.'))], [settings.model, 'low', /low/]]) {
      const changed = as(model, effort)[program];
      const it = project(t, program);
      it.fails('run coder', expected, { input: 'x', [`FAKE_${program.toUpperCase()}`]: JSON.stringify(changed) });
      assert.match(it.last().problem, /asked for|should run with/);
    }
  });
}

test('a Claude role is left to the Agent tool only in a session of Claude Code', (t) => {
  const it = project(t, 'claude');
  it.session({ harness: 'claude' });
  it.fails('run coder', /Agent tool of Claude Code starts it/, { input: 'x' });
  it.session({ harness: undefined });
  it.fails('run coder', /Agent tool of Claude Code starts it/, { input: 'x' });
  it.session({ harness: 'copilot' });
  assert.match(it.ok('run coder', { input: 'x' }), /^ok\n/);
});

test('Claude Code gets the text of the role as an agent and only connectors the settings name', (t) => {
  const it = project(t, 'claude');
  it.ok('run coder', { input: 'Change the address.' });
  const { args, prompt, agents } = it.seen();
  assert.equal(prompt, 'Change the address.');
  assert.match(agents.coder.prompt, /^You are one role[^]*## Where you may write/);
  assert.deepEqual([agents.coder.model, agents.coder.effort, agents.coder.maxTurns], ['claude-opus-5-6', 'high', 9]);
  assert.ok(agents.coder.tools.includes('TaskStop'));
  for (const flag of ['--strict-mcp-config', '--agent', 'auto']) assert.ok(args.includes(flag), flag);
  const connected = project(t, 'claude', {}, { tools: ['Read', 'mcp__docs__search'] });
  connected.ok('run coder', { input: 'x' });
  assert.ok(!connected.seen().args.includes('--strict-mcp-config'));
});

test('Copilot gets the text of the role with its task, its limit and nobody to ask', (t) => {
  const it = project(t, 'copilot');
  const text = it.ok('run coder', { input: 'Change the address.', COPILOT_PROVIDER_BASE_URL: 'http://127.0.0.1:1', COPILOT_PROVIDER_API_KEY: 'x', COPILOT_ALLOW_ALL: 'true', COPILOT_MODEL: 'auto' });
  const { args, input, variables } = it.seen();
  assert.match(input, /^You are one role[^]*## Where you may write[^]*## Your task\n\nChange the address\.$/);
  assert.equal(args[args.indexOf('--max-ai-credits') + 1], '50');
  for (const flag of ['--assisted-approval', '--no-ask-user', '--disable-builtin-mcps']) assert.ok(args.includes(flag), flag);
  for (const flag of args) assert.doesNotMatch(flag, /allow-all|yolo/);
  assert.deepEqual(variables.filter((name) => /^COPILOT_(PROVIDER|ALLOW|MODEL)/.test(name)), []);
  // The stand-ins for the repositories of the skills are missing, which is no reason to stop.
  assert.match(text, /^the report\n[^]*It worked without these skills: superpowers \(.+\), ponytail \(/);
});

test('what Copilot says about its limit, its provider or an error makes the result unusable', (t) => {
  for (const [plan, expected] of [
    [{ credits: 45 }, /limit of 50 AI credits was used up \(45\).*maxCredits/],
    [{ provider: { id: 'm365', kind: 'loki', label: 'Microsoft 365' } }, /another provider than GitHub Copilot: Microsoft 365/],
    // A provider the user set up has neither a name nor credits there.
    [{ provider: null, creditsStatus: 'unavailable' }, /cannot be read whether GitHub Copilot or another provider/],
    [{ provider: null, creditsStatus: 'partial' }, /cannot be read whether GitHub Copilot or another provider/],
    [{ usageFile: '' }, /cannot be read whether GitHub Copilot or another provider/],
    [{ usageFile: '{"modelMetrics":' }, /cannot be read whether GitHub Copilot or another provider/],
    [{ error: 'You have no quota left.' }, /did not run in GitHub Copilot: You have no quota left\./],
    [{ exit: 2 }, /did not run in GitHub Copilot: code 2/],
    [{ warning: 'Warning: gemini-4-neon does not support the reasoning effort "high"; using its default.' }, /asked for high, the effort that ran: Warning: .*using its default/],
  ]) {
    const it = project(t, 'copilot', plan);
    it.fails('run coder', expected, { input: 'x' });
    assert.ok(it.last().endedAt);
  }
  assert.match(project(t, 'copilot', { provider: null }).ok('run coder', { input: 'x' }), /^the report/);
});

test('the documentation is checked and committed for a role in any program', (t) => {
  const it = project(t, 'claude', { files: { 'docs/b.md': 'text\n' } });
  it.session({ overrides: { agents: { documentation: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'high' } } } });
  assert.match(it.ok('run documentation', { input: 'x' }), /Checked and committed: docs\/b\.md/);
  assert.match(it.work.git('log', '-1', '--format=%s'), /docs/);
});

test('documentation that may write nothing only reports, in any program and before the item has a branch', (t) => {
  for (const settings of [{ provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' }, { provider: 'github', model: 'gemini-4-neon', effort: 'high' }]) {
    const it = onItem(t, { settings: { version: 1, agents: { documentation: { ...settings, write: [], approval: [] } } } });
    it.session({ harness: 'codex' });
    const text = it.ok('run documentation', { input: 'x' });
    assert.doesNotMatch(text, /committed/);
    assert.equal(it.runs()[0].problem, null);
  }
});

test('a session that says it is a role but has no such run may do nothing', (t) => {
  const it = project(t, 'claude');
  const asked = (AW_RUN, tool_name = 'Read') => it.hook('PreToolUse', { tool_name, tool_input: { file_path: 'src/a.js', command: 'ls' }, model: 'claude-opus-5-6', effort: { level: 'high' } }, { env: { AW_RUN, AW_SESSION_ID: 's1' } });
  assert.match(asked('coder claude-none').hookSpecificOutput.permissionDecisionReason, /no record of this run of the coder role/);
  for (const tool of ['Read', 'Bash', 'Write']) assert.match(asked('nonsense', tool).hookSpecificOutput.permissionDecisionReason, /not certain which role/, tool);
  it.ok('run coder', { input: 'x' });
  assert.match(asked(`tester ${it.last().id}`).hookSpecificOutput.permissionDecisionReason, /no record of this run of the tester role/);
});

test('a role of its own gets no text of the orchestrator and uses the temporary settings of the session that started it', (t) => {
  const it = project(t, 'copilot', { uses: [['bash', { command: 'ls' }]] });
  it.session({ overrides: { agents: { coder: { effort: 'max' } } } });
  it.ok('run coder', { input: 'x' });
  assert.deepEqual([it.last().effort, it.seen().answers], ['max', [{}]]);
  const env = { AW_RUN: `coder ${it.last().id}`, AW_SESSION_ID: 's1' };
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PostToolUse']) assert.equal(it.hook(event, { source: 'startup', prompt: 'x', tool_name: 'Bash' }, { env }), null, event);
});
