import { lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.mjs';

/** Fingerprints of files in the working copy, comparable with the blob names of git. A missing file has null. */
function fingerprints(root, paths) {
  const result = {};
  const files = [];
  for (const path of paths) {
    const entry = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!entry) result[path] = null;
    else if (entry.isSymbolicLink()) result[path] = `link:${readlinkSync(join(root, path))}`;
    else if (!entry.isFile() || path.includes('\n')) result[path] = `${entry.size}:${entry.mtimeMs}`;
    else files.push(path);
  }
  const names = files.length ? git(root, ['hash-object', '--stdin-paths'], { input: files.join('\n') })?.trim().split('\n') : [];
  if (names?.length !== files.length) return null;
  files.forEach((path, i) => { result[path] = names[i]; });
  return result;
}

/** Fingerprints of files as a commit has them. */
function committed(root, commit, paths) {
  if (!commit || paths.length === 0) return Object.fromEntries(paths.map((path) => [path, null]));
  const lines = git(root, ['cat-file', '--batch-check=%(objectname)'], { input: paths.map((path) => `${commit}:${path}`).join('\n') })?.trim().split('\n');
  return lines?.length === paths.length ? Object.fromEntries(paths.map((path, i) => [path, / missing$/.test(lines[i]) ? null : lines[i]])) : null;
}

/**
 * What a working copy looks like now: the commit and every file that differs from it.
 * @returns {{ head: string | null, dirty: Record<string, string | null> } | null} null when it cannot be read
 */
export function snapshot(root) {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (status === null) return null;
  const dirty = fingerprints(root, status.split('\0').filter(Boolean).map((entry) => entry.slice(3)));
  return dirty && { head: git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])?.trim() ?? null, dirty };
}

/**
 * Files whose content differs from the snapshot because of new commits, lost commits or uncommitted changes.
 * Commits that came in from the default branch do not count; files settled by hand during such a merge do.
 * @returns {Record<string, 'new' | 'deleted' | 'changed'> | null} null when it cannot be read
 */
export function changedSince(root, before, defaultBranch) {
  const now = before && snapshot(root);
  if (!now) return null;
  const base = `refs/remotes/origin/${defaultBranch}`;
  const known = defaultBranch && git(root, ['rev-parse', '--verify', '--quiet', base]) !== null;
  /** Files that the commits up to one of two states touched and those up to the other did not. */
  const touched = (to, from, ...more) => (to === null || to === from ? '' : git(root, ['log', '-c', '-z', '--format=', '--name-only', '--no-renames', from ? `${from}..${to}` : to, ...more]));
  // After a reset or on another branch commits are missing as well. Those of the default branch are no exception then.
  const commits = [touched(now.head, before.head, ...(known ? ['--not', base] : [])), touched(before.head, now.head)];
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
