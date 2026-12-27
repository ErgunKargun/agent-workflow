/** Talks to GitHub through the `gh` command, so no key ever passes through this code. */
import { git } from './git.mjs';
import { run } from './run.mjs';

/** The repository "origin" points to, as "owner/name", or null. */
export function repositoryOf(root) {
  const address = git(root, ['config', '--get', 'remote.origin.url'])?.trim();
  return /[/:]([\w.-]+\/[\w.-]+?)(\.git)?\/?$/.exec(address ?? '')?.[1] ?? null;
}

/** Calls the REST API. Throws an error that says what GitHub answered. */
export async function api(method, path, body) {
  const { code, stdout, stderr, missing, timedOut } = await run('gh', ['api', '--method', method, path, ...(body ? ['--input', '-'] : [])], { input: body && JSON.stringify(body), timeoutMs: 30_000 });
  if (missing) throw new Error('gh kurulu değil: https://cli.github.com');
  if (code !== 0) throw new Error(`GitHub isteği başarısız (${method} ${path}): ${timedOut ? 'cevap gelmedi' : stderr.trim().slice(0, 500) || `kod ${code}`}`);
  return stdout.trim() ? JSON.parse(stdout) : null;
}
