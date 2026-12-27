/** Runs a role with the Codex CLI. An adapter for another provider would offer the same function. */
import { run } from './run.mjs';

/** With one of these Codex would bill the API instead of using the subscription. */
const KEYS = ['OPENAI_API_KEY', 'CODEX_API_KEY'];
const subscription = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !KEYS.includes(name.toUpperCase())));
const LATE = 'Codex\'in süresi doldu';
const lastLine = (text) => text.trim().split('\n').at(-1).slice(0, 500);

/**
 * Why Codex cannot run these models, one sentence per reason. Nothing is sent to a model.
 * @param within how long this may take at most, in milliseconds
 */
export async function codexProblems(wanted, within = Infinity) {
  const env = subscription();
  const [login, list] = await Promise.all([run('codex', ['login', 'status'], { env, timeoutMs: Math.min(30_000, within) }), run('codex', ['debug', 'models'], { env, timeoutMs: Math.min(60_000, within) })]);
  if (login.missing) return ['Codex kurulu değil: npm install -g @openai/codex'];
  const account = `${login.stdout}${login.stderr}`;
  if (login.code !== 0) return ['Codex\'te giriş yapılmamış: codex login (bulutta: codex login --device-auth)'];
  if (!/using (chatgpt|(personal )?access token)/i.test(account)) return [`Codex aboneliğinle değil, ücretli bir yolla giriş yapmış (${lastLine(account)}). codex logout, sonra codex login çalıştır`];
  let models;
  try {
    models = JSON.parse(list.stdout).models;
  } catch {
    return [`Codex'in model listesi okunamadı: ${lastLine(list.stderr) || 'cevap yok'}`];
  }
  return wanted.flatMap(({ model, effort }) => {
    const found = models.find((m) => m.slug === model);
    if (!found) return [`Codex'te ${model} modeli yok. Olanlar: ${models.filter((m) => m.visibility === 'list').map((m) => m.slug).join(', ')}`];
    const efforts = (found.supported_reasoning_levels ?? []).map((level) => level.effort);
    return efforts.includes(effort) ? [] : [`${model} modelinde ${effort} eforu yok. Olanlar: ${efforts.join(', ')}`];
  });
}

/** Reads the event lines of `codex exec --json`: the last answer, the used tokens and what went wrong, if anything did. */
export function readEvents(text) {
  const result = { text: '', usage: null, problem: null };
  for (const line of text.split('\n')) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue; // Not an event.
    }
    const { type, item } = event;
    const other = item?.type === 'error' && /^model rerouted: (.+?) -> (.+?)( \(|$)/.exec(item.message);
    if (other) result.problem = `Codex isteği ${other[1]} yerine ${other[2]} modeline yönlendirdi`;
    if (type === 'turn.failed') result.problem ??= `Codex işi bitiremedi: ${event.error?.message ?? 'neden belirtilmedi'}`;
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
  ], { cwd, input: prompt, timeoutMs: left(), env: subscription() });
  const { text, usage, problem } = readEvents(stdout);
  const missing = () => {
    if (timedOut) return LATE;
    if (code !== 0 || !usage) return `Codex işi bitirmeden kapandı (kod ${code}): ${lastLine(stderr) || 'açıklama yok'}`;
    return text ? null : 'Codex boş cevap verdi';
  };
  return { text, tokens: tokensOf(usage ?? {}), problem: problem ?? missing() };
}
