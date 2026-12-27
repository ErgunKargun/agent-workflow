import { createHash } from 'node:crypto';
import { lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { git, locate } from './git.mjs';

/** Whether Git watches if a file can be run. It does not on Windows and on some drives. */
const watchesMode = (root) => git(root, ['config', '--type=bool', 'core.fileMode'])?.trim() !== 'false';

/** What a repository inside of the working copy holds, of which Git names only the folder. Null for any other folder, undefined when it cannot be read. */
function nested(root, folder) {
  const [outer, place] = [locate(root), locate(folder)];
  if (!outer || !place) return undefined;
  if (place.root === outer.root) return null;
  // Another working copy of this repository has roles and runs of its own.
  if (place.common === outer.common) return 'copy';
  const state = snapshot(place.root);
  if (!state) return undefined;
  // Without changes it is what the project keeps of it: a link to its commit.
  return state.head && Object.keys(state.dirty).length === 0 ? `160000 ${state.head}` : createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

/** Fingerprints of files in the working copy, as a commit would have them: their mode and the name of their content. A missing file has null. */
function fingerprints(root, paths) {
  const result = {};
  const files = [];
  const watched = paths.length > 0 && watchesMode(root);
  const nameOf = (args, input) => git(root, ['hash-object', ...args], { input })?.trim();
  const print = (mode, name) => name && `${mode} ${name}`;
  for (const path of paths) {
    const full = join(root, path);
    const entry = lstatSync(full, { throwIfNoEntry: false });
    const mode = watched && entry?.mode & 0o100 ? '100755' : '100644';
    if (!entry) result[path] = null;
    else if (entry.isDirectory()) result[path] = nested(root, full);
    else if (entry.isSymbolicLink()) result[path] = print('120000', nameOf(['--stdin'], readlinkSync(full)));
    // In a list such a name would mean something else.
    else if (/^"|\n/.test(path)) result[path] = print(mode, nameOf(['--', path]));
    else files.push([path, mode]);
  }
  const names = files.length ? nameOf(['--stdin-paths'], files.map(([path]) => path).join('\n'))?.split('\n') : [];
  if (names?.length !== files.length || Object.values(result).includes(undefined)) return null;
  files.forEach(([path, mode], i) => { result[path] = print(mode, names[i]); });
  return result;
}

/** Fingerprints of files as a commit has them. */
function committed(root, commit, paths) {
  const result = Object.fromEntries(paths.map((path) => [path, null]));
  const watched = paths.length > 0 && watchesMode(root);
  // The names are part of the command, whose length is limited.
  for (let i = 0; commit && i < paths.length; i += 100) {
    const list = git(root, ['--literal-pathspecs', 'ls-tree', '-z', commit, '--', ...paths.slice(i, i + 100)]);
    if (list === null) return null;
    for (const entry of list.split('\0').filter(Boolean)) {
      const [, mode, type, name, path] = /^(\d+) (\w+) (\w+)\t([^]*)$/.exec(entry);
      if (type !== 'tree' && Object.hasOwn(result, path)) result[path] = `${mode === '100755' && !watched ? '100644' : mode} ${name}`;
    }
  }
  return result;
}

/**
 * What a working copy looks like now: the commit and every file that differs from it.
 * @returns {{ head: string | null, dirty: Record<string, string | null> } | null} null when it cannot be read
 */
export function snapshot(root) {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none', '--no-renames']);
  if (status === null) return null;
  const dirty = fingerprints(root, status.split('\0').filter(Boolean).map((entry) => entry.slice(3)));
  return dirty && { head: git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])?.trim() ?? null, dirty };
}

/**
 * Files whose content differs from the snapshot because of new commits, lost commits or uncommitted changes.
 * Commits that came in from the default branch do not count; files settled by hand during such a merge do.
 * @param made with this time only what was written since then counts: a branch that was there before may be checked out
 * @returns {Record<string, 'new' | 'deleted' | 'changed'> | null} null when it cannot be read
 */
export function changedSince(root, before, defaultBranch, made) {
  const now = before && snapshot(root);
  if (!now) return null;
  const base = `refs/remotes/origin/${defaultBranch}`;
  const known = defaultBranch && git(root, ['rev-parse', '--verify', '--quiet', base]) !== null;
  /** Files that the commits up to one of two states touched and those up to the other did not. */
  const touched = (to, from, ...more) => (to === null || to === from ? '' : git(root, ['log', '-c', '-z', '--format=', '--name-only', '--no-renames', from ? `${from}..${to}` : to, ...more]));
  const exceptions = known ? ['--not', base] : [];
  // After a reset or on another branch commits are missing as well. Those of the default branch are no exception then.
  const commits = made === undefined ? [touched(now.head, before.head, ...exceptions), touched(before.head, now.head)] : [touched(now.head, before.head, `--since=@${Math.floor(made / 1000)} +0000`, ...exceptions)];
  if (commits.includes(null)) return null;
  const paths = [...new Set([...commits.join('\0').split('\0').map((path) => path.replace(/^\n+/, '')).filter(Boolean), ...Object.keys(before.dirty), ...Object.keys(now.dirty)])];
  const [was, is] = [[before, 'was'], [now, 'is']].map(([{ head, dirty }]) => {
    const clean = committed(root, head, paths.filter((path) => !Object.hasOwn(dirty, path)));
    return clean && { ...clean, ...dirty };
  });
  if (!was || !is) return null;
  const changed = paths.filter((path) => was[path] !== is[path]).sort();
  return Object.fromEntries(changed.map((path) => [path, was[path] === null ? 'new' : is[path] === null ? 'deleted' : 'changed']));
}
