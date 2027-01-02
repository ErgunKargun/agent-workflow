/** Stands in for the Codex CLI in tests. FAKE_CODEX holds { login, slow, models, events, exit, stderr, write, hang, record }. */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const plan = JSON.parse(process.env.FAKE_CODEX);
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.180.0');
  process.exit(0);
}
if (args[0] === 'login') {
  if (plan.slow) await new Promise((resolve) => setTimeout(resolve, plan.slow));
  console.error(plan.login ?? 'Logged in using ChatGPT');
  process.exit(plan.login?.startsWith('Not') ? 1 : 0);
}
if (args[0] === 'debug') {
  console.log(plan.models ?? JSON.stringify({ models: [
    { slug: 'gpt-6.3-astra', visibility: 'list', supported_reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'max'].map((effort) => ({ effort })) },
    { slug: 'hidden-model', visibility: 'hide', supported_reasoning_levels: [] },
  ] }));
  process.exit(0);
}
const input = readFileSync(0, 'utf8');
if (plan.record) writeFileSync(plan.record, JSON.stringify({ args, input, cwd: process.cwd(), keys: Object.keys(process.env).filter((name) => /API_KEY/.test(name)) }));
if (plan.write) writeFileSync(plan.write, 'written by the role\n');
if (plan.hang) {
  // A program started by the role must not survive it.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  writeFileSync(plan.hang, String(child.pid));
  setInterval(() => {}, 1000);
} else {
  for (const event of plan.events ?? [
    { type: 'thread.started', thread_id: 't' }, { type: 'turn.started' },
    { type: 'item.completed', item: { id: '0', type: 'error', message: 'some warning', severity: 'warning' } },
    { type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'first thought' } },
    { type: 'item.completed', item: { id: '2', type: 'agent_message', text: 'the report' } },
    { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3, reasoning_output_tokens: 1 } },
  ]) console.log(JSON.stringify(event));
  if (plan.stderr) console.error(plan.stderr);
  process.exitCode = plan.exit ?? 0;
}
