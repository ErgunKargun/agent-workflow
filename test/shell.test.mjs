import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands } from '../scripts/shell.mjs';

const argv = (text) => commands(text)?.map((c) => c.argv.join(' ')) ?? null;

test('reads the commands that really run', () => {
  for (const [text, expected] of [
    ['git push origin master', ['git push origin master']],
    ['npm test && git push', ['npm test', 'git push']],
    ['a; b | c & d\ne', ['a', 'b', 'c', 'd', 'e']],
    ["git commit -m 'one two'", ['git commit -m one two']],
    ['git pu\\sh or"igi"n', ['git push origin']],
    ['git push \\\n  origin x', ['git push origin x']],
    ['A=1 B="x y" git push', ['git push']],
    ['/usr/bin/git push', ['git push']],
    ['& "C:\\Program Files\\Git\\cmd\\git.exe" push', ['git push']],
    ['sudo -E env X=1 timeout 10s git push', ['git push']],
    ['echo a | xargs -n 1 -I {} git push origin {}', ['echo a', 'git push origin {}']],
    ['if true; then git push; fi', ['true', 'git push']],
    ['{ git push; }', ['git push']],
    ['! git push', ['git push']],
    ['(cd a && git push)', ['cd a', 'git push']],
    ['bash -lc "git push && ls"', ['git push', 'ls']],
    ["sh -c 'bash -c \"git push\"'", ['git push']],
    ['eval "git push"', ['git push']],
    ['echo "$(git push)" `gh pr merge 1`', ['git push', 'gh pr merge 1']],
    ['x=$(git push)', ['git push']],
    ['npm test 2>&1 >/dev/null; git push', ['npm test', 'git push']],
    ["bash <<'EOF'\ngit push\nEOF\nls", ['bash', 'git push', 'ls']],
    ['cat <<EOF\n$(git push)\nEOF', ['git push', 'cat']],
    ['git push # origin', ['git push']],
    ['ls "\\"" && git push', ['ls "', 'git push']],
    ['ls ${x:-"a b"} && git push', ['ls ${x:-"a b"}', 'git push']],
  ]) assert.deepEqual(argv(text)?.map((c) => c.replace(/\s*\$\(\)/g, '')).filter((c) => c && !/^echo$/.test(c)).sort(), [...expected].sort(), text);
});

test('text that only mentions a command is no command', () => {
  for (const text of [
    'git commit -m "Explain git push origin master; gh pr merge"',
    "echo 'gh pr merge 1 && git push'",
    "cat > notes.md <<'EOF'\ngit push origin master\n$(gh pr merge 1)\nEOF",
    'ls # git push origin master',
    'grep -rn "gh pr merge" docs',
    'echo "\\$(git push) \\`gh pr merge 1\\`"',
    'cat <<EOF\n\\$(git push)\nEOF',
  ]) assert.equal(argv(text).some((c) => /^(git push|gh )/.test(c)), false, text);
});

test('marks what it cannot know', () => {
  assert.deepEqual(argv('git push origin "$(git branch --show-current)"').at(-1), 'git push origin $()');
  assert.deepEqual(argv('git push origin $B ${B}'), ['git push origin $B ${B}']);
  for (const text of ["echo 'open", 'echo "open', 'echo $(ls', 'echo `ls', 'cat <<EOF\nno end']) assert.equal(commands(text), null, text);
});

test('lists the files that are written by a redirect or tee', () => {
  const writes = (text) => commands(text).flatMap((c) => c.writes);
  assert.deepEqual(writes('cat > src/a.js <<EOF\nx\nEOF'), ['src/a.js']);
  assert.deepEqual(writes('a >> "b c" 2>err.log; d 2>&1 >&2 < in'), ['b c', 'err.log']);
  assert.deepEqual(writes('echo x | sudo tee -a one two'), ['one', 'two']);
});
