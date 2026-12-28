import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { run } from './run.mjs';

/** Runs git without ever asking a question. Returns its output, or null when it failed. */
export function git(cwd, args, { input, timeout = 20_000, env = {} } = {}) {
  // These would point git at another repository when the session itself was started by a git hook.
  const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...inherited } = process.env;
  const { status, stdout } = spawnSync('git', args, {
    cwd, input, timeout, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024,
    env: { ...inherited, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_OPTIONAL_LOCKS: '0', ...env },
  });
  return status === 0 ? stdout : null;
}

/** Keeps git from starting hooks. They can run what stands among the files, and a role may have written that in a sandbox. */
export const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null'];

/** Runs git for something that may take long or be refused, such as a push. Throws what git said when it fails; `short` on that error is only the problem. */
export async function attempt(cwd, problem, args) {
  const { code, stdout, stderr } = await run('git', args, { cwd, timeoutMs: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
  if (code !== 0) throw Object.assign(new Error(`${problem}: ${stderr.trim() || 'cevap gelmedi'}`), { short: problem });
  return stdout.trim();
}

/**
 * The working copy that holds a folder, found without starting git because every tool call asks for it.
 * @returns {{ root: string, gitDir: string, common: string } | null} `common` is shared by all worktrees of a repository
 */
export function locate(dir) {
  try {
    for (let root = realpathSync.native(dir); ; root = dirname(root)) {
      const dot = join(root, '.git');
      const entry = statSync(dot, { throwIfNoEntry: false });
      if (entry?.isDirectory()) return { root, gitDir: dot, common: dot };
      if (entry?.isFile()) {
        const gitDir = realpathSync.native(resolve(root, /^gitdir: (.+)$/m.exec(readFileSync(dot, 'utf8'))[1].trim()));
        const link = join(gitDir, 'commondir');
        return { root, gitDir, common: existsSync(link) ? realpathSync.native(resolve(gitDir, readFileSync(link, 'utf8').trim())) : gitDir };
      }
      if (dirname(root) === root) return null;
    }
  } catch {
    return null; // A folder that is gone or closed to us belongs to no project we could manage.
  }
}

/** The branch that is checked out, or null when there is none or it cannot be read. */
export function currentBranch({ gitDir }) {
  try {
    const name = /^ref: refs\/heads\/(.+)$/.exec(readFileSync(join(gitDir, 'HEAD'), 'utf8').trim())?.[1];
    return name === '.invalid' ? null : name ?? null; // Git writes ".invalid" when it keeps branches in another format.
  } catch {
    return null;
  }
}

/** For every command that brings other files into a working copy. By itself Git replaces a file that it ignores without a word, and nobody has another copy of that one. */
export const KEEP_IGNORED = '--no-overwrite-ignore';

/** Keeps Git's settings from sending tags or the repositories inside this one along with a push. */
export const ONLY_THIS = ['--no-follow-tags', '--no-recurse-submodules'];

/**
 * What Git's settings make of a push.
 * @returns {{ plain: boolean, short: Record<string, string> }} `plain` when a branch only goes to the one of the same name and nothing goes with it,
 *   which settings that cannot be read do not show; `short` has the short names for commands
 */
export function pushSettings(root) {
  const entries = (git(root, ['config', '--list', '-z']) ?? '').split('\0').filter(Boolean).map((entry) => /^([^\n]*)(?:\n([^]*))?$/.exec(entry).slice(1));
  // A name without a value means yes.
  const setting = (name, unset) => { const [, value = 'true'] = entries.findLast(([key]) => key === name) ?? ['', unset]; return value.toLowerCase(); };
  const off = (name) => ['false', 'no', 'off', '0', ''].includes(setting(name, 'false'));
  return {
    plain: entries.length > 0 && !entries.some(([key]) => /^remote\..+\.(push|mirror)$/.test(key))
      && ['simple', 'current', 'nothing'].includes(setting('push.default', 'simple'))
      && off('push.followtags') && off('submodule.recurse') && (off('push.recursesubmodules') || setting('push.recursesubmodules') === 'check'),
    short: Object.fromEntries(entries.flatMap(([key, value = '']) => { const name = /^alias\.(.+?)(\.command)?$/.exec(key)?.[1]; return name ? [[name, value]] : []; })),
  };
}

/**
 * The default branch of "origin" and its newest commit known here.
 * @param online asks GitHub first and fetches what is new; without it only local data is used
 * @returns {{ branch: string, commit: string | null } | null} null when the project has no "origin"
 */
export function defaultBranch(root, { online = false, known } = {}) {
  if (!git(root, ['remote'])?.split(/\r?\n/).includes('origin')) return null;
  const newest = (branch) => commitOf(root, `refs/remotes/origin/${branch}`);
  if (online) {
    const answer = git(root, ['ls-remote', '--symref', 'origin', 'HEAD'], { timeout: 8_000 }) ?? '';
    const branch = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(answer)?.[1];
    if (branch) {
      if (/^([0-9a-f]{40,64})\s+HEAD$/m.exec(answer)?.[1] !== newest(branch)) git(root, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { timeout: 12_000 });
      return { branch, commit: newest(branch) };
    }
  }
  const onlyUsual = () => {
    const found = ['master', 'main'].filter(newest);
    return found.length === 1 ? found[0] : null;
  };
  const branch = known ?? git(root, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'])?.trim().replace('refs/remotes/origin/', '') ?? onlyUsual();
  return { branch, commit: branch && newest(branch) };
}

/** The name of a commit, a branch or anything else Git knows, as the number of a commit. Null when there is none. */
export const commitOf = (root, name) => git(root, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`])?.trim() ?? null;

/** The text of a file in a commit; undefined when the commit has no such file, null when it cannot be read. */
export function fileAt(root, commit, path) {
  const entry = git(root, ['--literal-pathspecs', 'ls-tree', '-z', commit, '--', path]);
  if (entry === null) return null;
  const blob = /^\d+ blob ([0-9a-f]+)\t/.exec(entry)?.[1];
  return blob ? git(root, ['cat-file', 'blob', blob]) : undefined;
}
