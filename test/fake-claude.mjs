/**
 * Stands in for Claude Code in tests. FAKE_CLAUDE holds { version, login, plugins, pluginsFail, models: { name: { as, effort, error, exit } }, log };
 * the way every question was paid for is added to the file `log`.
 * `does` is what a run leaves: { files, leaves, commit, uses, says, denied, usage, record, silent, unseen, hang }, where `uses` lists the calls it makes, those of
 * a subagent with the number of its own call, and `denied` those that were refused. With --plugin-dir the hook of that plugin is asked too, apart from the last one when `unseen` is set; `leaves` are files written behind its back. What it says goes into `record`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { askHook } from './fake-session.mjs';

const plan = JSON.parse(process.env.FAKE_CLAUDE);
const args = process.argv.slice(2);
const value = (name) => args[args.indexOf(name) + 1];
const tell = (event) => console.log(JSON.stringify(event));
if (args[0] === '--version') console.log(`${plan.version ?? '2.1.358'} (Claude Code)`);
else if (args[0] === 'auth') console.log(typeof plan.login === 'string' ? plan.login : JSON.stringify({ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty', ...plan.login, ...(process.env.ANTHROPIC_API_KEY && { apiKeySource: 'ANTHROPIC_API_KEY' }) }));
else if (args.join(' ') === 'plugin list --json') {
  if (plan.pluginsFail) process.exitCode = 1;
  console.log(JSON.stringify(plan.plugins ?? []));
} else {
  const { as, effort, error, exit = error ? 1 : 0 } = plan.models?.[value('--model')] ?? {};
  const { files = {}, leaves = {}, commit, uses = [], says = 'ok', denied = [], usage = { input_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 40, output_tokens: 7 }, record, silent, unseen, hang } = plan.does ?? {};
  const { env = {}, hooks } = JSON.parse(readFileSync(value('--settings'), 'utf8'));
  if (plan.log) appendFileSync(plan.log, `${JSON.stringify(['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].map((name) => [process.env[name], env[name]]))}\n`);
  /** Runs the hooks of an event as Claude Code does and returns whether one of them ends the session. */
  const fire = (event, tool) => (hooks[event] ?? []).filter(({ matcher }) => !tool || new RegExp(`^(${matcher})$`).test(tool)).some(({ hooks: [hook] }) => {
    const { stdout } = spawnSync(hook.command, hook.args, { encoding: 'utf8', input: JSON.stringify({ hook_event_name: event, model: as ?? value('--model'), effort: { level: effort ?? value('--effort') } }) });
    return stdout.trim() !== '' && JSON.parse(stdout).continue === false;
  });
  const ask = (hook_event_name, more) => askHook(args.includes('--plugin-dir') && value('--plugin-dir'), [], { hook_event_name, session_id: 'own', model: as ?? value('--model'), effort: { level: effort ?? value('--effort') }, ...more });
  const seen = { args, prompt: readFileSync(0, 'utf8'), cwd: process.cwd(), variables: Object.keys(process.env), run: process.env.AW_RUN, agents: args.includes('--agents') ? JSON.parse(readFileSync(value('--agents'), 'utf8')) : null, answers: [], told: [] };
  process.exitCode = exit;
  if (hang) {
    writeFileSync(hang, String(process.pid));
    setInterval(() => {}, 1000);
  } else if (error) tell({ type: 'result', is_error: true, result: error });
  else {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    if (commit) for (const command of [['add', '--all'], ['commit', '--quiet', '-m', commit]]) execFileSync('git', command);
    let ended = false;
    for (const [name, input, inside = null] of uses) {
      tell({ type: 'assistant', parent_tool_use_id: inside, message: { content: [{ type: 'text', text: 'Next.' }, { type: 'tool_use', name, input }] } });
      if ((ended = fire('PreToolUse', name))) break;
      seen.answers.push(ask('PreToolUse', { tool_name: name, tool_input: input }).hookSpecificOutput ?? {});
    }
    for (const [path, text] of Object.entries(leaves)) writeFileSync(path, text);
    for (let i = 0; i < 4 && !unseen; i++) {
      const { decision, reason } = ask('Stop');
      if (decision !== 'block') break;
      seen.told.push(reason);
    }
    if (!ended) fire('Stop');
    if (!silent) tell({ type: 'result', is_error: false, result: says, permission_denials: denied.map(([name, input]) => ({ tool_name: name, tool_input: input })), usage });
  }
  if (record) writeFileSync(record, JSON.stringify(seen));
}
