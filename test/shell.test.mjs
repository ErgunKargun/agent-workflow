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
    ['git -c a=b push', ['git -c a=b push']],
    ['git push origin x>log 2>&1 < in', ['git push origin x']],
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
  for (const text of ["echo 'open", 'echo "open', 'echo $(ls', 'echo `ls', 'echo ${x', 'cat <<EOF\nno end', 'cat <<EOF']) assert.equal(commands(text), null, text);
});

test('follows the variables that the text sets itself', () => {
  for (const [text, expected] of [
    ['B=master; git push origin $B', 'git push origin master'],
    ['R=o/r\nP="repos/$R/issues x"\ngh api "${P}"', 'gh api repos/o/r/issues x'],
    ['AW="node /p/scripts/aw.mjs"; $AW cancel 1', 'node /p/scripts/aw.mjs cancel 1'],
    ['B=x; bash -c "git push origin $B"', 'git push origin x'],
    ['B=$(git branch --show-current); git push origin $B', 'git push origin $()'],
    ...['B=x; B=master;', 'B=x; if true; then B=master; fi;', 'B=x; B+=y;', 'B=x; read B;', 'B=x; export B=master;', 'B=x; . ./env;', 'B=x', 'C=x;'].map((before) => [`${before} git push origin $B`, 'git push origin $B']),
    ['B=x; for B in master; do git push origin $B; done', 'git push origin $B'],
  ]) assert.equal(argv(text).at(-1), expected, text);
  assert.deepEqual(commands('LOG=out.txt; npm test > "$LOG"').at(-1).writes, ['out.txt']);
});

test('lists the files that are written by a redirect, tee or an edit in place', () => {
  const writes = (text) => commands(text).flatMap((c) => c.writes);
  assert.deepEqual(writes('cat > src/a.js <<EOF\nx\nEOF'), ['src/a.js']);
  assert.deepEqual(writes('a >> "b c" 2>err.log; d 2>&1 >&2 < in'), ['b c', 'err.log']);
  assert.deepEqual(writes('echo x | sudo tee -a one two'), ['one', 'two']);
  for (const edit of ["sed -i 's/a/b/' x y", "sed -E -i.bak 's/a/b/' x y", "sed -i '' 's/a/b/' x y", "sed -n -i -e 's/a/b/' -e 's/c/d/' x y", "sed --in-place --expression='s/a/b/' x y", "perl -pi -e 's/a/b/' x y", "perl -i.bak -pe 's/a/b/' x y"]) assert.deepEqual(writes(edit), ['x', 'y'], edit);
  for (const reading of ["sed -n 's/-i/b/p' x", "sed 's/a/b/' x", "perl -MList::Util -ne 'print' x", "grep -i a x"]) assert.deepEqual(writes(reading), [], reading);
});
