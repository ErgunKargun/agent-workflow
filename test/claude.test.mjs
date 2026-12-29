import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claudeProblems, runClaude } from '../scripts/claude.mjs';
import { alive, folder, useStandIns, waitFor } from './support.mjs';

const MODEL = 'claude-opus-5-6';
/** Lets this process find a stand-in for Claude Code. */
function fake(t, plan) {
  const home = folder(t);
  useStandIns(t, { claude: plan(home) });
  return home;
}
const ask = (cwd, change = {}) => runClaude({ prompt: 'Task: "measure" & leave', model: MODEL, effort: 'max', cwd, timeoutMs: 20_000, ...change });

test('returns the answer, the calls of the session itself, what was refused and the used tokens', async (t) => {
  const uses = [['Read', { file_path: 'a' }], ['Bash', { command: 'ls' }, 'toolu_1']];
  const denied = [['Bash', { command: 'git push' }], ['Task', { subagent_type: 'coder' }]];
  const home = fake(t, (f) => ({ does: { record: join(f, 'record.json'), says: 'the report', uses, denied } }));
  assert.deepEqual(await ask(home, { args: ['--agent', 'analyst'] }), {
    text: 'the report', calls: [{ name: 'Read', input: { file_path: 'a' } }], tokens: { in: 15, cached: 40, out: 7 },
    denied: [{ name: 'Bash', input: { command: 'git push' } }, { name: 'Agent', input: { subagent_type: 'coder' } }], problem: null,
  });
  const { args, prompt, variables } = JSON.parse(readFileSync(join(home, 'record.json'), 'utf8'));
  const value = (name) => args[args.indexOf(name) + 1];
  assert.equal(prompt, 'Task: "measure" & leave');
  assert.deepEqual([value('--model'), value('--effort'), value('--agent')], [MODEL, 'max', 'analyst']);
  assert.ok(args.includes('-p') && variables.includes('CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK'));
});

test('ends the session at the tools it is given, and what was stopped there was not refused', async (t) => {
  const uses = [['Read', { file_path: 'a' }], ['Agent', { subagent_type: 'coder' }], ['Bash', { command: 'ls' }]];
  const home = fake(t, () => ({ does: { uses, denied: [['Task', { subagent_type: 'coder' }], ['Bash', { command: 'git push' }]] } }));
  const { calls, denied, problem } = await ask(home, { until: 'Agent|AskUserQuestion' });
  assert.deepEqual(calls.map(({ name }) => name), ['Read', 'Agent']);
  assert.deepEqual(denied, [{ name: 'Bash', input: { command: 'git push' } }]);
  assert.equal(problem, null);
});

test('an answer is worth nothing when the run failed or another model or effort gave it', async (t) => {
  for (const [real, does, expected] of [
    [{ error: 'usage limit reached' }, {}, /did not run: usage limit reached$/],
    [{ error: 'max turns', exit: 0 }, {}, /did not run: max turns$/],
    [{ exit: 3 }, {}, /did not run/],
    [{}, { silent: true }, /did not run: code 0$/],
    [{ as: 'claude-opus-4-8' }, {}, /model that answered: claude-opus-4-8$/],
    [{ effort: 'low' }, {}, /effort that ran: low$/],
  ]) assert.match((await ask(fake(t, () => ({ models: { [MODEL]: real }, does })))).problem, expected);
});

test('no run is paid for with a key', async (t) => {
  const keys = { ANTHROPIC_API_KEY: 'k', anthropic_auth_token: 't' };
  const home = fake(t, (f) => ({ log: join(f, 'asked.log') }));
  assert.equal((await ask(home, { env: { ...process.env, ...keys } })).problem, null);
  assert.equal(readFileSync(join(home, 'asked.log'), 'utf8'), '[[null,""],[null,""]]\n');
  const paid = fake(t, (f) => ({ login: { authMethod: 'api_key_helper', apiKeySource: 'apiKeyHelper' }, log: join(f, 'asked.log') }));
  const { text, tokens, problem } = await ask(paid);
  assert.match(problem, /way that costs money.*apiKeyHelper/);
  assert.deepEqual([text, tokens, existsSync(join(paid, 'asked.log'))], ['', null, false]);
  // One reason for all models is told once.
  assert.deepEqual(await claudeProblems([{ model: MODEL, effort: 'max' }, { model: MODEL, effort: 'high' }]), [problem]);
});

test('tokens that are not reported stay unknown', async (t) => {
  for (const usage of [{}, { input_tokens: 10 }, { output_tokens: 7 }]) assert.equal((await ask(fake(t, () => ({ does: { usage } })))).tokens, null);
});

test('when the time is over the session ends', async (t) => {
  const home = fake(t, (f) => ({ does: { hang: join(f, 'pid') } }));
  assert.match((await ask(home, { timeoutMs: 1_500 })).problem, /no answer in 1\.5 seconds$/);
  await waitFor(() => !alive(readFileSync(join(home, 'pid'), 'utf8')));
});
