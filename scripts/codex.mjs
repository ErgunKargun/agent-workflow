/** Runs a role with the Codex CLI. An adapter for another provider would offer the same function. */
import { eventsIn, run, without } from './run.mjs';

/** With one of these Codex would bill the API instead of using the subscription. */
const KEYS = ['OPENAI_API_KEY', 'CODEX_API_KEY'];
const LATE = 'The time of Codex was over';
const lastLine = (text) => text.trim().split('\n').at(-1).slice(0, 500);

/**
 * The models the account of the user has in Codex. Nothing is sent to a model.
 * @param within how long this may take at most, in milliseconds
 * @returns {Promise<{ models: { model: string, efforts: string[], isListed: boolean }[] } | { problem: string }>}
 */
export async function codexModels(within = Infinity) {
  const env = without(KEYS);
  const [login, list] = await Promise.all([run('codex', ['login', 'status'], { env, timeoutMs: Math.min(30_000, within) }), run('codex', ['debug', 'models'], { env, timeoutMs: Math.min(60_000, within) })]);
  if (login.missing) return { problem: 'Codex is not installed: npm install -g @openai/codex' };
  const account = `${login.stdout}${login.stderr}`;
  if (login.code !== 0) return { problem: 'Codex is not logged in: codex login (in the cloud: codex login --device-auth)' };
  if (!/using (chatgpt|(personal )?access token)/i.test(account)) return { problem: `Codex is not logged in with the subscription but in a way that costs money (${lastLine(account)}). Run codex logout, then codex login` };
  try {
    return { models: JSON.parse(list.stdout).models.map(({ slug, visibility, supported_reasoning_levels: levels = [] }) => ({ model: slug, efforts: levels.map(({ effort }) => effort), isListed: visibility === 'list' })) };
  } catch {
    return { problem: `The list of models of Codex could not be read: ${lastLine(list.stderr) || 'no answer'}` };
  }
}

/** Why Codex cannot run these models, one sentence per reason. */
export async function codexProblems(wanted, within) {
  const { models, problem } = await codexModels(within);
  if (problem) return [problem];
  return wanted.flatMap(({ model, effort }) => {
    const found = models.find((one) => one.model === model);
    if (!found) return [`Codex has no model ${model}. It has: ${models.filter(({ isListed }) => isListed).map((one) => one.model).join(', ')}`];
    return found.efforts.includes(effort) ? [] : [`${model} has no effort ${effort}. It has: ${found.efforts.join(', ')}`];
  });
}

/** Reads the event lines of `codex exec --json`: the last answer, the used tokens and what went wrong, if anything did. */
function readEvents(text) {
  const result = { text: '', usage: null, problem: null };
  for (const event of eventsIn(text)) {
    const { type, item } = event;
    const other = item?.type === 'error' && /^model rerouted: (.+?) -> (.+?)( \(|$)/.exec(item.message);
    if (other) result.problem = `Codex passed the request for ${other[1]} on to ${other[2]}`;
    if (type === 'turn.failed') result.problem ??= `Codex could not finish: ${event.error?.message ?? 'no reason given'}`;
    if (type === 'item.completed' && item?.type === 'agent_message') result.text = item.text;
    if (type === 'turn.completed') result.usage = event.usage;
  }
  return result;
}

/** The numbers in the form runs.mjs keeps them. Codex counts what came from its cache among the input. */
const tokensOf = ({ input_tokens: all, cached_input_tokens: cached = 0, output_tokens: out }) => (Number.isInteger(all) && Number.isInteger(out) ? { in: all - cached, cached, out } : null);

/**
 * @param prompt the instructions of the role and its task
 * @param deadline when the role has to be over, with everything that happens here
 * @returns {Promise<{ text: string, tokens: object | null, problem: string | null }>} with a problem the text must not be used
 */
export async function runCodex({ prompt, model, effort, writes, cwd, deadline }) {
  const left = () => Math.max(1, deadline - Date.now());
  const [blocked] = await codexProblems([{ model, effort }], left());
  if (!(Date.now() < deadline)) return { text: '', tokens: null, problem: LATE };
  if (blocked) return { text: '', tokens: null, problem: blocked };
  const { code, stdout, stderr, timedOut } = await run('codex', [
    'exec', '--model', model, '--effort', effort, '--sandbox', writes ? 'workspace-write' : 'read-only', '--ephemeral',
    '--ignore-user-config', '--ignore-rules', '--web-search', 'disabled', '--no-subagents', '--json', '-',
  ], { cwd, input: prompt, timeoutMs: left(), env: without(KEYS) });
  const { text, usage, problem } = readEvents(stdout);
  const missing = () => {
    if (timedOut) return LATE;
    if (code !== 0 || !usage) return `Codex stopped before it was done (code ${code}): ${lastLine(stderr) || 'no explanation'}`;
    return text ? null : 'Codex gave an empty answer';
  };
  return { text, tokens: tokensOf(usage ?? {}), problem: problem ?? missing() };
}
