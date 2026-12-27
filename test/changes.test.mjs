import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { changedSince, snapshot } from '../scripts/changes.mjs';
import { currentBranch, defaultBranch, fileAt, locate } from '../scripts/git.mjs';

function sandbox(t) {
  const folder = mkdtempSync(join(tmpdir(), 'aw-git-'));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  return folder;
}

/** A repository with one commit. `run` calls git, `put` writes a file. */
function repository(root) {
  mkdirSync(root, { recursive: true });
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const commit = (message, ...paths) => { run('add', '-A', ...paths); run('commit', '-q', '-m', message); };
  run('init', '-q', '-b', 'master');
  put('a.txt', 'one\n');
  put('b.txt', 'one\n');
  commit('first');
  return { root, run, put, commit };
}

test('nothing changed when only the past differs', (t) => {
  const { root, put, run } = repository(sandbox(t));
  put('a.txt', 'work of the user\n');
  put('new file.txt', 'x');
  const before = snapshot(root);
  assert.deepEqual(changedSince(root, before, 'master'), {});
  run('add', '-A');
  assert.deepEqual(changedSince(root, before, 'master'), {});
});

test('finds committed, uncommitted, new, deleted and undone changes', (t) => {
  const { root, put, commit } = repository(sandbox(t));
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
  const { root, put, commit } = repository(sandbox(t));
  const before = snapshot(root);
  put('a.txt', 'two\n');
  commit('wrong');
  put('a.txt', 'one\n');
  assert.deepEqual(changedSince(root, before, 'master'), {});
  commit('restored');
  assert.deepEqual(changedSince(root, before, 'master'), {});
});

test('a rename counts as two changed files', (t) => {
  const { root, commit } = repository(sandbox(t));
  const before = snapshot(root);
  renameSync(join(root, 'a.txt'), join(root, 'c.txt'));
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'deleted', 'c.txt': 'new' });
  commit('moved');
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'deleted', 'c.txt': 'new' });
});

test('merging the default branch is no change, settling a conflict is one', (t) => {
  const folder = sandbox(t);
  const origin = repository(join(folder, 'origin'));
  origin.run('clone', '-q', origin.root, join(folder, 'clone'));
  const clone = { ...repositoryAt(join(folder, 'clone')) };
  clone.run('switch', '-q', '-c', 'feature');
  clone.put('b.txt', 'feature\n');
  clone.commit('feature');
  const before = snapshot(clone.root);
  origin.put('.github/ci.yml', 'x');
  origin.put('b.txt', 'master\n');
  origin.commit('master moved on');
  clone.run('fetch', '-q', 'origin');
  assert.throws(() => clone.run('merge', '-q', 'origin/master'));
  clone.put('b.txt', 'both\n');
  clone.commit('merged');
  assert.deepEqual(changedSince(clone.root, before, 'master'), { 'b.txt': 'changed' });
});

function repositoryAt(root) {
  const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  return { root, run, put, commit: (message) => { run('add', '-A'); run('commit', '-q', '-m', message); } };
}

test('a repository without commits and a folder that is none', (t) => {
  const folder = sandbox(t);
  assert.equal(snapshot(folder), null);
  assert.equal(changedSince(folder, null, 'master'), null);
  execFileSync('git', ['init', '-q', folder]);
  const before = snapshot(folder);
  assert.deepEqual(before.dirty, {});
  writeFileSync(join(folder, 'a.txt'), 'x');
  assert.deepEqual(changedSince(folder, before, 'master'), { 'a.txt': 'new' });
});

test('finds the working copy, its shared data and its branch, also in a worktree', (t) => {
  const folder = sandbox(t);
  const { root, run } = repository(join(folder, 'main'));
  mkdirSync(join(root, 'deep', 'er'), { recursive: true });
  const main = locate(join(root, 'deep', 'er'));
  assert.equal(currentBranch(main), 'master');
  run('worktree', 'add', '-q', '-b', 'side', join(folder, 'tree'));
  const tree = locate(join(folder, 'tree'));
  assert.equal(tree.common, main.common);
  assert.notEqual(tree.root, main.root);
  assert.equal(currentBranch(tree), 'side');
  run('checkout', '-q', '--detach');
  assert.equal(currentBranch(locate(root)), null);
  assert.equal(locate(folder), null);
  assert.equal(locate(join(folder, 'missing')), null);
});

test('knows the default branch and reads files from it, not from the working copy', (t) => {
  const folder = sandbox(t);
  const origin = repository(join(folder, 'origin'));
  assert.equal(defaultBranch(origin.root), null);
  origin.run('clone', '-q', origin.root, join(folder, 'clone'));
  const { root, run, put } = repositoryAt(join(folder, 'clone'));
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
  // Without a name from GitHub and with both usual names there is nothing to guess.
  run('update-ref', 'refs/remotes/origin/main', 'HEAD');
  run('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  assert.deepEqual(defaultBranch(root), { branch: null, commit: null });
});
