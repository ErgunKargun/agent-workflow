/** The branches of a working copy and of GitHub: what they hold, how they are checked out and how they get there. It knows nothing of work items. */
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { attempt, commitOf, currentBranch, git, KEEP_IGNORED, locate, NO_HOOKS, ONLY_THIS } from './git.mjs';
import { workingIn } from './policy.mjs';
import { readRuns } from './runs.mjs';

/** Some file names for a sentence. */
export const list = (paths) => paths.slice(0, 10).join(', ') + (paths.length > 10 ? ` ve ${paths.length - 10} dosya daha` : '');

/** Files that would get mixed into other work when the branch changes. The documents of work items have their own rules. */
export function openChanges(root) {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (status === null) throw new Error('Çalışma kopyasının durumu okunamadı.');
  return status.split('\0').filter(Boolean).map((entry) => entry.slice(3)).filter((path) => !path.startsWith('.agentic/work/'));
}

/** Stops when the copy holds something nobody has committed yet. Only the user knows what it is. */
export function requireClean(root) {
  const changed = openChanges(root);
  if (changed.length) throw new Error(`Çalışma kopyasında commit edilmemiş değişiklikler var: ${list(changed)}. Bunların ne olacağını kullanıcıya sor.`);
}

/**
 * Stops when the copy would show something else while a role works there. The role would go on with the files of other work, and commit to its branch.
 * @param name the branch it would show, or nothing when that is no branch
 */
export function requireIdle({ root, folder }, name) {
  if (name && currentBranch(locate(root)) === name) return;
  const [found] = workingIn(readRuns(folder), root, Date.now());
  if (found) throw new Error(`${found.role} bu kopyada hâlâ çalışıyor görünüyor (${found.id}), bu yüzden dal değişmez. Bitmesini bekle. Gerçekten durduysa kaydını kapat: aw runs end ${found.id}`);
}

/**
 * What this copy and GitHub have of a branch, read just now, together with the newest default branch.
 * @returns `isUsed` when it has commits the default branch does not have, `tip` its newest commit or null when the two have gone different ways
 */
export async function look({ root, defaultBranch: base }, name) {
  if (git(root, ['check-ref-format', '--branch', name]) === null || ['master', 'main', base].includes(name)) throw new Error(`"${name}" iş dalı olamaz.`);
  const [main, here, there] = [`refs/remotes/origin/${base}`, `refs/heads/${name}`, `refs/remotes/origin/${name}`];
  const fetch = (branch) => attempt(root, `${branch} dalının son hâli alınamadı`, ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  await fetch(base);
  const isThere = (await attempt(root, 'GitHub\'daki dallar okunamadı', ['ls-remote', 'origin', here])) !== '';
  if (isThere) await fetch(name);
  const refs = [...(commitOf(root, here) ? [here] : []), ...(isThere ? [there] : [])];
  const own = (ref) => Number(git(root, ['rev-list', '--count', ref, '--not', main]) ?? 1);
  const newest = refs.find((ref) => refs.every((other) => git(root, ['merge-base', '--is-ancestor', other, ref]) !== null));
  return { name, main, there, isHere: refs.includes(here), isThere, exists: refs.length > 0, isUsed: refs.some(own), tip: newest ? commitOf(root, newest) : null, own };
}

/**
 * Checks out a branch with everything GitHub has of it. One without own commits, or whose commits are all merged, starts at the newest default branch.
 * @param change switches the working copy with these arguments for `git switch`
 */
export async function checkOut(project, { name, main, there, isHere, isThere, own }, change = (args) => attempt(project.root, `${name} dalına geçilemedi`, ['switch', '--quiet', KEEP_IGNORED, ...args])) {
  const { root } = project;
  requireIdle(project, name);
  if (currentBranch(locate(root)) !== name) await change(isHere ? [name] : isThere ? ['-c', name, '--track', `origin/${name}`] : ['-c', name, '--no-track', main]);
  if (isHere && isThere) await attempt(root, `${name} GitHub'daki hâline getirilemedi`, ['merge', '--quiet', '--ff-only', KEEP_IGNORED, there]);
  if (own('HEAD') === 0) await attempt(root, `${name} güncel varsayılan dala alınamadı`, ['merge', '--quiet', '--ff-only', KEEP_IGNORED, main]);
}

/** Commits these files and nothing else. The hooks of the project do not run; its checks on GitHub decide. */
export async function commitFiles(root, paths, message) {
  // A file that is gone can no longer be added, but the commit takes it.
  const there = paths.filter((path) => lstatSync(join(root, path), { throwIfNoEntry: false }));
  if (there.length) await attempt(root, 'Dosyalar eklenemedi', ['--literal-pathspecs', 'add', '--', ...there]);
  await attempt(root, 'Dosyalar commit edilemedi', [...NO_HOOKS, '--literal-pathspecs', 'commit', '--quiet', '-m', message, '--', ...paths]);
}

export const push = (root, branch) => attempt(root, `${branch} dalı gönderilemedi`, ['push', '--quiet', ...ONLY_THIS, '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);
