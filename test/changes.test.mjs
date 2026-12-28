import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { ANSWERS, answers } from '../scripts/answers.mjs';
import { changedCopies, changedSince, snapshot } from '../scripts/changes.mjs';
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

test('ignored files count where a rule guards them, and what programs leave behind does not', (t) => {
  const { root, put, commit } = repository(folder(t));
  const guards = ['.claude/**', '.env*', '!.claude/agents/coder.md'];
  put('.gitignore', '.claude/\n.env*\nnode_modules/\n*.log\n');
  commit('ignored');
  const all = ['.claude/settings.json', '.claude/skills/x/SKILL.md', '.claude/agents/coder.md', '.env', 'pkg/.env.local', 'node_modules/p/.env', 'node_modules/p/i.js', 'a.log'];
  for (const path of all) put(path, 'one\n');
  let before = snapshot(root, guards);
  assert.deepEqual(changedSince(root, before, 'master'), {});
  for (const path of all) put(path, 'two\n');
  put('.claude/hooks/new.mjs', 'x');
  assert.deepEqual(changedSince(root, before, 'master'), { '.claude/hooks/new.mjs': 'new', '.claude/settings.json': 'changed', '.claude/skills/x/SKILL.md': 'changed', '.env': 'changed', 'pkg/.env.local': 'changed' });
  // Without rules only what Git shows counts, as in the record of a run that an older version began.
  assert.deepEqual(changedSince(root, { ...before, guards: undefined, hidden: undefined }, 'master'), {});
  before = snapshot(root, guards);
  for (const path of ['.claude', '.env', 'node_modules']) rmSync(join(root, path), { recursive: true });
  assert.deepEqual(changedSince(root, before, 'master'), { '.claude/hooks/new.mjs': 'deleted', '.claude/settings.json': 'deleted', '.claude/skills/x/SKILL.md': 'deleted', '.env': 'deleted' });
});

test('in a folder that is ignored as a whole those rules count that name a place there', (t) => {
  const { root, put, commit } = repository(folder(t));
  put('.gitignore', 'secrets/\nout/\nnode_modules/\ndeep/in/\nacceptance/\n');
  commit('ignored');
  for (const path of ['secrets/key.json', 'secrets/sub/key.json', 'secrets/LICENSE', 'out/a/b/key.json', 'node_modules/key.json', 'node_modules/p/LICENSE', 'deep/in/key.json', 'acceptance/a.js']) put(path, 'one\n');
  const key = 'secrets/key.json';
  for (const [guards, found] of [
    [[key], [key]],
    [['/Secrets/KEY.json'], [key]],
    [['secrets/k*'], [key]],
    [['secrets/*/key.json'], ['secrets/sub/key.json']],
    [['*/key.json'], ['node_modules/key.json', key]],
    [['out/**/key.json'], ['out/a/b/key.json']],
    [['out/a**'], ['out/a/b/key.json']],
    [['deep/in/key.json', 'out/a/key.json', 'deep/key.json', 'deep/other/key.json'], ['deep/in/key.json']],
    [['secrets/**', '!secrets/sub/**'], ['secrets/LICENSE', key]],
    [['**/acceptance/**'], ['acceptance/a.js']],
    // A rule for every folder does not mean what programs leave behind, also beside one that names a place.
    [['key.json', '**/key.json', 'LICENSE*'], []],
    [[key, 'LICENSE*'], [key]],
  ]) assert.deepEqual(Object.keys(snapshot(root, guards).hidden).sort(), found.sort(), guards.join(' '));
});

test('what the user allowed for good is no change of the settings, everything else there is one', (t) => {
  const { root, put, commit } = repository(folder(t));
  const save = (settings) => put(ANSWERS, typeof settings === 'string' ? settings : JSON.stringify(settings));
  const allow = ['Bash(npm test:*)'];
  for (const ignored of [false, true]) {
    if (ignored) { put('.gitignore', `${ANSWERS}\n`); commit('ignored'); }
    rmSync(join(root, '.claude'), { recursive: true, force: true });
    const [none, change] = [snapshot(root, ['.claude/**']), (before) => changedSince(root, before, 'master')];
    assert.deepEqual(answers(root).allowed, []);
    save({ permissions: { allow, deny: [], additionalDirectories: ['/x'] } });
    assert.deepEqual([change(none), answers(root).allowed], [{}, [...allow, '/x']]);
    const before = snapshot(root, ['.claude/**']);
    for (const other of [{ disableAllHooks: true }, { permissions: { allow, defaultMode: 'bypassPermissions' } }, '{"permissions":{"allow":"all"}}', 'broken']) {
      save(other);
      assert.deepEqual([change(none), change(before)], [{ [ANSWERS]: 'new' }, { [ANSWERS]: 'new' }], JSON.stringify(other));
    }
    const off = snapshot(root, ['.claude/**']);
    save({ permissions: { allow } });
    assert.deepEqual(change(off), { [ANSWERS]: 'deleted' });
  }
  // In a commit it is a file like any other.
  commit('kept', '-f', ANSWERS);
  const before = snapshot(root, ['.claude/**']);
  save({ permissions: { allow: [...allow, 'Bash(ls:*)'] } });
  assert.deepEqual(changedSince(root, before, 'master'), {});
  commit('changed');
  assert.deepEqual(changedSince(root, before, 'master'), { [ANSWERS]: 'changed' });
});

test('other working copies of the project inside this one are looked at on their own', (t) => {
  const { root, git, put, commit } = repository(join(folder(t), 'work'));
  put('.gitignore', 'hidden/\n.env\n');
  commit('ignored');
  const [shown, hidden, late] = ['copies/shown', 'hidden/copy', 'copies/late'].map((path) => join(root, path));
  for (const path of [shown, hidden]) git('worktree', 'add', '-q', '-b', basename(path), path);
  put('hidden/copy/open.txt', 'work nobody has committed\n');
  rmSync(join(hidden, 'b.txt'));
  // One beside this folder is none of its business.
  git('worktree', 'add', '-q', '-b', 'beside', `${root}-2`);
  const before = snapshot(root, ['.env']);
  const copies = (minutes = 1) => changedCopies(root, before, 'master', Date.now() + minutes * 60_000);
  assert.deepEqual([changedSince(root, before, 'master'), copies()], [{}, { [shown]: {}, [hidden]: {} }]);
  writeFileSync(join(shown, 'a.txt'), 'two\n');
  put('hidden/copy/.env', 'KEY=1\n');
  assert.deepEqual(copies(), { [shown]: { 'a.txt': 'changed' }, [hidden]: { '.env': 'new' } });
  // One that was made meanwhile. Claude Code puts the ignored files of the user into it.
  git('worktree', 'add', '-q', '-b', 'late', late);
  put('copies/late/.env', 'KEY=1\n');
  assert.deepEqual(copies()[late], {});
  put('copies/late/c.txt', 'one\n');
  assert.deepEqual(copies()[late], { 'c.txt': 'new' });
  // Its commits count as well, unless they were there before.
  workcopy(late).commit('from here');
  assert.deepEqual([copies()[late], copies(-1)[late]['c.txt']], [{}, 'new']);
  assert.deepEqual(changedSince(root, before, 'master'), {});
  // Of one that is gone only the work is missed that no commit has.
  git('worktree', 'remove', '--force', shown);
  rmSync(hidden, { recursive: true });
  assert.deepEqual([copies()[shown], copies()[hidden]], [{}, { 'open.txt': 'deleted' }]);
  // One that cannot be read proves nothing.
  writeFileSync(join(root, '.git', 'worktrees', 'late', 'index'), 'broken');
  assert.equal(copies()[late], null);
});

test('of a copy that is gone the ignored files that count are missed as well', (t) => {
  const { root, git, put, commit } = repository(folder(t));
  put('.gitignore', '.env*\npackages/\n');
  commit('ignored');
  // As on Windows, where Git also names a file that differs from its commit only in the ends of its lines.
  git('config', 'core.autocrlf', 'true');
  const [other, broken] = ['copies/other', 'copies/broken'].map((path) => join(root, path));
  for (const path of [other, broken]) git('worktree', 'add', '-q', '-b', basename(path), path);
  // Claude Code gives a new copy the ignored files of the user and removes it again. Nothing is lost with those.
  for (const path of ['.env', 'copies/other/.env', 'copies/other/packages/x.js']) put(path, 'KEY=1\n');
  put('copies/other/.env.local', 'KEY=2\n');
  put('copies/other/a.txt', 'one\n');
  writeFileSync(join(root, '.git', 'worktrees', 'broken', 'index'), 'broken');
  const before = snapshot(root, ['.env*']);
  assert.deepEqual(Object.keys(before.copies[other].dirty), ['a.txt']);
  const copies = () => changedCopies(root, before, 'master', Date.now() + 60_000);
  assert.deepEqual(copies(), { [other]: {}, [broken]: null });
  for (const path of [other, broken]) rmSync(path, { recursive: true });
  // Nobody knows what was in one that could not be read before.
  assert.deepEqual(copies(), { [other]: { '.env.local': 'deleted' }, [broken]: null });
  before.copies[other].head = '1'.repeat(40);
  assert.equal(copies()[other], null);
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
