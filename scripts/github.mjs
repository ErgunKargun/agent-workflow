/** Talks to GitHub through the `gh` command, so no key ever passes through this code. */
import { setTimeout as sleep } from 'node:timers/promises';
import { git } from './git.mjs';
import { run } from './run.mjs';

/** The repository on GitHub "origin" points to, as "owner/name", or null. */
export function repositoryOf(root) {
  const address = git(root, ['config', '--get', 'remote.origin.url'])?.trim() ?? '';
  // "github.com-work" is the usual name for a second account in the settings of SSH.
  return /^(?:[\w+]+:\/\/)?(?:[^/@]+@)?(?:ssh\.)?github\.com(?:-[\w-]+)?(?::\d+)?[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(address)?.[1] ?? null;
}

/**
 * Calls the REST API. Throws an error that says what GitHub answered. It carries the HTTP code as `status`, and `passing` when a later try may work.
 * Reading is tried four times while GitHub cannot be reached. Writing is not, because the first try may have worked.
 * @param data the query of a GET, the body of everything else
 * @param options.within milliseconds that all tries together may take
 */
export async function api(method, path, data = {}, { within = 60_000 } = {}) {
  const end = Date.now() + within;
  const query = Object.entries(data).flatMap(([key, value]) => ['-f', `${key}=${value}`]);
  const args = ['api', '--method', method, path, ...(method === 'GET' ? query : ['--input', '-'])];
  for (let pause = 400; ; pause *= 3) {
    const { code, stdout, stderr, missing, timedOut } = await run('gh', args, { input: JSON.stringify(data), timeoutMs: Math.max(1, end - Date.now()) });
    if (missing) throw new Error('gh kurulu değil: https://cli.github.com');
    if (code === 0) return stdout.trim() ? JSON.parse(stdout) : null;
    const status = Number(/\(HTTP (\d{3})\)/.exec(stderr)?.[1]) || undefined;
    const reads = method === 'GET' || path === 'graphql'; // Only questions go to GraphQL from here.
    const passing = !(status < 500);
    if (reads && passing && pause < 10_000 && Date.now() + pause < end) await sleep(pause);
    else throw Object.assign(new Error(`GitHub isteği başarısız (${method} ${path}): ${timedOut ? 'cevap gelmedi' : stderr.trim().slice(0, 500) || `kod ${code}`}`), { status, passing });
  }
}

/** Waits for several requests. Other than Promise.all it lets all of them end before it reports the first failure. */
export async function together(requests) {
  const results = await Promise.allSettled(requests);
  const failed = results.find(({ status }) => status === 'rejected');
  if (failed) throw failed.reason;
  return results.map(({ value }) => value);
}

/**
 * Every entry of a list that GitHub hands out in pages.
 * @param options.pick takes the entries out of an answer that is not a plain list
 */
export async function all(path, query = {}, { pick = (page) => page, ...options } = {}) {
  const found = [];
  for (let page = 1; ; page++) {
    const batch = pick(await api('GET', path, { ...query, per_page: 100, page }, options));
    found.push(...batch);
    if (batch.length < 100) return found;
  }
}
