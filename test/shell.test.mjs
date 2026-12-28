import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands, leavesRunning } from '../scripts/shell.mjs';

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

test('finds the program behind another one, whatever options stand between them', () => {
  const push = 'git push origin master';
  for (const text of [
    `env -u GIT_DIR ${push}`, `env --unset GIT_DIR -C ../o A=1 ${push}`, `env -S '${push}'`, `sudo -u me ${push}`, `sudo -u git ${push}`, `sudo -ume -E -- ${push}`, `timeout -s KILL 10 ${push}`, `timeout -k 5 1m ${push}`,
    `timeout --signal KILL "$T" ${push}`, `timeout --preserve-status 60 ${push}`, `nice -n 5 ${push}`, `stdbuf -o L -eL ${push}`, `time -f %e ${push}`, `exec -a name ${push}`, `command -p ${push}`, `flock -w 5 /tmp/l ${push}`, `flock /tmp/l -c '${push}'`,
    `su me -c '${push}'`, `su -c "${push}" me`, `script -qc '${push}' /dev/null`, `watch -n 5 ${push}`, `watch '${push}'`, `cmd /c ${push}`, `cmd.exe //c "${push}"`, `find . -name x -exec ${push} \\;`, `find . -exec sh -c '${push}' \\;`, `sudo -u me env -u A timeout 5 bash -c '${push}'`,
    `busybox timeout 5 ${push}`, `npx -c '${push}'`, `npx -p x ${push}`, `npm exec --package x -- ${push}`, `git status | xargs -I % ${push}`,
  ]) assert.ok(commands(text).some((c) => c.argv.slice(0, 4).join('|') === 'git|push|origin|master'), text);
  // What follows the program belongs to it.
  assert.deepEqual(argv('timeout 60 npm install codex && xargs -0r grep -l claude; sudo -E apt install gh; xargs -I{} -n1 rm claude; nohup -- rm codex; nice --adjustment=5 rm gh'), ['npm install codex', 'grep -l claude $()', 'apt install gh', 'rm claude $()', 'rm codex', 'rm gh']);
  assert.deepEqual(argv('command -v codex; find . -name claude -type d; npm install codex'), ['command -v codex', 'find . -name claude -type d', 'npm install codex']);
  assert.deepEqual(commands('timeout 5 git a; sudo git b; git c; env -C x git d; find . -execdir git e; env -C x sh -c "git f"; su me -c "git g"; sh -c "git h"; sh -c "env -C x git i"; sudo bash <<EOF\ngit j\nEOF').filter((c) => c.elsewhere && c.argv[0] === 'git').map((c) => c.argv.join(' ')), ['git b', 'git d', 'git e', 'git f', 'git g', 'git i', 'git j']);
  assert.deepEqual(commands('sudo -u me tee a > b').flatMap((c) => c.writes), ['b', 'a']);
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

test('knows when a text leaves a program running', () => {
  for (const text of [
    'node a.js &', 'node a.js & wait', 'nohup node a.js > log 2>&1 &', '(node a.js; node b.js) &', '(node a.js "x" & echo $!)', 'for f in *; do node $f & done', '{ node a.js; } &',
    'bash -c "node a.js &"', "su me -c 'node a.js &'", 'x=$(node a.js &)', 'echo "$(node a.js &)"', 'bash <<E\nnode a.js &\nE', 'echo "Tom & Jerry" && node a.js &',
    'setsid node a.js', 'timeout 5 setsid -f node a.js', 'tmux new -d "node a.js"', 'Start-Process node a.js', 'Start-Job { node a.js }',
    "node a.js 'open &", "setsid node a.js 'open", // Not knowing means that it may.
  ]) assert.equal(leavesRunning(text), true, text);
  for (const text of [
    'node a.js && node b.js 2>&1', 'node a.js &> log', 'node a.js &>> log', 'node a.js >& log', 'node a.js >&2', 'node a.js |& tee log', 'node a.js <&3',
    'node a.js "x & y"', "node a.js '&'", 'echo a\\&b', 'node a.js # x & y', "cat > a.txt <<'E'\nTom & Jerry\nE", 'git commit -F - <<E\na & b\nE',
    'node a.js; & node b.js', "node a.js 'open", '& "C:\\a b\\c.exe" x', 'grep setsid a.txt', 'npm run start-process', '',
  ]) assert.equal(leavesRunning(text), false, text);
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
  assert.deepEqual(writes('bash -c "ls > one" > two; > three'), ['one', 'two', 'three']);
});
