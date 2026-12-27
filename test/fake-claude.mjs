/** Stands in for Claude Code in tests. FAKE_CLAUDE holds { version, plugins, pluginsFail, models: { name: { as, effort, error } } }. */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const plan = JSON.parse(process.env.FAKE_CLAUDE);
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
if (args[0] === '--version') console.log(`${plan.version ?? '2.1.358'} (Claude Code)`);
else if (args.join(' ') === 'plugin list --json') {
  if (plan.pluginsFail) process.exitCode = 1;
  console.log(JSON.stringify(plan.plugins ?? []));
} else {
  const { as, effort, error } = plan.models?.[value('--model')] ?? {};
  if (error) {
    console.log(JSON.stringify({ is_error: true, result: error }));
    process.exitCode = 1;
  } else {
    const [hook] = JSON.parse(readFileSync(value('--settings'), 'utf8')).hooks.Stop[0].hooks;
    spawnSync(hook.command, hook.args, { input: JSON.stringify({ hook_event_name: 'Stop', model: as ?? value('--model'), effort: { level: effort ?? value('--effort') } }) });
    console.log(JSON.stringify({ is_error: false, result: 'ok' }));
  }
}
