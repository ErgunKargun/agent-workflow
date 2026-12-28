/** Talks to GitHub through the `gh` command, so no key ever passes through this code. */
import { git } from './git.mjs';
import { run } from './run.mjs';

/** The repository on GitHub "origin" points to, as "owner/name", or null. */
export function repositoryOf(root) {
  const address = git(root, ['config', '--get', 'remote.origin.url'])?.trim() ?? '';
  // "github.com-work" is the usual name for a second account in the settings of SSH.
  return /^(?:[\w+]+:\/\/)?(?:[^/@]+@)?(?:ssh\.)?github\.com(?:-[\w-]+)?(?::\d+)?[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(address)?.[1] ?? null;
}

/**
 * Calls the REST API. Throws an error that says what GitHub answered.
 * @param data the query of a GET, the body of everything else
 */
export async function api(method, path, data = {}) {
  const query = Object.entries(data).flatMap(([key, value]) => ['-f', `${key}=${value}`]);
  const { code, stdout, stderr, missing, timedOut } = await run('gh', ['api', '--method', method, path, ...(method === 'GET' ? query : ['--input', '-'])], { input: JSON.stringify(data), timeoutMs: 30_000 });
  if (missing) throw new Error('gh kurulu değil: https://cli.github.com');
  if (code !== 0) throw new Error(`GitHub isteği başarısız (${method} ${path}): ${timedOut ? 'cevap gelmedi' : stderr.trim().slice(0, 500) || `kod ${code}`}`);
  return stdout.trim() ? JSON.parse(stdout) : null;
}
