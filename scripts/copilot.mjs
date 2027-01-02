/** Runs GitHub Copilot without a person. It is paid from the Copilot subscription, in AI credits. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { eventsIn, run, without } from './run.mjs';
import { readJson } from './store.mjs';

/** With one of these Copilot would use another provider, which bills an API, choose the model itself or ask nobody about anything. */
const OTHERS = /^COPILOT_(PROVIDER.*|MODEL|AUTO_TIER|OFFLINE|ALLOW_ALL|ASSISTED_APPROVAL)$/i;
/** The smallest limit Copilot takes, in AI credits. */
const LEAST = 30;
/** Near its limit Copilot takes the tools away for one last answer. */
const NEARLY = 0.9;

const clean = (env) => without(Object.keys(env).filter((name) => OTHERS.test(name)).map((name) => name.toUpperCase()), env);

/** What a run used, which models answered and who ran them, from the file Copilot writes at its end. */
function readUsage(path) {
  const { totalNanoAiu: nano, aiCreditsStatus: status, modelMetrics = {}, providerModelMetrics = [] } = readJson(path) ?? {};
  const providers = providerModelMetrics.map(({ provider }) => provider);
  const isCopilot = (provider) => provider?.kind === 'copilot';
  const used = Object.values(modelMetrics).map(({ usage }) => usage ?? {});
  const sum = (name) => used.reduce((all, usage) => all + (usage[name] ?? 0), 0);
  const cached = sum('cacheReadTokens');
  return {
    models: Object.keys(modelMetrics),
    others: providers.filter((provider) => provider && !isCopilot(provider)).map(({ label, id, kind }) => label ?? id ?? kind ?? 'unknown'),
    // Copilot leaves the provider empty when it does not know it, also for one the user set up. Only GitHub reports AI credits.
    isGitHub: (providers.length > 0 && providers.every(isCopilot)) || status === 'complete',
    credits: Number.isFinite(nano) && status !== 'unavailable' ? Math.round(nano / 1e7) / 100 : null,
    tokens: used.length ? { in: sum('inputTokens') - cached, cached, out: sum('outputTokens') } : null,
  };
}

/**
 * Runs Copilot once. Whatever its own judge of commands does not allow is refused, because nobody is there to ask.
 * @param credits the most AI credits it may use. Copilot looks only between two answers, so a little more is possible
 * @param args further options, such as a plugin
 * @param aside the folder for the file this needs, seen from `cwd`
 * @returns {Promise<{ text: string, tokens: object | null, credits: number | null, problem: string | null }>} with a problem the text must not be used
 */
export async function runCopilot({ prompt, model, effort, credits = LEAST, args = [], cwd, aside = '', env = process.env, timeoutMs }) {
  const usage = join(aside, 'aw-usage.json');
  rmSync(resolve(cwd, usage), { force: true });
  const { code, stdout, stderr, timedOut, missing } = await run('copilot', [
    '--model', model, '--reasoning-effort', effort, '--max-ai-credits', String(credits), '--assisted-approval', '--allow-tool', 'write', '--no-ask-user', '--disable-builtin-mcps', '--no-auto-update',
    '--output-format', 'json', '--usage-output-file', usage, ...args,
  ], { cwd, input: prompt, timeoutMs, env: { ...clean(env), COPILOT_PLUGIN_DIR_ONLY: 'true' } });
  if (missing) return { text: '', tokens: null, credits: null, problem: 'GitHub Copilot is not installed: npm install -g @github/copilot' };
  const events = eventsIn(stdout);
  const of = (...types) => events.filter(({ type }) => types.includes(type)).map(({ data }) => data ?? {});
  const used = readUsage(resolve(cwd, usage));
  const problem = () => {
    if (timedOut) return `${model} (${effort}): no answer in ${Math.round(timeoutMs / 1000)} seconds`;
    const failed = of('session.error').at(-1)?.message;
    if (code !== 0 || failed) return `${model} (${effort}) did not run in GitHub Copilot: ${(failed ?? stderr).trim().slice(0, 500) || `code ${code}`}`;
    const real = [...new Set([...used.models, ...of('model.call_start').map((call) => call.model)])];
    if (used.others.length) return `The request went to another provider than GitHub Copilot: ${used.others.join(', ')}. Remove it from Copilot with /model`;
    if (!used.isGitHub) return 'It cannot be read whether GitHub Copilot or another provider ran the model. Remove other providers from Copilot with /model';
    if (real.length !== 1 || real[0] !== model) return `${model} was asked for, the model that answered: ${real.join(', ') || 'not readable'}`;
    // Copilot takes the usual effort of the model when it does not know the one it was given, and only says so.
    const efforts = of('session.start', 'session.model_change').map(({ reasoningEffort }) => reasoningEffort);
    const warned = [...of('session.warning').map(({ message }) => message ?? ''), ...stderr.split('\n')].find((line) => /effort/i.test(line));
    if (warned || efforts.length === 0 || efforts.some((found) => found !== effort)) return `${model} was asked for ${effort}, the effort that ran: ${warned?.trim().slice(0, 300) ?? ([...new Set(efforts)].map((found) => found ?? 'none').join(', ') || 'not readable')}`;
    return used.credits !== null && used.credits >= credits * NEARLY ? `The limit of ${credits} AI credits was used up (${used.credits}), so the work may be unfinished. The user can raise it: maxCredits in the settings of the role` : null;
  };
  return { text: of('assistant.message').findLast(({ content }) => content)?.content ?? '', tokens: used.tokens, credits: used.credits, problem: problem() };
}

async function problem({ model, effort }) {
  const cwd = mkdtempSync(join(tmpdir(), 'aw-model-'));
  try {
    return (await runCopilot({ prompt: 'Answer with the word ok.', model, effort, cwd, timeoutMs: 90_000 })).problem;
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Why Copilot cannot run these models, one sentence per reason. Each is asked a question of one word, because Copilot has no list that could be read. */
export async function copilotProblems(wanted) {
  return [...new Set((await Promise.all(wanted.map(problem))).filter(Boolean))];
}
