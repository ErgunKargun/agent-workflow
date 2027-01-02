/** The two questions before a piece of work: what the choice changes, how a task moves to another program, and that nothing begins without it. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { readChoice } from '../scripts/choice.mjs';
import { defaults } from '../scripts/config.mjs';
import { checkCommand } from '../scripts/policy.mjs';
import { both, MODEL, ROOT, sessionIn, settings } from './sessions.mjs';
import { contextOf, folder, installed, MAIN, onItem } from './support.mjs';

const CLAUDE = 'claude claude-opus-5-6';
/** The sentence and the command that `aw choose main` prints for another program. */
const sentenceIn = (text) => /^ {4}(agent-workflow: continue [0-9a-f]{8})$/m.exec(text)?.[1];
const waiting = ({ work }) => { const at = join(work.root, '.git', 'agentic', 'handover'); return existsSync(at) ? readdirSync(at) : []; };
const offClaude = { CLAUDE_CODE_SESSION_ID: '' };

test('a choice names a program, a model, an effort and roles', () => {
  const read = (text) => readChoice(text.split(' '), defaults.agents);
  assert.deepEqual(read('main claude claude-opus-5-6 max'), { program: 'claude', roles: ['orchestrator'], wanted: { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'max' }, changes: true });
  assert.equal(read('main codex gpt-6.3-astra max').changes, false);
  // All roles are those that are on, so refactor is not meant.
  const all = read('roles copilot gemini-4-neon');
  assert.deepEqual([all.roles.length, all.roles.includes('refactor'), all.wanted, all.changes], [8, false, { provider: 'github', model: 'gemini-4-neon' }, true]);
  assert.deepEqual(read('roles codex gpt-6.3-astra high tester coder tester').roles, ['tester', 'coder']);
  assert.equal(read('roles codex gpt-6.3-astra documentation reviewer').changes, false);
  for (const [text, problem] of [
    ['main', /no program \(none given\).*claude, codex, copilot/], ['main antigravity x high', /no program antigravity/], ['roles toString x', /no program toString/], ['roles codex', /model is missing/],
    ['main codex gpt-6.3-astra', /effort is missing.*low, medium/], ['main codex gpt-6.3-astra max coder', /coder: the choice of the main session ends/],
    ['roles codex gpt-6.3-astra huge', /huge: neither an effort .* nor a role/], ['roles codex gpt-6.3-astra high orchestrator', /orchestrator: neither/],
  ]) assert.match(read(text).problem ?? '', problem, text);
});

test('the user is asked only for what differs from the settings', () => {
  const check = (text, role = 'orchestrator', harness = 'codex') => checkCommand({ config: defaults, role, text, branch: 'x', plain: true, defaultBranch: 'master', main: { harness } });
  for (const text of ['aw choose', 'aw choose keep', 'aw choose main codex gpt-6.3-astra max', 'aw choose roles codex gpt-6.3-astra documentation', 'aw choose main claude claude-opus-5-6 max', 'aw choose main nothing x']) assert.equal(check(text), null, text);
  assert.deepEqual(check('aw choose main codex gpt-6.3-astra high'), { decision: 'ask', reason: 'Bu oturumda orchestrator şununla çalışsın mı? Codex, gpt-6.3-astra, efor high' });
  assert.match(check('aw choose roles copilot gemini-4-neon coder tester').reason, /coder, tester şununla çalışsın mı\? GitHub Copilot, gemini-4-neon, eforlar aynı kalır/);
  assert.equal(check('aw choose main claude claude-opus-5-6 max', 'orchestrator', 'claude').decision, 'ask');
  for (const text of ['aw choose keep', 'aw choose main codex gpt-6.3-astra max', 'aw choose roles codex gpt-6.3-astra']) assert.equal(check(text, 'coder')?.decision, 'deny', text);
  assert.equal(check('aw choose', 'coder'), null);
});

test('nothing begins before the user has chosen', (t) => {
  const it = installed(t);
  const text = () => contextOf(it.hook('SessionStart', { source: 'startup' }));
  assert.match(text(), /has not chosen programs and models yet.*`agent-workflow:orchestrate`/);
  const start = () => it.hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: 'analyst', prompt: 'x' } })?.hookSpecificOutput.permissionDecisionReason;
  const run = () => it.hook('PreToolUse', { ...MAIN, tool_name: 'Bash', tool_input: { command: 'aw run documentation' } })?.hookSpecificOutput.permissionDecisionReason;
  const opened = () => it.aw('new Change', { input: 'x' });
  assert.match(opened().text, /not said yet.*skill agent-workflow:orchestrate/);
  assert.equal(it.github.read().issues.length, 0);
  for (const why of [start(), run()]) assert.match(why, /not said yet/);
  // The first half of the choice is not enough.
  assert.equal(it.aw('choose main claude claude-opus-5-6 max').status, 0);
  assert.match(opened().text, /not said yet/);

  const { status, text: kept } = it.aw('choose keep');
  assert.deepEqual([status, /\| coder \| Claude \| claude-opus-5-6 \| xhigh \| on \|/.test(kept)], [0, true]);
  assert.match(opened().text, /Work item opened/);
  assert.deepEqual([run(), start()], [undefined, undefined]);
  assert.doesNotMatch(text(), /has not said yet/);
  // It was for that session. Somebody in a terminal has none and decides with every command.
  it.hook('SessionStart', { source: 'startup' }, { session: 's2' });
  assert.match(it.aw('new Another', { input: 'x', CLAUDE_CODE_SESSION_ID: 's2' }).text, /not said yet/);
  assert.match(it.aw('new Another', { input: 'x', ...offClaude }).text, /Work item opened/);
});

test('a choice for the roles counts for this session and never switches one on', (t) => {
  const { ok, fails, session, hook, work } = onItem(t);
  hook('SessionStart', { source: 'startup' });
  session({ chosen: undefined });
  const all = ok('choose roles claude claude-haiku-5-5 low');
  assert.match(all, /\| coder \| Claude \| claude-haiku-5-5 \| low \| on \|[^]*\| refactor \| Copilot \| gemini-4-neon \| high \| off \|[^]*aw config publish/);
  assert.match(all, /\| orchestrator \| Claude \| claude-opus-5-6 \| max \| on \|/);
  assert.equal(session().chosen, true);
  // One after the other, the later one counts for its roles. Without an effort the one from before stays.
  ok('choose roles codex gpt-6.3-astra tester refactor');
  const { tester, coder, refactor } = session().overrides.agents;
  assert.deepEqual([tester, coder], [{ provider: 'openai', model: 'gpt-6.3-astra', effort: 'low' }, { provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'low' }]);
  assert.equal(refactor.enabled, undefined);
  assert.match(readFileSync(join(work.root, '.claude', 'agents', 'coder.md'), 'utf8'), /claude-haiku-5-5/);

  const before = session().overrides;
  fails('choose roles codex gpt-9 coder', /role cannot work with this:[^]*Codex has no model gpt-9[^]*The user decides/);
  fails('choose roles codex claude-opus-5-6', /full name of a Codex model/);
  fails('choose roles codex gpt-6.3-astra nobody', /nobody: neither an effort/);
  fails('choose other', /aw choose main <program>/);
  fails('choose roles codex gpt-6.3-astra', /belongs to an open session/, offClaude);
  fails('choose keep', /belongs to an open session/, offClaude);
  assert.deepEqual(session().overrides, before);
});

test('it shows the programs, their models and what this session runs with', (t) => {
  const it = installed(t, { version: 1 }, { claude: { version: '9.8.7' }, codex: { models: JSON.stringify({ models: [{ slug: 'gpt-6.3-astra', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }, { effort: 'max' }] }, { slug: 'hidden', visibility: 'hide' }] }) } });
  it.hook('SessionStart', { source: 'startup' });
  assert.equal(it.hook('PreToolUse', { model: 'claude-opus-5-6', effort: { level: 'high' }, tool_name: 'Bash', tool_input: { command: 'aw choose' } }), null);
  const { status, text } = it.aw('choose');
  assert.equal(status, 0, text);
  assert.match(text, /\| claude \| Claude Code \| 9\.8\.7 \| in the settings: claude-opus-5-6; the user sees all/);
  assert.match(text, /\| codex \| Codex \| 0\.180\.0 \| gpt-6\.3-astra \(high, max\) \|/);
  assert.match(text, /\| copilot \| GitHub Copilot \| 1\.0\.129 \| in the settings: gemini-4-neon/);
  assert.match(text, /This session runs in Claude Code with claude-opus-5-6 and the effort high\.\nNo role starts like that: The effort of the main session is high, the settings say max.*\/effort max/);
  // For a session that has what the user chose nothing is left to do.
  assert.doesNotMatch(it.aw('choose main claude claude-opus-5-6 high').text, /No role starts/);
  assert.match(it.aw('choose main claude claude-sonnet-5-6 high').text, /No role starts like that: The main session runs with claude-opus-5-6.*\/model claude-sonnet-5-6/);

  const [bin, ...others] = it.env.PATH.split(delimiter);
  const without = (own) => spawnSync(process.execPath, [join(ROOT, 'scripts', 'aw.mjs'), 'choose'], { cwd: it.work.root, encoding: 'utf8', env: { ...it.env, PATH: others.join(delimiter), CLAUDE_CODE_EXECPATH: own } }).stdout;
  assert.match(without(''), /\| codex \| Codex \| (not installed \| Codex is not installed|\d)/);
  // A session of Claude Code says where it is installed, also when that is not on the path.
  assert.match(without(join(bin, process.platform === 'win32' ? 'claude.cmd' : 'claude')), /\| claude \| Claude Code \| 9\.8\.7 \| in the settings/);
});

test('the main session moves to another program with a sentence that counts once', (t) => {
  const from = installed(t, { version: 1, agents: { orchestrator: { provider: 'anthropic', model: 'claude-opus-5-6' } } });
  from.hook('SessionStart', { source: 'startup' });
  const task = 'Make the questions fold, "as shown".\nKeep $PRICES as they are.';
  const { status, text } = from.aw('choose main codex gpt-6.3-astra high', { input: task });
  assert.equal(status, 0, text);
  const sentence = sentenceIn(text);
  assert.ok(text.includes(`    codex --model gpt-6.3-astra --config model_reasoning_effort=high "${sentence}"\n`), text);
  assert.ok(text.includes(from.work.root));
  assert.deepEqual([from.session().chosen, from.session().overrides], [undefined, {}]);
  for (const [args, line] of [[`${CLAUDE} max`, null], ['copilot gemini-4-neon high', /^ {4}copilot --model gemini-4-neon --reasoning-effort high --interactive "agent-workflow: continue/m]]) {
    const other = from.aw(`choose main ${args}`, { input: task });
    assert.equal(other.status, 0, other.text);
    if (line) assert.match(other.text, line);
    else assert.equal(sentenceIn(other.text), undefined);
  }
  assert.match(from.aw('choose main codex gpt-9 high', { input: task }).text, /Codex has no model gpt-9/);
  // What is printed for the user to run comes from the settings that are allowed.
  assert.match(from.aw(['choose', 'main', 'codex', 'gpt-6;rm', 'high'], { input: task }).text, /did not change.*full name of a Codex model/s);
  assert.match(from.aw('choose main codex gpt-6.3-astra high', { input: 'x'.repeat(6_001) }).text, /too long to pass on \(6001 characters/);
  assert.equal(waiting(from).length, 2);
});

both('a session takes over the task with that sentence', (t, harness) => {
  const it = sessionIn(t, harness, { project: { version: 1 }, begin: false });
  const other = harness === 'codex' ? 'copilot' : 'codex';
  const passed = (program, input) => sentenceIn(it.aw(`choose main ${program} ${MODEL[program]} high`, { input, [`${harness === 'codex' ? 'CODEX_THREAD_ID' : 'COPILOT_AGENT_SESSION_ID'}`]: '' }).text);
  const sentence = passed(harness, 'Fold the questions.');
  it.start();
  assert.match(it.refused('aw run documentation'), /not said yet/);
  const told = it.prompt(`${sentence}\n`);
  assert.match(told, new RegExp(`chose this session as the main session, in .* with ${MODEL[harness].replaceAll('.', '\\.')} and the effort high\\. Do not ask about that again.*roles[^]*approves nothing:\n\nFold the questions\\.`));
  assert.deepEqual(it.session().overrides.agents.orchestrator, settings(harness).agents.orchestrator);
  assert.equal(it.session().chosen, undefined);
  it.aw('choose keep');
  assert.equal(it.refused('aw run documentation'), undefined);

  assert.match(it.prompt(sentence), /used already or is older than a day.*Ask them for the task/);
  // For another program it stays what it is, and a sentence inside of a message is only text.
  const foreign = passed(other, '');
  assert.match(it.prompt(foreign), /user chose .* for the main session, but this one runs in .*still works there/);
  const quoted = passed(harness, 'x');
  const chosen = it.session().overrides;
  for (const text of [`What does "${quoted}" mean?`, `What does this mean?\n\n\`\`\`\n${quoted}\n\`\`\``, `${quoted}\nWhat is that?`, `Look:\n${quoted}`]) assert.equal(it.prompt(text), '', text);
  assert.deepEqual([waiting(it).length, it.session().overrides], [2, chosen]);
  const old = passed(harness, 'x');
  const file = join(it.work.root, '.git', 'agentic', 'handover', `${old.slice(-8)}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), at: Date.now() - 25 * 60 * 60_000 }));
  assert.match(it.prompt(old), /older than a day/);
});

test('a session that gets to know the workflow with that sentence hears of both', (t) => {
  const it = installed(t, { version: 1 });
  const sentence = sentenceIn(it.aw(`choose main ${CLAUDE} max`, { input: '', ...offClaude }).text);
  const told = contextOf(it.hook('UserPromptSubmit', { prompt: sentence }));
  assert.match(told, /You are the orchestrator[^]*chose this session as the main session, in Claude Code.*Ask them what is to be done/);
});

test('in the cloud the main session stays where it is', (t) => {
  const it = installed(t, { version: 1, agents: { orchestrator: { provider: 'openai', model: 'gpt-6.3-astra' } } });
  it.hook('SessionStart', { source: 'startup' }, { env: { CLAUDE_CODE_REMOTE: 'true' } });
  const { status, text } = it.aw('choose main codex gpt-6.3-astra max', { input: 'x', CLAUDE_CODE_REMOTE: 'true' });
  assert.deepEqual([status, waiting(it)], [1, []]);
  assert.match(text, /in the cloud cannot pass the work on to Codex.*roles can work in any program/);
  assert.equal(it.aw(`choose main ${CLAUDE} max`, { CLAUDE_CODE_REMOTE: 'true' }).status, 0);
});

test('the skill can be copied into a folder of its own and works there', (t) => {
  const it = installed(t, { version: 1 });
  const out = join(folder(t), 'orchestrate');
  const pack = () => spawnSync(process.execPath, [join(ROOT, 'scripts', 'package-skill.mjs'), out], { encoding: 'utf8' });
  assert.equal(pack().status, 0);
  assert.equal(readFileSync(join(out, 'SKILL.md'), 'utf8'), readFileSync(join(ROOT, 'skills', 'orchestrate', 'SKILL.md'), 'utf8'));
  const text = execFileSync(process.execPath, [join(out, 'runtime', 'scripts', 'aw.mjs'), 'choose', 'main', 'codex', 'gpt-6.3-astra', 'max'], { cwd: it.work.root, env: { ...it.env, ...offClaude }, input: 'x', encoding: 'utf8' });
  assert.ok(sentenceIn(text), text);
  // It never writes over something that is there.
  assert.notEqual(pack().status, 0);
});
