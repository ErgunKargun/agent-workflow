/**
 * Stands in for the GitHub Copilot CLI in tests. FAKE_COPILOT holds { model, effort, warning, error, exit, provider, credits, says, record, uses, leaves, unseen, hang }:
 * the model and the effort that really run, what the end of the session says about them, and what the role does. `uses` lists its calls as [tool, input],
 * `leaves` files it writes behind the back of the hook, `unseen` ends the session without the last hook.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { askHook } from './fake-session.mjs';

const plan = JSON.parse(process.env.FAKE_COPILOT);
const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const tell = (type, data) => console.log(JSON.stringify({ type, data }));
if (args[0] === '--version') {
  console.log('GitHub Copilot CLI 1.0.129.');
  process.exit(0);
}
const input = readFileSync(0, 'utf8');
const [model, effort] = [plan.model ?? value('--model'), plan.effort ?? value('--reasoning-effort')];
const session = randomUUID();
const own = join(process.env.COPILOT_HOME ?? plan.home ?? '.', 'session-state', session);
const start = { selectedModel: model, reasoningEffort: effort };
mkdirSync(own, { recursive: true });
writeFileSync(join(own, 'events.jsonl'), `${JSON.stringify({ type: 'session.start', data: start })}\n`);
const ask = (hook_event_name, more) => askHook(value('--plugin-dir'), ['copilot'], { hook_event_name, session_id: session, ...more });

tell('session.start', start);
if (plan.warning) console.error(plan.warning);
tell('model.call_start', { model });
const answers = (plan.uses ?? []).map(([tool_name, tool_input]) => ask('PreToolUse', { tool_name, tool_input }));
for (const [path, text] of Object.entries(plan.leaves ?? {})) writeFileSync(path, text);
const told = [];
for (let i = 0; i < 4 && !plan.unseen; i++) {
  const { decision, reason } = ask('Stop');
  if (decision !== 'block') break;
  told.push(reason);
}
if (plan.record) writeFileSync(plan.record, JSON.stringify({ args, input, cwd: process.cwd(), variables: Object.keys(process.env), run: process.env.AW_RUN, answers, told }));
if (plan.hang) setInterval(() => {}, 1000);
else {
  if (plan.error) tell('session.error', { message: plan.error });
  else tell('assistant.message', { content: plan.says ?? 'the report' });
  tell('assistant.message', { content: '', toolRequests: [] });
  const usage = { inputTokens: 50, outputTokens: 7, cacheReadTokens: 40 };
  // The form of Copilot 1.0.129: `provider` is null when it is not known, and only GitHub reports credits.
  const { provider = { id: 'github', kind: 'copilot', label: 'GitHub Copilot' }, creditsStatus = 'complete', usageFile = JSON.stringify({ totalNanoAiu: (plan.credits ?? 1.5) * 1e9, aiCreditsStatus: creditsStatus, modelMetrics: { [model]: { usage } }, providerModelMetrics: [{ provider, modelId: model }] }) } = plan;
  if (usageFile) writeFileSync(value('--usage-output-file'), usageFile);
  process.exitCode = plan.exit ?? (plan.error ? 1 : 0);
}
