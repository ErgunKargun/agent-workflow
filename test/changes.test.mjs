import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { changedSince, snapshot } from '../scripts/changes.mjs';
import { currentBranch, defaultBranch, fileAt, locate } from '../scripts/git.mjs';
import { folder, workcopy } from './support.mjs';

/** A repository with one commit. */
function repository(root) {
  mkdirSync(root, { recursive: true });
  const copy = workcopy(root);
  copy.git('init', '-q', '-b', 'master');
  copy.put('a.txt', 'one\n');
  copy.put('b.txt', 'one\n');
  copy.commit('first');
  return { ...copy, run: copy.git };
}

test('nothing changed when only the past differs', (t) => {
  const { root, put, run } = repository(folder(t));
  put('a.txt', 'work of the user\n');
  put('new file.txt', 'x');
  const before = snapshot(root);
  assert.deepEqual(changedSince(root, before, 'master'), {});
  run('add', '-A');
  assert.deepEqual(changedSince(root, before, 'master'), {});
});

test('finds committed, uncommitted, new, deleted and undone changes', (t) => {
  const { root, put, commit } = repository(folder(t));
  put('mine.txt', 'user');
  put('b.txt', 'user\n');
  const before = snapshot(root);
  put('dir/ş ç.txt', 'x');
  commit('new', 'dir');
  put('a.txt', 'two\n');
  rmSync(join(root, 'mine.txt'));
  put('b.txt', 'one\n');
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'changed', 'b.txt': 'changed', 'dir/ş ç.txt': 'new', 'mine.txt': 'deleted' });
});

test('a change that was taken back is no change', (t) => {
  const { root, put, commit } = repository(folder(t));
  const before = snapshot(root);
  put('a.txt', 'two\n');
  commit('wrong');
  put('a.txt', 'one\n');
  assert.deepEqual(changedSince(root, before, 'master'), {});
  commit('restored');
  assert.deepEqual(changedSince(root, before, 'master'), {});
});

test('a rename counts as two changed files', (t) => {
  const { root, commit } = repository(folder(t));
  const before = snapshot(root);
  renameSync(join(root, 'a.txt'), join(root, 'c.txt'));
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'deleted', 'c.txt': 'new' });
  commit('moved');
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'deleted', 'c.txt': 'new' });
});

test('merging the default branch is no change, settling a conflict is one', (t) => {
  const home = folder(t);
  const origin = repository(join(home, 'origin'));
  origin.run('clone', '-q', origin.root, join(home, 'clone'));
  const clone = workcopy(join(home, 'clone'));
  clone.git('switch', '-q', '-c', 'feature');
  clone.put('b.txt', 'feature\n');
  clone.commit('feature');
  const before = snapshot(clone.root);
  origin.put('.github/ci.yml', 'x');
  origin.put('b.txt', 'master\n');
  origin.commit('master moved on');
  clone.git('fetch', '-q', 'origin');
  assert.throws(() => clone.git('merge', '-q', 'origin/master'));
  clone.put('b.txt', 'both\n');
  clone.commit('merged');
  assert.deepEqual(changedSince(clone.root, before, 'master'), { 'b.txt': 'changed' });
});

test('links and repositories inside the working copy are watched too', { skip: process.platform === 'win32' && 'links to files need special rights on Windows' }, (t) => {
  const { root, put } = repository(folder(t));
  symlinkSync('a.txt', join(root, 'link'));
  repository(join(root, 'inner'));
  const before = snapshot(root);
  assert.deepEqual(changedSince(root, before, 'master'), {});
  rmSync(join(root, 'link'));
  symlinkSync('b.txt', join(root, 'link'));
  put('b.txt', 'two\n');
  assert.deepEqual(changedSince(root, before, 'master'), { 'b.txt': 'changed', link: 'changed' });
});

test('a history that cannot be read is no proof that nothing changed', (t) => {
  const { root } = repository(folder(t));
  assert.equal(changedSince(root, { ...snapshot(root), head: 'f'.repeat(40) }, 'master'), null);
});

test('a repository without commits and a folder that is none', (t) => {
  const home = folder(t);
  assert.equal(snapshot(home), null);
  assert.equal(changedSince(home, null, 'master'), null);
  execFileSync('git', ['init', '-q', home]);
  const before = snapshot(home);
  assert.deepEqual(before.dirty, {});
  writeFileSync(join(home, 'a.txt'), 'x');
  assert.deepEqual(changedSince(home, before, 'master'), { 'a.txt': 'new' });
});

test('finds the working copy, its shared data and its branch, also in a worktree', (t) => {
  const home = folder(t);
  const { root, run } = repository(join(home, 'main'));
  mkdirSync(join(root, 'deep', 'er'), { recursive: true });
  const main = locate(join(root, 'deep', 'er'));
  assert.equal(currentBranch(main), 'master');
  run('worktree', 'add', '-q', '-b', 'side', join(home, 'tree'));
  const tree = locate(join(home, 'tree'));
  assert.equal(tree.common, main.common);
  assert.notEqual(tree.root, main.root);
  assert.equal(currentBranch(tree), 'side');
  run('checkout', '-q', '--detach');
  assert.equal(currentBranch(locate(root)), null);
  assert.equal(locate(home), null);
  assert.equal(locate(join(home, 'missing')), null);
});

test('knows the default branch and reads files from it, not from the working copy', (t) => {
  const home = folder(t);
  const origin = repository(join(home, 'origin'));
  assert.equal(defaultBranch(origin.root), null);
  origin.run('clone', '-q', origin.root, join(home, 'clone'));
  const { root, git: run, put } = workcopy(join(home, 'clone'));
  origin.run('branch', '-m', 'trunk');
  origin.put('a.txt', 'newest\n');
  origin.commit('moved on');
  put('a.txt', 'local\n');
  assert.equal(defaultBranch(root).branch, 'master');
  const { branch, commit } = defaultBranch(root, { online: true });
  assert.equal(branch, 'trunk');
  assert.equal(fileAt(root, commit, 'a.txt'), 'newest\n');
  assert.equal(fileAt(root, commit, 'missing.txt'), undefined);
  assert.equal(fileAt(root, 'f'.repeat(40), 'a.txt'), null);
  // Without a connection the last known state counts.
  run('remote', 'set-url', 'origin', join(home, 'gone'));
  assert.deepEqual(defaultBranch(root, { online: true, known: 'trunk' }), { branch: 'trunk', commit });
  // Without a name from GitHub and with both usual names there is nothing to guess.
  run('update-ref', 'refs/remotes/origin/main', 'HEAD');
  run('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  assert.deepEqual(defaultBranch(root), { branch: null, commit: null });
});
