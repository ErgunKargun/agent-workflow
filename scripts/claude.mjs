/** What Claude Code says about itself, and a run of it without a person. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sameModel } from './config.mjs';
import { find, run, without } from './run.mjs';
import { readJson } from './store.mjs';

const program = () => process.env.CLAUDE_CODE_EXECPATH || 'claude';

/** With one of these Claude Code would bill the API instead of using the subscription. */
const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

/** Why Claude may not be asked anything with this login, or null. Nothing is sent to a model. */
async function loginProblem(env) {
  const { stdout, missing } = await run(program(), ['auth', 'status', '--json'], { env: without(KEYS, env), timeoutMs: 30_000 });
  if (missing) return 'Claude Code was not found';
  let login;
  try {
    login = JSON.parse(stdout);
  } catch { /* It answered with something else or not at all. */ }
  if (login?.loggedIn === false) return 'Claude Code is not logged in: claude auth login';
  if (!login?.authMethod) return 'How Claude Code is logged in could not be read, so the models were not tried. To see it: claude auth status';
  const { authMethod, apiProvider = 'firstParty', apiKeySource } = login;
  if (['claude.ai', 'oauth_token'].includes(authMethod) && apiProvider === 'firstParty' && !apiKeySource) return null;
  return `Claude Code is not logged in with the subscription but in a way that costs money (${apiKeySource ?? (apiProvider === 'firstParty' ? authMethod : apiProvider)}), so the models were not tried. Remove the key or the provider from the settings of Claude Code, then run claude auth login`;
}

/** The installed version, or null when Claude Code cannot be started. */
export async function claudeVersion() {
  const { stdout } = await run(program(), ['--version'], { timeoutMs: 30_000 });
  return /^\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null;
}

/** The installed plugins with their id, version and whether they are on, or null when Claude Code does not say. */
export async function installedPlugins() {
  const { code, stdout } = await run(program(), ['plugin', 'list', '--json'], { timeoutMs: 30_000 });
  try {
    const found = JSON.parse(stdout);
    return code === 0 && Array.isArray(found) ? found : null;
  } catch {
    return null;
  }
}

/** A hook that writes down what Claude Code tells it: which model and which effort really run. What it is given to print ends the session. */
const NOTE = 'process.stdin.on("end", () => process.argv[2] && console.log(process.argv[2])).pipe(require("fs").createWriteStream(process.argv[1]))';
const STOP = JSON.stringify({ continue: false, stopReason: 'done', hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'done' } });

/** What was refused is listed under the old name of the tool. */
const nameOf = (tool) => (tool === 'Task' ? 'Agent' : tool);

function eventsIn(text) {
  return text.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return []; // Not an event.
    }
  });
}

/**
 * Runs Claude Code once, on the subscription and with nobody there to answer, so that whatever it would have to ask for is refused.
 * @param args further options, such as the role or a plugin
 * @param until tools at which the session ends before they do anything, as a pattern
 * @param aside the folder inside `cwd` for the files this needs
 * @returns {Promise<{ text: string, calls: { name: string, input: object }[], tokens: object | null, denied: { name: string, input: object }[], problem: string | null }>}
 *   `calls` are the tools the session itself used, `denied` what was refused apart from `until`. With a problem the text must not be used
 */
export async function runClaude({ prompt, model, effort, args = [], until, cwd, aside = '', env = process.env, timeoutMs }) {
  const blocked = await loginProblem(env);
  if (blocked) return { text: '', calls: [], tokens: null, denied: [], problem: blocked };
  const seen = join(cwd, aside, 'aw-seen.json');
  const note = (matcher, answer = '') => [{ matcher, hooks: [{ type: 'command', command: process.execPath, args: ['-e', NOTE, seen, answer] }] }];
  const settings = join(aside, 'aw-settings.json');
  // The user's settings can hold a key as well. `claude auth status` does not tell a token there from a subscription.
  writeFileSync(join(cwd, settings), JSON.stringify({ env: Object.fromEntries(KEYS.map((name) => [name, ''])), switchModelsOnFlag: false, hooks: { Stop: note(), ...(until && { PreToolUse: note(until, STOP) }) } }));
  const { code, stdout, stderr, timedOut } = await run(find(program()) ?? program(), [
    '-p', '--model', model, '--effort', effort, '--settings', settings, '--no-session-persistence', '--output-format', 'stream-json', '--verbose', ...args,
  ], { cwd, input: prompt, timeoutMs, env: { ...without(KEYS, env), CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1' } });
  const events = eventsIn(stdout);
  const result = events.findLast(({ type }) => type === 'result');
  const problem = () => {
    if (timedOut) return `${model} (${effort}): no answer in ${timeoutMs / 1000} seconds`;
    if (code !== 0 || !result || result.is_error) return `${model} (${effort}) did not run: ${(result?.result || result?.subtype || stderr).trim().slice(0, 500) || `code ${code}`}`;
    const real = readJson(seen);
    if (!sameModel(real?.model, model)) return `${model} was asked for, the model that answered: ${real?.model ?? 'not readable'}`;
    return real.effort?.level === effort ? null : `${model} was asked for ${effort}, the effort that ran: ${real.effort?.level ?? 'none'}`;
  };
  const { input_tokens: fresh, cache_creation_input_tokens: kept = 0, cache_read_input_tokens: cached = 0, output_tokens: out } = result?.usage ?? {};
  return {
    text: result?.result ?? '',
    calls: events.filter(({ type, parent_tool_use_id: inside }) => type === 'assistant' && !inside).flatMap(({ message }) => message.content.filter((part) => part.type === 'tool_use').map(({ name, input }) => ({ name, input }))),
    tokens: Number.isInteger(fresh) && Number.isInteger(out) ? { in: fresh + kept, cached, out } : null,
    denied: (result?.permission_denials ?? []).map(({ tool_name: tool, tool_input: input }) => ({ name: nameOf(tool), input })).filter(({ name }) => !(until && new RegExp(`^(${until})$`).test(name))),
    problem: problem(),
  };
}

async function problem({ model, effort }) {
  // Outside of every project, so that only the user's own settings count.
  const cwd = mkdtempSync(join(tmpdir(), 'aw-model-'));
  try {
    writeFileSync(join(cwd, 'system.txt'), 'Answer with the word ok.');
    return (await runClaude({ prompt: 'ok?', model, effort, args: ['--setting-sources', 'user', '--system-prompt-file', 'system.txt', '--tools='], cwd, timeoutMs: 90_000 })).problem;
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Why Claude cannot run these models, one sentence per reason. */
export async function claudeProblems(wanted) {
  return [...new Set((await Promise.all(wanted.map(problem))).filter(Boolean))];
}
