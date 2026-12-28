import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { defaults } from '../scripts/config.mjs';
import { branchName } from '../scripts/flow.mjs';
import { parse } from '../scripts/record.mjs';
import { begin, saveRun } from '../scripts/runs.mjs';
import { withLock } from '../scripts/store.mjs';
import { AW, DESCRIPTION, documents, DONE, HOOK, item, land, MAIN, onItem } from './support.mjs';

test('a request goes from the card to a draft pull request', (t) => {
  const { origin, work, github, hook, ok, fails, branch, session } = onItem(t);
  github.change({ issues: [] });
  session({ work: undefined });
  const opened = ok(['new', 'Kullanıcı', 'e-postasını değiştirebilsin'], { input: 'Kullanıcı e-posta adresini değiştirmek istiyor.\n' });
  assert.match(opened, /İş açıldı: #1\n/);
  assert.equal(session().work, 1);
  assert.match(ok('status 1'), /DISCOVERY[^]*Beklenen: orchestrator[^]*analyst/);
  fails('card 1 requirements', /Önce yazılmalı: \.agentic\/work\/1\/requirements\.md\n$/);
  fails('card 1 small', /design\.md\n[^]*REQ-1-1[^]*size: small/);

  const texts = documents(1);
  const approve = (kind) => {
    const { questions } = JSON.parse(/\{[^]*\}/.exec(ok(`card 1 ${kind}`))[0]);
    const { updatedInput } = hook('PreToolUse', { ...MAIN, tool_name: 'AskUserQuestion', tool_use_id: kind, tool_input: { questions } }).hookSpecificOutput;
    assert.deepEqual(updatedInput.questions, questions);
    hook('PostToolUse', { ...MAIN, tool_name: 'AskUserQuestion', tool_use_id: kind, tool_input: updatedInput, tool_response: { answers: { [questions[0].question]: 'Onayla' } } });
  };
  work.put('.agentic/work/1/requirements.md', texts.requirements);
  approve('requirements');
  assert.match(ok('status 1'), /REQUIREMENTS_APPROVED[^]*designer/);
  fails('start 1', /iki belgenin de geçerli onayı/);
  work.put('.agentic/work/1/design.md', texts.design);
  approve('design');
  assert.match(ok('card 1 design'), /^#1 için bu metin zaten onaylı/);
  assert.match(ok('status 1'), /DESIGN_APPROVED[^]*aw start 1/);

  assert.match(ok('start 1'), /feature\/REQ-1-kullanici-e-postasini-degistirebilsin dalı hazır/);
  assert.match(ok('status 1'), /IMPLEMENTING[^]*coder/);
  fails('pr 1', /açıklaması boş/);
  fails('pr 1', /eksik başlıklar: Testler \/ Tests, Bilinen riskler \/ Known risks/, { input: DESCRIPTION.replace('## Testler', '').replace('Bilinen riskler', 'Riskler') });
  assert.match(ok('pr 1', { input: DESCRIPTION }), /PR #2 taslak olarak açıldı: https:\/\/github\.com\/o\/r\/pull\/2/);
  const [pull] = github.read().pulls;
  assert.deepEqual([pull.title, pull.draft, pull.base, pull.head], ['feat: Kullanıcı e-postasını değiştirebilsin', true, 'master', branch()]);
  assert.match(pull.body, /^Work item: #1\n\n## Özet/);
  assert.match(ok('status 1'), /PR_OPEN[^]*coder, tester/);
  assert.equal(origin.git('rev-parse', branch()), work.git('rev-parse', 'HEAD'));
});

test('the branch starts at the newest default branch and holds the approved documents', (t) => {
  const { origin, work, texts, ok, branch, recorded, document } = onItem(t);
  origin.put('src/b.js', 'new\n');
  origin.commit('later');
  work.put('.agentic/work/12/design.md', texts.design.replaceAll('\n', '\r\n'));
  // Settings of the user add nothing to a push of the workflow.
  work.git('-c', 'tag.gpgSign=false', 'tag', '-a', 'v9', '-m', 'v9');
  work.git('config', 'push.followTags', 'true');
  ok('start 12');
  assert.equal(branch(), 'feature/REQ-12-e-posta-degistirme');
  assert.equal(recorded().state.branch, branch());
  assert.equal('earlier' in recorded().state, false);
  assert.equal(work.git('rev-parse', 'HEAD~1'), origin.git('rev-parse', 'master'));
  assert.equal(work.git('log', '-1', '--format=%s'), 'docs: add the approved documents of #12');
  assert.deepEqual(work.git('show', '--name-only', '--format=').split('\n'), ['.agentic/work/12/design.md', '.agentic/work/12/requirements.md']);
  assert.equal(work.git('status', '--porcelain'), '');
  assert.equal(readFileSync(document('requirements'), 'utf8').trimEnd(), texts.requirements.trimEnd());
  assert.equal(origin.git('rev-parse', branch()), work.git('rev-parse', 'HEAD'));
  assert.equal(origin.git('tag'), '');
});

test('new, start and pr find what an interrupted try left', (t) => {
  const { origin, work, github, ok, branch, recorded } = onItem(t);
  assert.match(ok(['new', 'e-posta', 'DEĞİŞTİRME'], { input: 'x' }), /zaten var, yenisi açılmadı: #12/);
  assert.equal(github.read().issues.length, 1);

  // GitHub was gone after the branch had been written down.
  origin.git('config', 'receive.denyCurrentBranch', 'refuse');
  work.git('remote', 'set-url', '--push', 'origin', 'https://github.com/o/gone.git');
  work.git('config', 'url./nowhere/.pushInsteadOf', 'https://github.com/o/gone.git');
  assert.match(installedText(() => ok('start 12')), /gönderilemedi/);
  const first = work.git('rev-parse', 'HEAD');
  work.git('config', '--unset', 'remote.origin.pushurl');
  ok('start 12');
  assert.equal(work.git('rev-parse', 'HEAD'), first);
  ok('start 12');
  assert.equal(work.git('rev-parse', 'HEAD'), first);
  assert.equal(origin.git('rev-parse', branch()), first);

  ok('pr 12', { input: DESCRIPTION });
  const again = ok(['pr', '12', 'feat:', 'yeni', 'başlık'], { input: `${DESCRIPTION}\nson hâli` });
  assert.match(again, /PR #13 güncel/);
  const { pulls } = github.read();
  assert.deepEqual(pulls.map(({ title, draft }) => [title, draft]), [['feat: yeni başlık', true]]);
  assert.match(pulls[0].body, /son hâli/);
  assert.equal(recorded().state.branch, branch());
});

/** What a command printed that was expected to fail. */
function installedText(action) {
  try {
    action();
  } catch (error) {
    return error.message;
  }
  return assert.fail('it did not fail');
}

test('start does not mix an item with other work', (t) => {
  const { work, texts, fails, ok, branch, recorded, document } = onItem(t);
  const name = 'feature/REQ-12-e-posta-degistirme';
  work.put('src/a.js', 'half done');
  fails('start 12', /commit edilmemiş değişiklikler var: src\/a\.js/);
  work.git('checkout', '-q', 'src/a.js');
  work.put('.agentic/work/12/design.md', `${texts.design}\nyeni`);
  fails('start 12', /design\.md onaylanan metin değil/);
  assert.match(readFileSync(document('design'), 'utf8'), /yeni/);
  rmSync(document('design'));

  work.git('switch', '-q', '-c', name);
  work.put('src/a.js', 'other work');
  work.commit('other work', 'src/a.js');
  work.git('switch', '-q', 'master');
  fails('start 12', /birleşmemiş commit'ler içeriyor[^]*aw start 12 <dal>/);
  assert.equal(recorded().state.branch, null);
  fails('start 12 master', /iş dalı olamaz/);
  fails('start 12 ../x', /iş dalı olamaz/);
  // A session in the cloud may only push to the branch it was given, which is there already.
  work.git('switch', '-q', '-c', 'claude/quiet-fox');
  ok('start 12 claude/quiet-fox');
  assert.equal(branch(), 'claude/quiet-fox');
  fails('start 12 feature/other', /dalı claude\/quiet-fox/);
});

test('a file that Git ignores is never replaced', (t) => {
  const { origin, work, ok, fails, branch } = onItem(t);
  const name = 'feature/REQ-12-e-posta-degistirme';
  const own = 'KEY=only here';
  const kept = () => assert.equal(readFileSync(join(work.root, '.env'), 'utf8'), own);
  const commits = (text) => { origin.put('.env', text); origin.git('add', '-f', '.env'); origin.commit('env'); };
  origin.put('.gitignore', '.env\n');
  origin.commit('ignore');
  work.git('pull', '-q');
  work.put('.env', own);

  // A new branch would start at a default branch that has such a file.
  commits('one');
  fails('start 12', /dalına geçilemedi[^]*\.env/);
  kept();
  assert.equal(branch(), 'master');
  origin.git('rm', '-q', '.env');
  origin.commit('without');
  ok('start 12');

  // The branch gets one on GitHub while it is open here.
  origin.git('switch', '-q', name);
  commits('two');
  origin.git('switch', '-q', 'master');
  fails('resume 12', /\.env/);
  kept();
  // It is on the branch here, and another branch is open.
  rmSync(join(work.root, '.env'));
  ok('resume 12');
  work.git('switch', '-q', 'master');
  work.put('.env', own);
  fails('resume 12', /dalına geçilemedi[^]*\.env/);
  kept();
  // It is only on GitHub.
  work.git('branch', '-q', '-D', name);
  fails('resume 12', /dalına geçilemedi[^]*\.env/);
  kept();

  // A branch without work of its own follows the default branch.
  origin.git('branch', '-q', '-D', name);
  work.git('update-ref', '-d', `refs/remotes/origin/${name}`);
  work.git('switch', '-q', '-c', name);
  commits('three');
  fails('start 12', /\.env/);
  kept();
});

test('a step stops when another copy has changed the item since it was read', (t) => {
  const { origin, work, texts, github, ok, fails, branch, recorded } = onItem(t);
  const approved = { title: 'E-posta değiştirme', approved: ['requirements', 'design'], ...texts };
  const meanwhile = (issue) => github.change({ meanwhile: { on: 'GET repos/o/r/issues/12', issues: [item(12, { ...approved, ...issue })] } });
  // Two copies open a branch at the same time. The first one keeps the item, and the second one leaves nothing behind.
  for (const issue of [{ record: { branch: 'feature/first' } }, { record: { blocked: 'Dur.' } }, { requirements: `${texts.requirements}\nyeni` }]) {
    const before = github.read().writes.length;
    github.change({ issues: [item(12, approved)] });
    meanwhile(issue);
    fails('start 12 feature/second', /#12 .*başka bir kopyada değişti.*aw resume 12/);
    assert.equal(recorded().state.branch, issue.record?.branch ?? null);
    assert.deepEqual([github.read().writes.length, github.read().reactions, branch()], [before, [], 'master']);
    for (const { git } of [origin, work]) assert.equal(git('branch', '--list', 'feature/*'), '');
  }
  // What a role is doing elsewhere changes nothing about the item.
  github.change({ issues: [item(12, approved)] });
  meanwhile({ record: { runs: [{ id: 'x', role: 'analyst', startedAt: 1, minutes: 1 }] } });
  ok('start 12 feature/second');
  assert.deepEqual([recorded().state.branch, recorded().state.runs.length], ['feature/second', 1]);
});

test('sessions that share a working copy change its branch one after the other', async (t) => {
  const { origin, work, env, github, branch, session, runs } = onItem(t);
  github.change({ issues: [12, 13].map((number) => item(number, { title: `İş ${number}`, approved: ['requirements', 'design'], ...documents(number) })), slow: 50 });
  for (const number of [12, 13]) session({ work: number }, `s${number}`);
  const start = (args, id, input = '') => new Promise((resolve) => {
    const program = spawn(process.execPath, args, { cwd: work.root, env: { ...env, CLAUDE_CODE_SESSION_ID: id, CLAUDE_PROJECT_DIR: work.root } });
    let text = '';
    for (const stream of [program.stdout, program.stderr]) stream.on('data', (part) => { text += part; });
    program.on('close', (status) => resolve({ status, text }));
    program.stdin.end(input);
  });
  for (const { status, text } of await Promise.all([12, 13].map((number) => start([AW, 'start', String(number)], `s${number}`)))) assert.equal(status, 0, text);
  for (const number of [12, 13]) {
    assert.deepEqual(origin.git('ls-tree', '-r', '--name-only', `feature/REQ-${number}-is-${number}`, '.agentic/work').split('\n'), ['design', 'requirements'].map((name) => `.agentic/work/${number}/${name}.md`));
  }

  // While one of them is at it, no other one gets anywhere, and no role starts.
  work.git('switch', '-q', 'feature/REQ-12-is-12');
  let ended = 0;
  const others = [
    start([AW, 'start', '13'], 's13'), start([AW, 'resume', '13'], 's13'), start([AW, 'fix', '12', '14'], 's12'), start([AW, 'pr', '12'], 's12', DESCRIPTION), start([AW, 'docs', '12'], 's12'),
    start([AW, 'refactor', 'start'], 's12'), start([AW, 'refactor', 'pr', 'Başlık'], 's12', DESCRIPTION),
    start([HOOK], 's12', JSON.stringify({ session_id: 's12', cwd: work.root, hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'coder' })),
  ].map((program) => program.then(() => { ended++; }));
  await withLock(join(work.root, '.git', 'agentic'), 'copy', async () => {
    await sleep(2_000);
    assert.deepEqual([ended, branch(), runs(), github.read().pulls], [0, 'feature/REQ-12-is-12', [], []]);
  });
  await Promise.all(others);
});

test('nobody changes the branch under a role that is at work', (t) => {
  const it = onItem(t);
  const { work, github, ok, fails, branch, session } = it;
  github.change({ issues: [...github.read().issues, item(13, { approved: ['requirements', 'design'], ...documents(13) })] });
  ok('start 12');
  // A role that only reads would look at the files of other work.
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'r1', role: 'security', session: 's1', root: work.root, work: 12, config: defaults }));
  session({ work: 13 });
  fails('start 13', /security bu kopyada hâlâ çalışıyor görünüyor \(r1\)[^]*aw runs end r1/);
  assert.equal(parse(github.read().issues[1].body).state.branch, null);
  ok('resume 12');
  assert.equal(branch(), 'feature/REQ-12-e-posta-degistirme');
  ok('runs end r1');
  session({ work: 13 });
  ok('start 13');
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'r2', role: 'coder', session: 's1', root: work.root, work: 13, config: defaults }));
  fails('resume 12', /coder bu kopyada hâlâ çalışıyor görünüyor \(r2\)/);
  assert.equal(branch(), 'feature/REQ-13-item-13');
  // A merged item shows the default branch, which is another one too.
  ok('pr 13', { input: DESCRIPTION });
  land(it, github.read().pulls[0].number);
  fails('resume 13', /\(r2\), bu yüzden dal değişmez/);
  assert.equal(branch(), 'feature/REQ-13-item-13');
  ok('runs end r2');
  // Neither does a role in another copy disturb anybody.
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'r3', role: 'coder', session: 's1', root: '/elsewhere', work: 13, config: defaults }));
  ok('resume 13');
  assert.equal(branch(), '');
});

test('a branch is named after the kind and the title of the item', () => {
  const name = (type, title) => branchName({ number: 12, title, record: { state: { type } } });
  assert.equal(name('feature', 'Çok ğüşıöç İşlem!'), 'feature/REQ-12-cok-gusioc-islem');
  assert.equal(name('fix', 'Giriş ekranı açılmıyor'), 'fix/12-giris-ekrani-acilmiyor');
  assert.equal(name('docs', '「日本」'), 'docs/12');
  assert.equal(name('chore', 'Uzun başlıklarda dal adı kelimenin ortasından kesilmez'), 'chore/12-uzun-basliklarda-dal-adi-kelimenin');
  assert.equal(name('chore', 'x'.repeat(60)), `chore/12-${'x'.repeat(40)}`);
});

test('an item is continued where it was left, and a draft is never overwritten', (t) => {
  const { folder, origin, work, github, texts, ok, fails, branch, document, aw, session } = onItem(t);
  ok('start 12');
  const name = branch();
  ok('pr 12', { input: DESCRIPTION });
  const writes = github.read().writes.length;

  // Another computer: a fresh copy, where master is checked out and nothing is known of the item.
  const other = join(folder, 'other');
  work.git('clone', '-q', origin.root, other);
  work.git('-C', other, 'remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  work.git('-C', other, 'config', `url.${origin.root}.insteadOf`, 'https://github.com/o/r.git');
  const there = aw('resume 12', { cwd: other });
  assert.match(there.text, /#12 E-posta değiştirme: PR_OPEN[^]*coder, tester[^]*İstek:\nİstek/);
  assert.equal(work.git('-C', other, 'branch', '--show-current'), name);
  assert.equal(work.git('-C', other, 'status', '--porcelain'), '');
  assert.deepEqual([github.read().writes.length, github.read().pulls.length, github.read().issues.length], [writes, 1, 1]);

  // Here somebody has begun to change the design.
  work.put('.agentic/work/12/design.md', `${texts.design}\nyeni karar`);
  assert.match(ok('resume 12'), /design\.md kayıttaki metinden farklı, ona dokunulmadı/);
  assert.match(readFileSync(document('design'), 'utf8'), /yeni karar/);
  work.git('checkout', '-q', '.');
  work.git('switch', '-q', 'master');
  work.put('src/a.js', 'half done');
  assert.match(ok('resume 12'), /güncellenmedi[^]*src\/a\.js/);
  assert.equal(branch(), 'master');
  work.git('checkout', '-q', '.');
  session({ work: undefined });
  ok('resume 12');
  assert.deepEqual([branch(), session().work], [name, 12]);

  github.change({ issues: [item(12, { state: 'closed' })] });
  fails('resume 12', /kapalı/);
});

test('a branch takes what GitHub has of it, and the newest default branch only while nothing of its own is on it', (t) => {
  const { origin, work, ok, fails, branch } = onItem(t);
  const head = () => work.git('rev-parse', 'HEAD');
  // A session in the cloud has a branch before it has an item.
  work.git('switch', '-qc', 'claude/session-1');
  origin.put('src/b.js', 'new\n');
  origin.commit('later');
  ok('start 12 claude/session-1');
  assert.equal(work.git('rev-parse', 'HEAD~1'), origin.git('rev-parse', 'master'));
  origin.put('src/c.js', 'new\n');
  origin.commit('even later');
  const own = head();
  ok('resume 12');
  assert.equal(head(), own);

  // Another computer goes on with it.
  origin.git('switch', '-q', branch());
  origin.put('src/there.js', 'new\n');
  origin.commit('from there');
  origin.git('switch', '-q', 'master');
  ok('resume 12');
  assert.equal(head(), origin.git('rev-parse', branch()));
  work.put('src/here.js', 'new\n');
  work.commit('from here');
  const here = head();
  ok('resume 12');
  assert.equal(head(), here);
  origin.git('switch', '-q', branch());
  origin.put('src/there.js', 'other\n');
  origin.commit('at the same time');
  origin.git('switch', '-q', 'master');
  fails('resume 12', /claude\/session-1 GitHub'daki hâline getirilemedi/);
  assert.equal(head(), here);
});

test('documents of an item without a branch come from the record', (t) => {
  const { work, ok, branch, document, texts, github } = onItem(t, { approved: ['requirements'], design: null });
  work.put('src/a.js', 'changed\n');
  const text = ok('resume 12');
  assert.match(text, /REQUIREMENTS_APPROVED/);
  // Without a branch there is none that the changes could keep from being updated.
  assert.doesNotMatch(text, /güncellenmedi/);
  work.git('restore', 'src/a.js');
  assert.equal(readFileSync(document('requirements'), 'utf8').trimEnd(), texts.requirements.trimEnd());
  assert.equal(existsSync(document('design')), false);
  assert.equal(branch(), 'master');
  // The branch was written down, but the connection broke before it was made. Then "start" makes it, not "resume".
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch: 'feature/x' } })] });
  assert.match(ok('resume 12'), /DESIGN_APPROVED[^]*aw start 12/);
  assert.equal(branch(), 'master');
  ok('start 12');
  assert.equal(branch(), 'feature/x');
  assert.equal(work.git('status', '--porcelain'), '');
});

test('the unfinished role of another session stops resume', (t) => {
  const { work, github, ok, fails, texts } = onItem(t);
  const running = (startedAt, more = {}) => github.change({ issues: [item(12, { ...texts, approved: ['requirements'], record: { runs: [DONE('designer', { id: 'elsewhere', minutes: null, startedAt, env: 'cloud', ...more })] } })] });
  running(Date.now() - 5 * 60_000);
  fails('resume 12', /designer başka bir oturumda çalışıyor görünüyor \(bulut, 5 dakika önce başladı\)[^]*--takeover/);
  // Someone in a terminal has no session, so the run is not theirs either.
  fails('resume 12', /--takeover/, { CLAUDE_CODE_SESSION_ID: '' });
  assert.match(ok('resume 12 --takeover'), /DESIGNING|REQUIREMENTS_APPROVED/);
  running(Date.now() - 40 * 60_000);
  ok('resume 12');
  running(Date.now() - 5 * 60_000, { id: 'mine' });
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'mine', role: 'designer', session: 's1', root: work.root, work: 12, config: defaults }));
  ok('resume 12');
});

test('a session works on one item at a time', (t) => {
  const { github, fails, ok, session, aw } = onItem(t);
  github.change({ issues: [...github.read().issues, item(13)] });
  for (const args of ['card 13 requirements', 'start 13', 'pr 13']) fails(args, /işi #12\. Önce: aw resume 13/);
  session({ card: { number: 12, kind: 'design', prints: {} }, small: true });
  ok('resume 13');
  assert.deepEqual([session().work, session().card, session().small], [13, undefined, undefined]);
  session({ work: undefined });
  fails('start 12', /seçilmemiş[^]*aw resume 12/);
  // Looking at an item, or stopping it, needs no change of the session.
  ok('status 12');
  ok('usage 12');
  ok('block 12 Bekliyoruz');
  // The user in a terminal has no session at all.
  assert.equal(aw('block 12', { CLAUDE_CODE_SESSION_ID: '' }).status, 0);
  fails('card 12 design', /açık bir Claude Code oturumunda/, { CLAUDE_CODE_SESSION_ID: '' });
  fails('status x', /İş numarası gerekli/);
});
