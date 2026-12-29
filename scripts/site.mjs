/** A copy of the portfolio's site: how it is made and what may be sent from it. Nothing in it is started here, because a role has written there. It knows nothing of records and pull requests. */
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { defaults } from './config.mjs';
import { attempt, commitOf, defaultBranch, git, NO_HOOKS } from './git.mjs';
import { allowed } from './globs.mjs';
import { run } from './run.mjs';

/** Stops with a reason. Its details can name files of this computer, so only `short` may stand in a record on GitHub. */
const refuse = (short, details) => { throw Object.assign(new Error(details ? `${short}:\n${details}` : `${short}.`), { short }); };
const paths = (text) => (text ?? '').split('\0').filter(Boolean);
const baseOf = (folder) => `origin/${defaultBranch(folder)?.branch}`;

/** Another repository of the same owner, reached the way the project itself is. */
const addressOf = (root, repository) => git(root, ['config', '--get', 'remote.origin.url']).trim().replace(/[\w.-]+\/[\w.-]+?(\.git)?\/?$/, `${repository}$1`);

/** Files the site has changed too since the update began. The role settles them. */
export const conflictsOf = (folder) => paths(git(folder, ['diff', '--name-only', '--diff-filter=U', '-z']));

/**
 * Clones the site into a new folder, on the branch of the update and with the newest state of the site.
 * @param room the folder in which the new one is made
 * @returns its path
 */
export async function openCopy(root, room, repository, branch) {
  mkdirSync(room, { recursive: true });
  const folder = realpathSync.native(mkdtempSync(join(room, 'portfolio-')));
  try {
    await attempt(folder, `${repository} could not be copied`, ['clone', '--quiet', '--no-tags', ...NO_HOOKS, addressOf(root, repository), '.']);
    // The commits there carry the name the owner uses in this project.
    for (const key of ['user.name', 'user.email']) {
      const value = git(root, ['config', '--get', key])?.trim();
      if (value) git(folder, ['config', key, value]);
    }
    const isThere = commitOf(folder, `refs/remotes/origin/${branch}`) !== null;
    await attempt(folder, `Branch ${branch} could not be opened`, ['switch', '--quiet', '-c', branch, ...(isThere ? ['--track', `origin/${branch}`] : ['--no-track', baseOf(folder)])]);
    if (git(folder, ['merge', '--quiet', '--no-edit', baseOf(folder)]) === null && conflictsOf(folder).length === 0) refuse(`Branch ${branch} could not be moved to the newest state of the site`);
    return folder;
  } catch (error) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
}

/** Whether the copy holds nothing but what is on the branch on GitHub and what the site has become since. */
export const isSent = (folder, branch) => commitOf(folder, `refs/remotes/origin/${branch}`) !== null && git(folder, ['status', '--porcelain']) === '';

/** The files of the site that name a repository. One whose name only starts the same is another project. */
export function mentions(folder, repository) {
  const name = new RegExp(`(?<![\\w.-])${repository.replaceAll('.', '\\.')}(?![\\w-]|\\.(?!git\\b)\\w)`, 'i');
  const lines = (git(folder, ['grep', '-I', '-i', '-n', '-z', '-F', '-e', repository]) ?? '').split('\n').filter((line) => name.test(line.split('\0').at(-1)));
  return [...new Set(lines.map((line) => line.split('\0')[0]))];
}

/**
 * Commits everything that changed in the copy, if it may be sent.
 * @returns {Promise<string[]>} the files that differ from the site
 */
export async function commitCopy(folder, message) {
  await attempt(folder, 'The changes could not be prepared', ['add', '--all']);
  // In a merge that is not finished, the site as it is now is the other side.
  const merging = commitOf(folder, 'MERGE_HEAD');
  const from = merging ?? git(folder, ['merge-base', baseOf(folder), 'HEAD'])?.trim();
  const changed = from && git(folder, ['diff', '--cached', '--name-only', '--no-renames', '-z', from]);
  if (changed == null) refuse('The changes in the copy could not be read');
  const files = paths(changed);
  if (files.length === 0) refuse('The copy has no change to send', 'If this version really changes nothing on the site, tell the user. If they want it: aw portfolio skip <reason>');
  const foreign = files.filter((path) => !allowed(defaults.agents.coder.write, path));
  if (foreign.length) refuse('The copy has files that the coder may not change', foreign.join('\n'));
  // Git ends with 1 when it finds nothing.
  const { code, stdout, stderr } = await run('git', ['--literal-pathspecs', 'grep', '--cached', '-l', '-I', '-E', '^(<<<<<<<|>>>>>>>) ', '--', ...files], { cwd: folder, timeoutMs: 60_000 });
  if (code !== 1) refuse(code === 0 ? 'The copy has a conflict that is not resolved' : 'The copy could not be checked for conflicts', (stdout || stderr).trim());
  if (merging || git(folder, ['diff', '--cached', '--quiet', 'HEAD']) === null) await attempt(folder, 'The changes could not be committed', ['commit', '--quiet', '-m', message]);
  return files;
}
