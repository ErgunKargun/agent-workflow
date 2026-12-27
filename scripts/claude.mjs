/** What Claude Code says about itself: its version, its plugins and, with one short real call, whether a model runs as the settings ask for. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sameModel } from './config.mjs';
import { run } from './run.mjs';
import { readJson } from './store.mjs';

const program = () => process.env.CLAUDE_CODE_EXECPATH || 'claude';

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
    writeFileSync(join(folder, 'settings.json'), JSON.stringify({ switchModelsOnFlag: false, hooks: { Stop: [{ hooks: [hook] }] } }));
    writeFileSync(join(folder, 'system.txt'), 'Answer with the word ok.');
    const { code, stdout, stderr, timedOut } = await run(program(), [
      '-p', '--model', model, '--effort', effort, '--settings', 'settings.json', '--setting-sources', 'user',
      '--system-prompt-file', 'system.txt', '--tools=', '--no-session-persistence', '--output-format', 'json',
    ], { cwd: folder, input: 'ok?', timeoutMs: 90_000, env: { ...process.env, CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1' } });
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
  return (await Promise.all(wanted.map(problem))).filter(Boolean);
}
