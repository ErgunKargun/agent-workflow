/** Stands in for Claude Code in tests. FAKE_CLAUDE holds { version, login, plugins, pluginsFail, models: { name: { as, effort, error } }, log }; the way every question was paid for is added to the file `log`. */
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const plan = JSON.parse(process.env.FAKE_CLAUDE);
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
if (args[0] === '--version') console.log(`${plan.version ?? '2.1.358'} (Claude Code)`);
else if (args[0] === 'auth') console.log(typeof plan.login === 'string' ? plan.login : JSON.stringify({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty', ...plan.login, ...(process.env.ANTHROPIC_API_KEY && { apiKeySource: 'ANTHROPIC_API_KEY' }) }));
else if (args.join(' ') === 'plugin list --json') {
  if (plan.pluginsFail) process.exitCode = 1;
  console.log(JSON.stringify(plan.plugins ?? []));
} else {
  const { env = {} } = JSON.parse(readFileSync(value('--settings'), 'utf8'));
  if (plan.log) appendFileSync(plan.log, `${JSON.stringify(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].map((name) => [process.env[name], env[name]]))}\n`);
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
