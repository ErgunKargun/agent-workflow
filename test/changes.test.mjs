import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { changedSince, snapshot } from '../scripts/changes.mjs';
import { currentBranch, defaultBranch, fileAt, locate, pushSettings } from '../scripts/git.mjs';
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

test('files that a lost commit had brought are changes too', (t) => {
  const home = folder(t);
  const origin = repository(join(home, 'origin'));
  origin.put('AGENTS.md', 'rules\n');
  origin.commit('rules');
  origin.run('clone', '-q', origin.root, join(home, 'clone'));
  const { root, git, put, commit } = workcopy(join(home, 'clone'));
  // The commit that is taken back may even be part of the default branch.
  const before = snapshot(root);
  git('reset', '-q', '--hard', 'HEAD~1');
  assert.deepEqual(changedSince(root, before, 'master'), { 'AGENTS.md': 'deleted' });
  git('reset', '-q', '--hard', 'origin/master');
  assert.deepEqual(changedSince(root, before, 'master'), {});
  // Another branch, whose commits are older than the role.
  git('switch', '-q', '-c', 'other', 'HEAD~1');
  put('c.txt', 'old\n');
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'old'], { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z' } });
  git('switch', '-q', 'master');
  const later = snapshot(root);
  git('reset', '-q', '--hard', 'other');
  assert.deepEqual(changedSince(root, later, 'master'), { 'AGENTS.md': 'deleted', 'c.txt': 'new' });
  // A branch without any commit has lost all of them.
  git('update-ref', '-d', 'HEAD');
  git('rm', '-rq', '--cached', '.');
  for (const name of ['a.txt', 'b.txt', 'c.txt']) rmSync(join(root, name));
  assert.deepEqual(changedSince(root, later, 'master'), { 'a.txt': 'deleted', 'b.txt': 'deleted', 'AGENTS.md': 'deleted' });
  // Own commits on top of a newer default branch are the same work.
  git('switch', '-q', '-C', 'feature', '--discard-changes', 'origin/master');
  put('a.txt', 'feature\n');
  commit('feature');
  const own = snapshot(root);
  origin.put('.github/ci.yml', 'x');
  origin.commit('master moved on');
  git('fetch', '-q', 'origin');
  git('rebase', '-q', 'origin/master');
  assert.deepEqual(changedSince(root, own, 'master'), {});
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

test('what is in a repository inside the working copy counts, not the date of its folder', (t) => {
  const { root, git } = repository(folder(t));
  const inner = repository(join(root, 'inner'));
  const empty = workcopy(join(root, 'without commits'));
  mkdirSync(empty.root);
  empty.git('init', '-q');
  empty.put('x.txt', 'one\n');
  let before = snapshot(root);
  const changes = () => { const found = changedSince(root, before, 'master'); before = snapshot(root); return found; };
  inner.put('a.txt', 'two\n');
  assert.deepEqual(changes(), { 'inner/': 'changed' });
  inner.put('a.txt', 'three\n');
  assert.deepEqual(changes(), { 'inner/': 'changed' });
  inner.commit('third');
  assert.deepEqual(changes(), { 'inner/': 'changed' });
  empty.put('x.txt', 'two\n');
  assert.deepEqual(changes(), { 'without commits/': 'changed' });
  assert.deepEqual(changes(), {});
  // The project can also hold only a link to a commit of it.
  git('add', 'inner');
  git('commit', '-q', '-m', 'linked');
  assert.deepEqual(changes(), { inner: 'new', 'inner/': 'deleted' });
  git('config', 'diff.ignoreSubmodules', 'all');
  inner.put('a.txt', 'four\n');
  assert.deepEqual(changes(), { inner: 'changed' });
  git('config', '--unset', 'diff.ignoreSubmodules');
  inner.commit('fourth');
  assert.deepEqual(changes(), { inner: 'changed' });
  git('commit', '-q', '-a', '-m', 'linked anew');
  assert.deepEqual(changes(), {});
  inner.put('a.txt', 'five\n');
  inner.commit('fifth');
  git('commit', '-q', '-a', '-m', 'both at once');
  assert.deepEqual(changes(), { inner: 'changed' });
  // One that is damaged proves nothing, whether the project knows it or not.
  before = snapshot(root);
  for (const { root: damaged } of [empty, inner]) {
    writeFileSync(join(damaged, '.git', 'index'), 'broken');
    assert.equal(changedSince(root, before, 'master'), null, damaged);
    rmSync(join(damaged, '.git', 'index'));
  }
});

test('a folder that took the place of a file', (t) => {
  const { root, git, put, commit } = repository(folder(t));
  const before = snapshot(root);
  rmSync(join(root, 'a.txt'));
  put('a.txt/inside.js', 'one\n');
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'deleted', 'a.txt/inside.js': 'new' });
  commit('replaced');
  assert.deepEqual(changedSince(root, before, 'master'), { 'a.txt': 'deleted', 'a.txt/inside.js': 'new' });
  const after = snapshot(root);
  git('reset', '-q', '--hard', before.head);
  assert.deepEqual(changedSince(root, after, 'master'), { 'a.txt': 'new', 'a.txt/inside.js': 'deleted' });
  // The folder can also come from the default branch, whose commits do not count. The lost file does.
  git('switch', '-q', '-c', 'incoming');
  put('notes/x.md', 'x');
  commit('notes');
  git('update-ref', 'refs/remotes/origin/master', 'HEAD');
  git('switch', '-q', 'master');
  put('notes', 'mine');
  const mine = snapshot(root);
  rmSync(join(root, 'notes'));
  git('merge', '-q', '--ff-only', 'origin/master');
  assert.deepEqual(changedSince(root, mine, 'master'), { notes: 'deleted' });
});

test('another working copy of the project inside this one is judged by its own runs', (t) => {
  const { root, git } = repository(folder(t));
  git('worktree', 'add', '-q', '-b', 'other', join(root, 'copies', 'other'));
  const before = snapshot(root);
  writeFileSync(join(root, 'copies', 'other', 'a.txt'), 'two\n');
  assert.deepEqual(changedSince(root, before, 'master'), {});
});

test('whether a file can be run and odd names are part of a change', { skip: process.platform === 'win32' && 'Windows knows neither' }, (t) => {
  const { root, git, put, commit } = repository(folder(t));
  const odd = ['"quoted".txt', 'two\nlines.txt', ':(glob)*.txt'];
  for (const name of odd) put(name, 'one\n');
  let before = snapshot(root);
  for (const name of odd) put(name, 'two\n');
  chmodSync(join(root, 'a.txt'), 0o755);
  const changed = Object.fromEntries(odd.map((name) => [name, 'changed']));
  assert.deepEqual(changedSince(root, before, 'master'), { ...changed, 'a.txt': 'changed' });
  symlinkSync('a.txt', join(root, 'link'));
  before = snapshot(root);
  commit('as they were');
  assert.deepEqual(changedSince(root, before, 'master'), {});
  // Where the file system knows no such mark, Git says so and it says nothing.
  git('config', 'core.fileMode', 'false');
  before = snapshot(root);
  chmodSync(join(root, 'a.txt'), 0o644);
  put('b.txt', 'two\n');
  chmodSync(join(root, 'b.txt'), 0o755);
  assert.deepEqual(changedSince(root, before, 'master'), { 'b.txt': 'changed' });
  before = snapshot(root);
  commit('b');
  assert.deepEqual(changedSince(root, before, 'master'), {});
  // A commit can have the mark all the same.
  git('update-index', '--chmod=+x', 'b.txt');
  git('commit', '-q', '-m', 'marked');
  before = snapshot(root);
  put('b.txt', 'three\n');
  commit('wrong');
  put('b.txt', 'two\n');
  assert.deepEqual(changedSince(root, before, 'master'), {});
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

test('knows whether the settings of Git send a push to another branch or tags along with it', (t) => {
  const home = folder(t);
  const { root, git } = repository(join(home, 'work'));
  git('init', '-q', '--bare', '-b', 'master', join(home, 'origin'));
  git('remote', 'add', 'origin', join(home, 'origin'));
  git('push', '-q', '-u', 'origin', 'HEAD:refs/heads/master');
  git('switch', '-q', '-c', 'feature', '--track', 'origin/master');
  git('-c', 'tag.gpgSign=false', 'tag', '-a', 'v1', '-m', 'v1');
  /** The branches and tags that a push from here would change, as Git itself says. */
  const reached = (...args) => {
    try {
      return git('push', '--porcelain', '--dry-run', ...args).split('\n').flatMap((line) => /:(refs\/\S+)/.exec(line)?.[1] ?? []);
    } catch {
      return [];
    }
  };
  const cases = [[[], true], [['push.default', 'simple'], true], [['push.default', 'current'], true], [['push.default', 'nothing'], true], [['push.default', 'upstream'], false],
    [['push.default', 'tracking'], false], [['push.default', 'matching'], false], [['remote.origin.push', 'refs/heads/feature:refs/heads/master'], false], [['remote.origin.mirror', 'true'], false],
    [['push.followTags', 'true'], false], [['push.followTags', 'yes'], false], [['push.followTags', 'false'], true], [['push.followTags', '0'], true]];
  for (const [setting, wanted] of cases) {
    if (setting.length) git('config', ...setting);
    assert.equal(pushSettings(root).plain, wanted, setting.join(' '));
    if (wanted) for (const args of [[], ['origin'], ['origin', 'HEAD'], ['origin', 'feature']]) assert.deepEqual(reached(...args).filter((name) => name !== 'refs/heads/feature'), [], `${setting.join(' ')}: ${args.join(' ')}`);
    else assert.ok([[], ['origin'], ['origin', 'feature']].some((args) => reached(...args).some((name) => name !== 'refs/heads/feature')), setting.join(' '));
    if (setting.length) git('config', '--unset', setting[0]);
  }
  // With these Git pushes the repositories inside this one as well.
  for (const [name, value, wanted] of [['push.recurseSubmodules', 'on-demand', false], ['push.recurseSubmodules', 'only', false], ['push.recurseSubmodules', 'check', true], ['submodule.recurse', 'true', false], ['submodule.recurse', 'false', true]]) {
    git('config', name, value);
    assert.equal(pushSettings(root).plain, wanted, `${name} ${value}`);
    git('config', '--unset', name);
  }
  writeFileSync(join(root, '.git', 'config'), '[push]\n\tfollowTags\n[alias]\n\tsend = push origin\n[alias "Up Load"]\n\tcommand = !git push\n');
  const { plain, short } = pushSettings(root);
  assert.equal(plain, false);
  assert.deepEqual([short.send, short['Up Load']], ['push origin', '!git push']);
  writeFileSync(join(root, '.git', 'config'), '[broken');
  assert.deepEqual(pushSettings(root), { plain: false, short: {} });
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
