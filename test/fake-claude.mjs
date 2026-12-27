/**
 * Stands in for Claude Code in tests. FAKE_CLAUDE holds { version, plugins, pluginsFail, models: { name: { as, effort, error } } }.
 * `does` is what a run leaves: { files, commit, uses, says, denied, record }, where `uses` lists the calls it makes and `denied` those that were refused.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const plan = JSON.parse(process.env.FAKE_CLAUDE);
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
const tell = (event) => console.log(JSON.stringify(event));
if (args[0] === '--version') console.log(`${plan.version ?? '2.1.358'} (Claude Code)`);
else if (args.join(' ') === 'plugin list --json') {
  if (plan.pluginsFail) process.exitCode = 1;
  console.log(JSON.stringify(plan.plugins ?? []));
} else {
  const { as, effort, error } = plan.models?.[value('--model')] ?? {};
  const { files = {}, commit, uses = [], says = 'ok', denied = [], record } = plan.does ?? {};
  const { hooks } = JSON.parse(readFileSync(value('--settings'), 'utf8'));
  /** Runs the hooks of an event as Claude Code does and returns whether one of them ends the session. */
  const fire = (event, tool) => (hooks[event] ?? []).filter(({ matcher }) => !tool || new RegExp(`^(${matcher})$`).test(tool)).some(({ hooks: [hook] }) => {
    const { stdout } = spawnSync(hook.command, hook.args, { encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, model: as ?? value('--model'), effort: { level: effort ?? value('--effort') } }) });
    return stdout.trim() !== '' && JSON.parse(stdout).continue === false;
  });
  if (record) writeFileSync(record, JSON.stringify({ args, prompt: readFileSync(0, 'utf8'), cwd: process.cwd(), variables: Object.keys(process.env) }));
  if (error) {
    tell({ type: 'result', is_error: true, result: error });
    process.exitCode = 1;
  } else {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    if (commit) for (const command of [['add', '--all'], ['commit', '--quiet', '-m', commit]]) execFileSync('git', command);
    let ended = false;
    for (const [name, input] of uses) {
      tell({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
      if ((ended = fire('PreToolUse', name))) break;
    }
    if (!ended) fire('Stop');
    tell({ type: 'result', is_error: false, result: says, permission_denials: denied.map(([name, input]) => ({ tool_name: name, tool_input: input })), usage: { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 40, output_tokens: 7 } });
  }
}
