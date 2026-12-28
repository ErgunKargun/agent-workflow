import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readlinkSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { ANSWERS, answers } from './answers.mjs';
import { git, locate } from './git.mjs';
import { allowed, reaches } from './globs.mjs';

const hash = (text) => createHash('sha256').update(text).digest('hex');

/** Whether Git watches if a file can be run. It does not on Windows and on some drives. */
const watchesMode = (root) => git(root, ['config', '--type=bool', 'core.fileMode'])?.trim() !== 'false';

/** What a repository inside of the working copy holds, of which Git names only the folder. Null for any other folder, undefined when it cannot be read. */
function nested(root, folder) {
  const [outer, place] = [locate(root), locate(folder)];
  if (!outer || !place) return undefined;
  if (place.root === outer.root) return null;
  const state = look(place.root);
  if (!state) return undefined;
  // Without changes it is what the project keeps of it: a link to its commit.
  return state.head && Object.keys(state.dirty).length === 0 ? `160000 ${state.head}` : hash(JSON.stringify(state));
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

/** The folders of the other working copies of this repository that lie inside of this one. Git shows each only as a folder, or not at all. */
function copiesIn(root) {
  if (!existsSync(join(locate(root)?.common ?? root, 'worktrees'))) return [];
  const list = git(root, ['worktree', 'list', '--porcelain']);
  return list && [...list.matchAll(/^worktree (.+)$/gm)].map(([, path]) => locate(path)?.root).filter((copy) => copy?.startsWith(root + sep));
}

/**
 * The ignored files that the rules are about. Git names a folder that is ignored as a whole only by itself.
 * In there is mostly what programs leave behind, so a rule for every folder does not count, only one that covers that folder or names a place in it.
 */
function guarded(root, ignored, guards) {
  const files = ignored.filter((path) => !path.endsWith('/') && allowed(guards, path));
  for (const folder of ignored.filter((path) => path.endsWith('/'))) {
    const about = guards.filter((rule) => rule.startsWith('!') || allowed([rule], `${folder}x`) || reaches(rule, folder));
    if (about.every((rule) => rule.startsWith('!'))) continue;
    const inside = git(root, ['--literal-pathspecs', 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', folder]);
    if (inside === null) return null;
    files.push(...inside.split('\0').filter((path) => path && allowed(about, path)));
  }
  return files;
}

/**
 * What one working copy looks like now: the commit, every file that differs from it, and the ignored files that count.
 * @param guards rules for those. What programs leave behind, such as packages, changes all the time. Without rules the copy is only a folder of another project
 */
function look(root, guards) {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none', '--no-renames', ...(guards?.length ? ['--ignored=matching'] : [])]);
  if (status === null) return null;
  const entries = status.split('\0').filter(Boolean);
  const paths = (wanted) => entries.filter((entry) => entry.startsWith('!! ') === wanted).map((entry) => entry.slice(3));
  const copies = guards && entries.some((entry) => entry.endsWith('/')) ? copiesIn(root) : [];
  const ignored = guarded(root, paths(true), guards);
  if (!copies || !ignored) return null;
  const settings = allowed(guards ?? [], ANSWERS);
  const [dirty, hidden] = [paths(false), ignored].map((list) => fingerprints(root, list.filter((path) => !(settings && path === ANSWERS) && !copies.includes(resolve(root, path)))));
  if (!dirty || !hidden) return null;
  // Claude Code adds to the answers while a role works. The main session hears of them on another way.
  const { rest } = settings ? answers(root) : {};
  if (rest) hidden[ANSWERS] = hash(rest);
  return { head: git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])?.trim() ?? null, dirty, hidden, guards };
}

/**
 * What a working copy looks like now, together with the other copies of the project inside of it.
 * @param guards rules for the ignored files that count, see guardsOf in policy.mjs
 * @returns {{ head: string | null, dirty: Record<string, string | null>, hidden: Record<string, string>, copies: Record<string, object> } | null} null when it cannot be read
 */
export function snapshot(root, guards = []) {
  const [own, copies] = [look(root, guards), copiesIn(root)];
  return own && copies && { ...own, copies: Object.fromEntries(copies.map((copy) => [copy, look(copy, guards)])) };
}

/**
 * Files of one working copy whose content differs from the snapshot because of new commits, lost commits or uncommitted changes.
 * Commits that came in from the default branch do not count; files settled by hand during such a merge do.
 * @param made with this time only what was written since then counts: a branch that was there before may be checked out
 * @returns {Record<string, 'new' | 'deleted' | 'changed'> | null} null when it cannot be read
 */
export function changedSince(root, before, defaultBranch, made) {
  const now = before && look(root, before.guards ?? []);
  if (!now) return null;
  const base = `refs/remotes/origin/${defaultBranch}`;
  const known = defaultBranch && git(root, ['rev-parse', '--verify', '--quiet', base]) !== null;
  /** Files that the commits up to one of two states touched and those up to the other did not. */
  const touched = (to, from, ...more) => (to === null || to === from ? '' : git(root, ['log', '-c', '-z', '--format=', '--name-only', '--no-renames', from ? `${from}..${to}` : to, ...more]));
  const exceptions = known ? ['--not', base] : [];
  // After a reset or on another branch commits are missing as well. Those of the default branch are no exception then.
  const commits = made === undefined ? [touched(now.head, before.head, ...exceptions), touched(before.head, now.head)] : [touched(now.head, before.head, `--since=@${Math.floor(made / 1000)} +0000`, ...exceptions)];
  if (commits.includes(null)) return null;
  const paths = [...new Set([...commits.join('\0').split('\0').map((path) => path.replace(/^\n+/, '')).filter(Boolean), ...[before, now].flatMap(({ dirty, hidden }) => Object.keys({ ...dirty, ...hidden }))])];
  const [was, is] = [before, now].map(({ head, dirty, hidden }) => {
    const found = { ...dirty, ...hidden };
    const clean = committed(root, head, paths.filter((path) => !Object.hasOwn(found, path)));
    return clean && { ...clean, ...found };
  });
  if (!was || !is) return null;
  const changed = paths.filter((path) => was[path] !== is[path]).sort();
  return Object.fromEntries(changed.map((path) => [path, was[path] === null ? 'new' : is[path] === null ? 'deleted' : 'changed']));
}

/**
 * The same for the other copies of the project inside of this one, by their folders. Another session may work there, so commits that were made before count for nobody.
 * @returns {Record<string, ReturnType<typeof changedSince>> | null}
 */
export function changedCopies(root, { copies, guards, hidden }, defaultBranch, made) {
  const now = copiesIn(root);
  if (!now) return null;
  const changes = (copy) => {
    // Claude Code brings ignored files of the user into a new copy, so those are nobody's change.
    if (!Object.hasOwn(copies ?? {}, copy)) return changedSince(copy, { head: null, dirty: {}, guards: [] }, defaultBranch, made);
    if (now.includes(copy)) return changedSince(copy, copies[copy], defaultBranch, made);
    if (!copies[copy]) return null;
    // Of one that is gone only the work is lost that its commit does not have. An ignored file that is the same here was only a copy.
    const left = { ...copies[copy].dirty, ...copies[copy].hidden };
    const clean = committed(root, copies[copy].head, Object.keys(left));
    return clean && Object.fromEntries(Object.entries(left).filter(([path, print]) => print && ![clean[path], hidden[path]].includes(print)).map(([path]) => [path, 'deleted']));
  };
  return Object.fromEntries([...new Set([...Object.keys(copies ?? {}), ...now])].map((copy) => [copy, changes(copy)]));
}
