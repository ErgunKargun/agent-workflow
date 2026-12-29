/** Fetches the scanners. Each one is fixed to a version and to its content, so a release that somebody changes later is never run. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

async function download(url) {
  for (let tries = 3; ; ) {
    tries -= 1;
    const response = await fetch(url).catch((error) => { if (tries === 0) throw error; });
    if (response?.ok) return Buffer.from(await response.arrayBuffer());
    if (response && (response.status < 500 || tries === 0)) throw new Error(`${url} could not be downloaded: ${response.status}`);
    await sleep(1_000);
  }
}

/** @returns the path of the program, ready to run */
export async function fetchTool(name, { url, sha256 }, folder) {
  const content = await download(url);
  const found = createHash('sha256').update(content).digest('hex');
  if (found !== sha256) throw new Error(`${name} is not the expected file and was not run: ${url} (SHA-256 ${found})`);
  const packed = url.endsWith('.tar.gz');
  writeFileSync(join(folder, packed ? `${name}.tar.gz` : name), content);
  if (packed) execFileSync('tar', ['-xzf', `${name}.tar.gz`, name], { cwd: folder });
  chmodSync(join(folder, name), 0o755);
  return join(folder, name);
}

/** @returns the scanners as scan() takes them */
export async function fetchScanners() {
  const list = JSON.parse(readFileSync(new URL('tools.json', import.meta.url), 'utf8'));
  if (process.platform !== 'linux' || !list.gitleaks[process.arch]) throw new Error('The scanners only run on a Linux runner, for example runs-on: ubuntu-latest.');
  const folder = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'aw-tools-'));
  const [osv, gitleaks] = await Promise.all(['osv-scanner', 'gitleaks'].map((name) => fetchTool(name, list[name][process.arch], folder)));
  return { osv: [osv], gitleaks: [gitleaks] };
}
