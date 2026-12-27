/** What Claude Code says about itself: its version, its plugins and, with one short real call, whether a model runs as the settings ask for. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sameModel } from './config.mjs';
import { run, without } from './run.mjs';
import { readJson } from './store.mjs';

const program = () => process.env.CLAUDE_CODE_EXECPATH || 'claude';

/** With one of these Claude Code would bill the API instead of using the subscription. */
const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];

/** Why Claude may not be asked anything with this login, or null. Nothing is sent to a model. */
async function loginProblem() {
  const { stdout, missing } = await run(program(), ['auth', 'status', '--json'], { env: without(KEYS), timeoutMs: 30_000 });
  if (missing) return 'Claude Code bulunamadı';
  let login;
  try {
    login = JSON.parse(stdout);
  } catch { /* It answered with something else or not at all. */ }
  if (login?.loggedIn === false) return 'Claude Code\'da giriş yapılmamış: claude auth login';
  if (!login?.authMethod) return 'Claude Code\'un nasıl giriş yaptığı okunamadı, bu yüzden modeller denenmedi. Bakmak için: claude auth status';
  const { authMethod, apiProvider = 'firstParty', apiKeySource } = login;
  if (['claude.ai', 'oauth_token'].includes(authMethod) && apiProvider === 'firstParty' && !apiKeySource) return null;
  return `Claude Code aboneliğinle değil, ücretli bir yolla giriş yapmış (${apiKeySource ?? (apiProvider === 'firstParty' ? authMethod : apiProvider)}), bu yüzden modeller denenmedi. Anahtarı veya sağlayıcıyı Claude Code ayarından kaldır, sonra claude auth login çalıştır`;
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

async function problem({ model, effort }) {
  // Outside of every project, so that only the user's own settings count.
  const folder = mkdtempSync(join(tmpdir(), 'aw-model-'));
  try {
    // Claude Code tells its hooks which model and which effort really ran.
    const seen = join(folder, 'seen.json');
    const hook = { type: 'command', command: process.execPath, args: ['-e', 'process.stdin.pipe(require("fs").createWriteStream(process.argv[1]))', seen] };
    // The user's settings can hold a key as well. `claude auth status` does not tell a token there from a subscription.
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ env: Object.fromEntries(KEYS.map((name) => [name, ''])), switchModelsOnFlag: false, hooks: { Stop: [{ hooks: [hook] }] } }));
    writeFileSync(join(folder, 'system.txt'), 'Answer with the word ok.');
    const { code, stdout, stderr, timedOut } = await run(program(), [
      '-p', '--model', model, '--effort', effort, '--settings', 'settings.json', '--setting-sources', 'user',
      '--system-prompt-file', 'system.txt', '--tools=', '--no-session-persistence', '--output-format', 'json',
    ], { cwd: folder, input: 'ok?', timeoutMs: 90_000, env: { ...without(KEYS), CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1' } });
    if (timedOut) return `${model} (${effort}): 90 saniyede cevap gelmedi`;
    if (code !== 0) {
      let text = stderr;
      try { text = JSON.parse(stdout).result ?? text; } catch { /* It ended before it could answer in JSON. */ }
      return `${model} (${effort}) çalışmadı: ${text.trim().slice(0, 500) || `kod ${code}`}`;
    }
    const real = readJson(seen);
    if (!sameModel(real?.model, model)) return `${model} istendi, cevap veren model: ${real?.model ?? 'okunamadı'}`;
    return real.effort?.level === effort ? null : `${model} modelinde ${effort} istendi, çalışan efor: ${real.effort?.level ?? 'yok'}`;
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Why Claude cannot run these models, one sentence per reason. */
export async function claudeProblems(wanted) {
  const blocked = await loginProblem();
  if (blocked) return [blocked];
  return (await Promise.all(wanted.map(problem))).filter(Boolean);
}
