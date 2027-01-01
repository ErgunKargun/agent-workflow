import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands, leavesRunning, opensPrompt } from '../scripts/shell.mjs';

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
    ['cat <(git push) b', ['cat <() b', 'git push']],
    ['diff <( git push ) <(gh pr merge 1; ls)', ['diff <() <()', 'git push', 'gh pr merge 1', 'ls']],
    ['cat < <(git push); ls 2> >(gh pr merge 1)', ['cat', 'git push', 'ls', 'gh pr merge 1']],
    ['ls > >(git push) {log}> x 3<y z', ['ls z', 'git push']],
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
    "echo 'git push' | bash x.sh", "cat <<'E' | bash x.sh\nit's git push\nE", "echo 'git push' | grep bash", 'echo "${x:-git push}" \'${x:-$(git push)}\'', 'trap git', 'trap - EXIT',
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
  assert.deepEqual(writes('a > >(tee log); b <>c 2> >(d > e)'), ['log', 'e', 'c']);
  assert.deepEqual(writes('echo x | sudo tee -a one two'), ['one', 'two']);
  assert.deepEqual(writes('bash -c "ls > one" > two; > three'), ['one', 'two', 'three']);
  for (const edit of ["sed -i 's/a/b/' x y", "sed -E -i.bak 's/a/b/' x y", "sed -i '' 's/a/b/' x y", "sed -n -i -e 's/a/b/' -e 's/c/d/' x y", "sed --in-place --expression='s/a/b/' x y", "perl -pi -e 's/a/b/' x y", "perl -i.bak -pe 's/a/b/' x y"]) assert.deepEqual(writes(edit), ['x', 'y'], edit);
  for (const reading of ["sed -n 's/-i/b/p' x", "sed 's/a/b/' x", "perl -MList::Util -ne 'print' x", "grep -i a x"]) assert.deepEqual(writes(reading), [], reading);
});

test('an option that gives no program leaves an interpreter waiting for one', () => {
  // What the real programs do with a program on their standard input was tried for each of those of Ruby, Perl, PHP, Python, Node, Bun and Bash.
  for (const text of [
    'ruby -w', 'ruby -W0', 'ruby -i', 'ruby -S', 'ruby -rset', 'ruby -r set', 'ruby -I lib', 'ruby --yjit', 'ruby --encoding utf-8', 'ruby --disable gems', 'ruby -v -', 'ruby - a',
    'perl -w', 'perl -MPOSIX', 'perl -I lib', 'perl -l', 'perl -0777', 'perl -pie', 'perl -d x.pl', 'perl -de 1', 'perl - a', 'php -n', 'php -d a=1', 'php -c x', 'php -e', 'php -t .', 'php -- a', 'php --php-ini x',
    'lua -W', 'lua -l string', 'lua -e x=1 -i', 'lua -v -', 'luajit', 'bash -s a', 'bash -es -- a', 'sh -', 'pwsh -Command -', 'pwsh -File -', 'python3 - a', 'python3 -u - a', 'node - a', 'deno run -A -', 'bun run - a',
    'bash /dev/stdin', 'python3 /dev/fd/0', 'ruby /proc/self/fd/0', 'source /dev/stdin', '. /dev/tty', 'echo ls | bash /dev/tty',
  ]) assert.equal(opensPrompt(text), true, text);
  for (const text of [
    'ruby -w x.rb', 'ruby -v', 'ruby -ne 1', 'ruby -we 1', 'ruby -rset -e 1', 'ruby -r set x.rb', 'ruby -i.bak -pe 1 x', 'ruby --yjit x.rb', 'ruby --encoding utf-8 x.rb', 'ruby --version',
    'perl -w x.pl', "perl -i -pe 's/a/b/' x", 'perl -lane 1', 'perl -MList::Util=sum -e 1', 'perl -I lib x.pl', 'perl -d:NYTProf x.pl', 'perl -V', 'php -l x.php', 'php -nr 1', 'php -d a=1 x.php', 'php x.php -- a', 'php --ini', 'php -S localhost:1',
    'lua -v', 'lua -e x=1', 'lua -l string x.lua', 'bash -c ls -s', 'deno run -A x.ts', 'bun run build', 'source x.sh', '. ./x.sh', 'echo ls | bash -s a', 'echo 1 | python3 - a', 'ruby -w < x.rb', "python3 - a <<'E'\nprint(1)\nE",
  ]) assert.equal(opensPrompt(text), false, text);
});

test('only the standard input counts, and only when nobody types into it', () => {
  // Each of them was tried in a terminal: the first ones run what is typed there, the others do not.
  for (const text of [
    'bash 3</dev/null', 'bash 10<x.sh', 'bash {n}<x.sh', 'bash 3<<<ls', 'bash 3<&0', 'bash <&1', 'bash 0<&2', 'bash </dev/tty', 'bash </dev/stdin', 'bash </dev/fd/1', 'bash </proc/self/fd/2', 'bash <>/dev/tty', 'bash 0<>/dev/tty',
    'bash </dev/null </dev/tty', 'echo ls | bash </dev/tty', 'true | bash <&1', 'env bash 3</dev/null', 'F=/dev/tty; bash <$F',
    'cat | bash', 'cat - | bash', 'cat x.sh - | bash', 'cat | cat | bash', 'tee x | bash', 'tr a a | bash', 'head -n 1 | bash', "sed '' | bash", 'sed -n p | bash', 'grep echo | bash', 'awk 1 | bash', '(cat) | bash', '{ cat; } | bash', 'cat | sudo -n bash',
    'bash <(cat)', 'source <(cat)', 'P=$(cat); $P', 'eval "$(cat)"', 'bash -c "$(cat)"',
  ]) assert.equal(opensPrompt(text), true, text);
  for (const text of [
    'bash 0</dev/null', 'bash </dev/null', 'bash <x.sh', 'bash <>x.sh', 'bash <&-', 'bash <<<ls', 'bash </dev/tty </dev/null', 'echo ls | bash 3</dev/null', 'echo ls | bash </dev/stdin', 'echo ls | bash - 2>&1',
    'cat x.sh | bash', 'echo ls | cat | bash', "f() { sed s/a/b/; }; python3 - <<'E'\nE", 'f() { sed s/a/b/; }; P=$(readlink x); $P a | f', 'echo ls | (bash)', 'echo ls |\nbash', '(echo ls) |& bash', 'cat </dev/null | bash', "cat <<'E' | bash\nls\nE", 'sed p x.sh | bash', 'awk 1 x.sh | bash', 'bash <(echo ls)', 'source <(npm completion)', 'eval "$(npm completion)"', 'cat | wc -l', 'bash x.sh 3</dev/null',
  ]) assert.equal(opensPrompt(text), false, text);
});
