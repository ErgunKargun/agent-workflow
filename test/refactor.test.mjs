import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaults } from '../scripts/config.mjs';
import { afterWaiting } from '../scripts/extras.mjs';
import { linkOf } from '../scripts/record.mjs';
import { begin, saveRun } from '../scripts/runs.mjs';
import { acting, contextOf, DESCRIPTION, land, MAIN, onItem } from './support.mjs';

/** Most of what is tested here is the same for both programs. The hooks see only what Claude runs. */
const settings = (refactor) => ({ version: 1, agents: { refactor: { provider: 'anthropic', model: 'claude-opus-5-6', ...refactor } } });
const ON = settings({ enabled: true });
const WEEKLY = settings({ enabled: true, mode: 'scheduled', schedule: 'weekly' });
const ROLE = acting('refactor');

/** A project whose refactor role is on. The session starts on item 12. */
function project(t, rules = ON, plans) {
  const it = onItem(t, { settings: rules, plans });
  it.hook('SessionStart', { source: 'startup' });
  const start = (type, session) => it.hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x' } }, { session })?.hookSpecificOutput;
  /** The role starts on the branch that is checked out, commits these files there and ends. */
  const refactor = (id, files = {}, session = 's1') => {
    it.hook('SubagentStart', { ...ROLE, agent_id: id }, { session });
    for (const [path, text] of Object.entries(files)) it.work.put(path, text);
    if (Object.keys(files).length) it.work.commit('refactor: simpler', ...Object.keys(files));
    return it.hook('SubagentStop', { ...ROLE, agent_id: id, last_assistant_message: 'x' }, { session });
  };
  /** An open pull request of the role, made by this session. */
  const opened = () => {
    it.ok('refactor start');
    refactor('r1', { 'src/a.js': 'simple\n' });
    it.ok('refactor pr Daha sade a', { input: DESCRIPTION });
    return it.branch();
  };
  const pulls = () => it.github.read().pulls;
  /** The review finds nothing in the newest commit, and the checks pass. */
  const clean = (branch) => it.github.change({
    comments: [{ user: { login: 'chatgpt-codex-connector[bot]' }, body: `Didn't find any major issues. Reviewed commit: ${it.origin.git('rev-parse', branch)}` }],
    checks: ['check', 'security', 'acceptance'].map((name) => ({ name, status: 'completed', conclusion: 'success' })),
  });
  return { ...it, start, refactor, opened, pulls, clean };
}

test('nothing starts while the role is off', (t) => {
  const { ok, fails, start, branch, session, github } = project(t, { version: 1 });
  assert.match(ok('refactor'), /refactor rolü kapalı.*aw config set agents\.refactor\.enabled true\nAçık refactor PR'ı yok\.\n$/);
  for (const args of ['refactor start', 'refactor start --scheduled']) fails(args, /refactor rolü kapalı, bu yüzden hiçbir şey başlamaz/);
  assert.match(start('refactor').permissionDecisionReason, /refactor rolü kapalı/);
  assert.deepEqual([branch(), session().refactor, session().work, github.read().writes], ['master', undefined, 12, []]);

  // "Refactor agent'ı aktif et" counts in this session at once, but it is no schedule.
  ok('config set agents.refactor.enabled true');
  assert.match(ok('refactor'), /refactor rolü: yalnızca istenince\nAçık refactor PR'ı yok\.\nSıradaki adım: aw refactor start\n/);
  fails('refactor start --scheduled', /bir zamanlama yok, bu yüzden zamanlanmış çalışma hiçbir şey yapmaz/);
  ok('refactor start');
  assert.match(branch(), /^refactor\//);
});

test('a refactoring gets a branch of its own', (t) => {
  const { ok, fails, origin, work, branch, session, hook } = project(t, WEEKLY);
  origin.put('src/b.js', 'new\n');
  origin.commit('news');
  work.put('src/half.js', 'x');
  fails('refactor start', /commit edilmemiş değişiklikler var: src\/half\.js/);
  rmSync(join(work.root, 'src/half.js'));
  // The default branch has got a file that Git ignores here.
  appendFileSync(join(work.root, '.git/info/exclude'), '.env\n');
  work.put('.env', 'KEY=only here');
  origin.put('.env', 'x');
  origin.commit('env');
  fails('refactor start', /dalına geçilemedi[^]*\.env/);
  assert.equal(readFileSync(join(work.root, '.env'), 'utf8'), 'KEY=only here');
  origin.git('reset', '-q', '--hard', 'HEAD~1');
  // Somebody else's role is at work in this copy.
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'a1', role: 'coder', session: 's2', root: work.root, config: defaults }));
  fails('refactor start', /coder bu kopyada hâlâ çalışıyor.*aw runs end a1/);
  assert.deepEqual([branch(), session().refactor, session().work], ['master', undefined, 12]);
  ok('runs end a1');
  assert.match(ok('refactor'), /refactor rolü: zamanlanmış \(weekly\)/);

  assert.match(ok('refactor start --scheduled'), /^refactor\/\d{4}-\d\d-\d\d dalı hazır\.\nSıradaki adım: refactor rolünü başlat\. Bitince: aw refactor pr <başlık>\n$/);
  assert.match(branch(), /^refactor\/\d{4}-\d\d-\d\d$/);
  assert.ok(existsSync(join(work.root, 'src/b.js')));
  assert.deepEqual([session().refactor, session().work], [branch(), undefined]);
  ok('refactor start', { CLAUDE_CODE_REMOTE: 'true' });
  assert.match(branch(), /^claude\/refactor-\d{4}-\d\d-\d\d$/);
  ok('refactor start claude/only-this-one --scheduled');
  assert.deepEqual([branch(), session().refactor], ['claude/only-this-one', 'claude/only-this-one']);
  assert.match(contextOf(hook('SessionStart', { source: 'compact' })), /Bu oturumun işi: refactor, dalı claude\/only-this-one\n/);

  // It never goes on where somebody works on something else.
  work.git('switch', '-q', '-c', 'feature/x');
  work.put('src/a.js', 'feature\n');
  work.commit('feature', 'src/a.js');
  fails('refactor start feature/x', /feature\/x dalında başka bir çalışmanın commit'leri var.*aw refactor start <dal>/);
  fails('refactor start master', /"master" iş dalı olamaz/);
  fails('refactor start a b', /Kullanım|aw refactor start/);
  fails('refactor start --other', /aw refactor start/);
  fails('refactor later', /aw refactor start/);
  fails('refactor start', /yalnızca açık bir Claude Code oturumunda/, { CLAUDE_CODE_SESSION_ID: 'unknown' });
});

test('the role works only on that branch', (t) => {
  const { ok, start, hook, work, session, branch, runs } = project(t);
  const uses = (tool_name, tool_input, more = {}) => hook('PreToolUse', { ...ROLE, agent_id: 'r1', tool_name, tool_input, ...more });
  const refused = (...call) => uses(...call)?.hookSpecificOutput?.permissionDecisionReason;
  assert.match(start('refactor').permissionDecisionReason, /refactor yalnızca kendi dalında çalışır\. Önce: aw refactor start/);
  ok('refactor start');
  const own = branch();
  assert.equal(start('refactor').permissionDecision, 'ask');
  for (const role of ['analyst', 'coder', 'tester', 'documentation']) assert.match(start(role).permissionDecisionReason, role === 'documentation' ? /aw run documentation/ : /yalnızca refactor rolü çalışır.*aw resume <no>/, role);
  work.git('switch', '-q', 'master');
  assert.match(start('refactor').permissionDecisionReason, new RegExp(`Refactor dalı ${own}, bu kopyada master açık: aw refactor start ${own}$`));
  ok(`refactor start ${own}`);

  hook('SubagentStart', { ...ROLE, agent_id: 'r1' });
  assert.equal(refused('Write', { file_path: join(work.root, 'src/a.js'), content: 'x' }), undefined);
  assert.match(refused('Write', { file_path: join(work.root, '.github/workflows/ci.yml'), content: 'x' }), /refactor rolü \.github\/workflows\/ci\.yml dosyasını değiştiremez/);
  assert.equal(refused('Bash', { command: 'git commit -m x' }), undefined);
  assert.match(refused('Bash', { command: `git push -u origin ${own}` }), /Dalı iş akışı gönderir/);
  for (const verb of ['start', 'pr x', 'wait']) assert.match(refused('Bash', { command: `aw refactor ${verb}` }), /yalnızca orchestrator/, verb);
  hook('SubagentStop', { ...ROLE, agent_id: 'r1', last_assistant_message: 'x' });
  assert.deepEqual([runs()[0].refactor, runs()[0].work, runs()[0].problem], [own, null, null]);

  // It runs on request, so one that ended does not go on by a message. The user is asked about its next start.
  assert.match(uses('Read', { file_path: 'x' }).stopReason, /yalnızca kullanıcı isteyince/);
  assert.equal(start('refactor').permissionDecision, 'ask');
  ok('refactor start refactor/other');
  assert.match(uses('Read', { file_path: 'x' }).stopReason, /başka bir iş üzerinde/);
  ok('resume 12');
  assert.deepEqual([session().refactor, session().work], [undefined, 12]);
  assert.match(start('refactor').permissionDecisionReason, /yalnızca kendi dalında/);
});

test('by default Codex does it, and the workflow commits what it wrote', (t) => {
  const events = [{ type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'Simpler.\n\nCommit: refactor: one way to read a' } }, { type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 3 } }];
  const { ok, fails, start, work, session, runs, pulls } = project(t, { version: 1, agents: { refactor: { enabled: true } } }, { codex: { write: 'src/a.js', events, record: '../record.json' } });
  const input = { input: 'Look at src/a.js.' };
  fails('run refactor', /yalnızca kendi dalında çalışır\. Önce: aw refactor start/, input);
  ok('refactor start');
  assert.match(start('refactor').permissionDecisionReason, /aw run refactor/);
  assert.match(ok('run refactor', input), /Commit edildi: src\/a\.js/);
  const { args } = JSON.parse(readFileSync(join(work.root, '../record.json'), 'utf8'));
  const { model, effort } = defaults.agents.refactor;
  assert.deepEqual(['--model', '--effort', '--sandbox'].map((name) => args[args.indexOf(name) + 1]), [model, effort, 'workspace-write']);
  assert.equal(work.git('log', '-1', '--format=%s'), 'refactor: one way to read a');
  assert.deepEqual([runs()[0].refactor, runs()[0].work, runs()[0].problem], [session().refactor, null, null]);
  ok('refactor pr Daha sade a', { input: DESCRIPTION });
  assert.deepEqual([pulls().length, pulls()[0].draft], [1, false]);
});

test('its pull request names no work item, so the merge is up to the user', (t) => {
  const { ok, fails, hook, work, refactor, branch, pulls, clean, github } = project(t);
  const send = (expected, input = DESCRIPTION) => fails('refactor pr Daha sade a', expected, { input });
  send(/Bu kopyada refactor dalı açık değil\. Önce: aw refactor start/);
  ok('refactor start');
  const own = branch();
  send(/rol bu dalda henüz çalışmadı/);
  work.git('switch', '-q', 'master');
  send(/Bu kopyada refactor dalı açık değil/);
  work.git('switch', '-q', own);
  hook('SubagentStart', { ...ROLE, agent_id: 'r1' });
  send(/rol bu dalda hâlâ çalışıyor/);
  refactor('r1');
  send(/gönderilecek bir commit yok/);
  refactor('r2', { 'src/a.js': 'simple\n' });
  work.put('src/x.js', 'x');
  send(/commit edilmemiş değişiklikler var: src\/x\.js/);
  rmSync(join(work.root, 'src/x.js'));
  send(/eksik başlıklar: Testler \/ Tests/, DESCRIPTION.replace('## Testler', 'Testler'));
  send(/PR açıklaması boş/, ' ');
  fails('refactor pr', /Başlık gerekli/, { input: DESCRIPTION });
  assert.deepEqual(github.read().writes, []);

  assert.match(ok('refactor pr Refactor: Daha sade a', { input: DESCRIPTION }), /Refactor PR'ı #13 incelemeye açık: https:\/\/github\.com\/o\/r\/pull\/13\n.*aw refactor wait/);
  const [pull] = pulls();
  assert.deepEqual([pull.draft, pull.title, pull.head, pull.base], [false, 'refactor: Daha sade a', branch(), 'master']);
  assert.equal(pull.body, `Refactor: davranış değişmez. İş kaydı yok, birleştirme kullanıcıda.\n\n${DESCRIPTION}\n`);
  assert.equal(linkOf(pull.body), null);

  assert.match(ok('refactor'), /Refactor PR'ı #13 refactor: Daha sade a: https.*\nSon commit \(\w{7}\) için temiz inceleme sonucu yok\.\nBeklenen: GitHub\nSıradaki adım: Bekle: aw refactor wait\n/);
  clean(branch());
  assert.match(ok('refactor wait'), /Birleştirme sende\.\nBeklenen: sen\n/);
  assert.match(afterWaiting({ waitsFor: 'github', noReview: true }), /15 dakikadır[^]*`@codex review`/);
  assert.match(afterWaiting({ waitsFor: 'github' }), /^(?!.*@codex).*daha bekle/);
  assert.equal(afterWaiting({ waitsFor: 'user' }), null);
  assert.match(ok('status'), /\| #12 [^]*\n\nRefactor PR'ı #13 açık: https:\/\/github\.com\/o\/r\/pull\/13\nİnceleme temiz/);
});

test('an open refactoring holds up the next one', (t) => {
  const it = project(t, WEEKLY);
  const { ok, fails, opened, refactor, github, pulls, clean, origin, work, session } = it;
  const mine = opened();
  const S2 = { CLAUDE_CODE_SESSION_ID: 's2' };
  session({}, 's2');
  work.git('switch', '-q', 'master');
  fails('refactor start --scheduled', /Son refactor PR'ı hâlâ açık, bitmeden yenisi başlamaz: https:\/\/github\.com\/o\/r\/pull\/13\nSon commit .*temiz inceleme sonucu yok/, S2);
  clean(mine);
  fails('refactor start --scheduled', /Birleştirme sende/, S2);
  // The user can ask for a change to it, but not for another one beside it.
  assert.match(ok('refactor start refactor/next', S2), new RegExp(`yenisi başlamadı, onun dalına geçildi: ${mine}\nPR #13: .*\n.*Birleştirme sende\\.\n.*Bitince: aw refactor pr\n`));
  assert.equal(session(null, 's2').refactor, mine);

  // A finding is work for the role, also when a schedule started the session.
  work.git('switch', '-q', 'master');
  github.change({ threads: [false] });
  assert.match(ok('refactor start --scheduled', S2), /1 inceleme yorumu açık/);
  fails('refactor pr', /PR açıklaması|commit yok/, { ...S2, input: '## Özet' });
  refactor('r2', { 'src/a.js': 'simpler\n' }, 's2');
  // New commits are not sent to a pull request that is still open for the review.
  github.change({ refuse: [{ on: 'pulls/13/draft', status: 502, times: 1 }] });
  fails('refactor pr', /PR #13 taslağa çevrilemedi: .*502/, S2);
  assert.equal(origin.git('show', `${mine}:src/a.js`), 'simple');
  const { length } = github.read().writes;
  ok('refactor pr', S2);
  assert.deepEqual(github.read().writes.slice(length).map(({ method, path }) => `${method} ${path}`), ['POST pulls/13/draft', 'PATCH pulls/13', 'POST pulls/13/ready']);
  assert.deepEqual([pulls().length, pulls()[0].title, pulls()[0].draft, pulls()[0].body.includes(DESCRIPTION)], [1, 'refactor: Daha sade a', false, true]);
  assert.equal(origin.git('show', `${mine}:src/a.js`), 'simpler');

  // What was broken off on its way to the review is only opened again.
  github.change({ pulls: pulls().map((pull) => ({ ...pull, draft: true })), threads: [] });
  assert.match(ok('refactor'), /yarıda kalmış[^]*Beklenen: orchestrator/);
  ok('refactor start --scheduled', { CLAUDE_CODE_SESSION_ID: 's2' });
  ok('refactor pr', S2);
  assert.equal(pulls()[0].draft, false);

  land(it, 13);
  fails('refactor pr', /PR #13 birleşmiş.*aw refactor start/, S2);
  fails(`refactor start ${mine}`, new RegExp(`${mine} dalında başka bir çalışmanın commit'leri var`), S2);
  ok('refactor start refactor/next', S2);
  assert.equal(it.branch(), 'refactor/next');
});

test('a branch name that is used again gets a pull request of its own', (t) => {
  const { ok, fails, opened, refactor, branch, pulls, origin, work, ...it } = project(t);
  const mine = opened();
  land({ origin, ...it }, 13);
  // GitHub has deleted the merged branch, and this copy is a fresh one. A second refactoring of the same day has the same name.
  origin.git('update-ref', '-d', `refs/heads/${mine}`);
  work.git('switch', '-q', 'master');
  work.git('branch', '-qD', mine);
  ok(`refactor start ${mine}`);
  assert.equal(branch(), mine);
  refactor('r2', { 'src/a.js': 'simpler\n' });
  // It is broken off before its pull request and goes on.
  work.git('switch', '-q', 'master');
  ok('refactor start');
  assert.equal(branch(), mine);
  ok('refactor pr Yine a', { input: DESCRIPTION });
  assert.deepEqual(pulls().map(({ number, state }) => [number, state]), [[13, 'closed'], [14, 'open']]);
  // One that was closed without a merge is no reason to send its commits again.
  it.github.change({ pulls: pulls().map((pull) => ({ ...pull, state: 'closed', sha: pull.sha ?? origin.git('rev-parse', mine) })) });
  fails('refactor pr', /PR #14 birleşmeden kapatılmış/, { input: DESCRIPTION });
});

test('a branch whose commits were merged one by one is used again like a new one', (t) => {
  const { ok, opened, refactor, pulls, origin, work, github } = project(t);
  const mine = opened();
  // The user has merged it on GitHub without squashing, and the branch is still there.
  const sha = origin.git('rev-parse', mine);
  origin.git('merge', '--quiet', '--no-ff', '-m', 'merged', mine);
  github.change({ pulls: pulls().map((pull) => ({ ...pull, state: 'closed', sha, merged_at: 'now', merge_commit_sha: origin.git('rev-parse', 'HEAD') })) });
  work.git('switch', '-q', 'master');
  ok('refactor start');
  refactor('r2', { 'src/a.js': 'simpler\n' });
  ok('refactor pr Yine a', { input: DESCRIPTION });
  assert.deepEqual(pulls().map(({ number, state }) => [number, state]), [[13, 'closed'], [14, 'open']]);
});

test('an open pull request stays the one of its branch when GitHub and this copy have gone different ways', (t) => {
  const { fails, opened, refactor, pulls, origin, work } = project(t);
  const mine = opened();
  // Somebody has added a commit on GitHub.
  origin.git('switch', '-q', mine);
  origin.put('src/b.js', 'b\n');
  origin.commit('b');
  origin.git('switch', '-q', 'master');
  refactor('r2', { 'src/a.js': 'simpler\n' });
  const before = work.git('rev-parse', 'HEAD');
  fails('refactor pr', new RegExp(`${mine} dalı gönderilemedi`), { input: DESCRIPTION });
  assert.deepEqual([work.git('rev-parse', 'HEAD'), pulls().length], [before, 1]);
});

test('only a pull request of the owner from this repository counts as one of the role', (t) => {
  const { ok, opened, github, pulls } = project(t);
  opened();
  const [pull] = pulls();
  for (const change of [{ user: { login: 'stranger' } }, { from: 'stranger/r' }, { from: null }, { body: 'x' }, { body: null }, { body: `x\n${pull.body}`.replace('Refactor: ', 'Work item: #12 Refactor: ') }]) {
    github.change({ pulls: [{ ...pull, ...change }] });
    assert.match(ok('refactor'), /Açık refactor PR'ı yok/, JSON.stringify(change).slice(0, 60));
  }
  github.change({ pulls: [{ ...pull, user: { login: 'O' } }] });
  assert.match(ok('refactor'), /#13/);
});

test('a refactoring that was broken off goes on where it was', (t) => {
  const it = project(t);
  const { ok, refactor, branch, work, session, pulls, fails, github } = it;
  // One that has changed nothing left nothing to go on with.
  ok('refactor start refactor/2019-01-01');
  refactor('r0');
  assert.match(ok('refactor start'), /^refactor\/\d{4}-\d\d-\d\d dalı hazır\./);
  assert.notEqual(branch(), 'refactor/2019-01-01');
  // It was begun on another day, so its branch does not have the name of today.
  const own = 'refactor/2020-01-01';
  ok(`refactor start ${own}`);
  refactor('r1', { 'src/a.js': 'simple\n' });
  // A name says which one is meant.
  assert.match(ok('refactor start refactor/next'), /^refactor\/next dalı hazır\./);
  assert.match(ok(`refactor start ${own}`), /^Yarıda kalan refactor sürüyor: /);
  // Another session of this computer finds the commits of the first one.
  session({}, 's2');
  work.git('switch', '-q', 'master');
  github.change({ refuse: [{ on: 'POST repos/o/r/pulls', status: 500 }] });
  assert.match(ok('refactor start', { CLAUDE_CODE_SESSION_ID: 's2' }), new RegExp(`^Yarıda kalan refactor sürüyor: ${own}\n.*aw refactor pr <başlık>\n$`));
  assert.equal(branch(), own);
  fails('refactor pr Daha sade a', /HTTP 500/, { CLAUDE_CODE_SESSION_ID: 's2', input: DESCRIPTION });
  github.change({ refuse: [] });
  ok('refactor pr Daha sade a', { CLAUDE_CODE_SESSION_ID: 's2', input: DESCRIPTION });
  assert.equal(pulls().length, 1);
  // Once it is merged there is nothing left of it, and the next one begins.
  land(it, 13);
  assert.match(ok('refactor start', { CLAUDE_CODE_SESSION_ID: 's2' }), /^refactor\/\d{4}-\d\d-\d\d dalı hazır\./);
  assert.notEqual(branch(), own);
});

test('a role that keeps failing waits for the user, also without an item', (t) => {
  const { ok, fails, start, hook, work } = project(t);
  const fail = (id) => {
    hook('SubagentStart', { ...ROLE, agent_id: id });
    hook('StopFailure', { ...ROLE, agent_id: id, error: 'x' });
  };
  fails('retry refactor', /İş numarası gerekli: aw retry <no> refactor/);
  ok('refactor start');
  fail('r1');
  assert.equal(start('refactor').permissionDecision, 'ask');
  fail('r2');
  assert.match(start('refactor').permissionDecisionReason, /refactor bu işte üst üste 2 kez başarısız oldu.*aw retry refactor$/);
  ok('retry refactor');
  assert.equal(start('refactor').permissionDecision, 'ask');
  fail('r3');
  fail('r4');
  assert.match(start('refactor').permissionDecisionReason, /üst üste 2 kez/);
  // Another branch starts anew.
  ok('refactor start refactor/other');
  assert.equal(start('refactor').permissionDecision, 'ask');
  assert.equal(work.git('status', '--porcelain'), '');
});
