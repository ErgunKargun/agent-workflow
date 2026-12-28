import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse, render } from '../scripts/record.mjs';
import { DESCRIPTION, documents, DONE, item, land, onItem, tested } from './support.mjs';

const settings = { version: 1, release: { enabled: false } };
const roles = (...names) => names.map((role) => DONE(role));
/** Item 12 with its pull request 13, which has just been merged. */
function merged(t, { env, ...options } = {}) {
  const it = onItem(t, { settings, ...options });
  it.ok('start 12', env);
  it.work.put('src/a.js', 'two\n');
  it.work.commit('change');
  it.ok('pr 12', { input: DESCRIPTION });
  const commit = land(it, 13);
  return { ...it, commit, status: () => it.ok('status 12') };
}
const issue = (number, label, more = {}) => ({ number, title: `Kayıt ${number}`, state: 'open', user: { login: 'github-actions[bot]' }, body: 'Work item: #12\n\nx', labels: [{ name: label }], ...more });
const add = ({ github }, ...issues) => github.change({ issues: [...github.read().issues, ...issues] });
/** Item 12 as another copy writes it; any other issue stays as it is. */
function rewritten(one, state) {
  if (one.number !== 12) return one;
  const record = parse(one.body);
  return { ...one, body: render({ ...record, state: { ...record.state, ...state } }) };
}

test('the stage follows the tests after the merge', (t) => {
  const it = merged(t);
  const { github, origin, commit, status, ok, fails } = it;
  assert.match(status(), /MERGED[^]*post-merge\.yml yok[^]*aw init/);
  fails('test', /post-merge\.yml yok: aw init/);
  github.change({ workflows: { 'post-merge.yml': [] } });
  assert.match(status(), /MERGED[^]*Beklenen: GitHub/);
  // A run that was there before the merge, and one that came later for a commit that does not hold it.
  tested(it, commit, { created_at: '2020-01-01T00:00:00Z' });
  tested(it, origin.git('rev-parse', 'HEAD~1'));
  tested(it, commit, { conclusion: 'cancelled' });
  tested(it, commit, { head_branch: 'feature/other' });
  assert.match(status(), /MERGED/);
  assert.match(ok('test'), /https/);
  assert.match(status(), /POST_MERGE_TESTING[^]*Beklenen: GitHub/);
  fails('test', /zaten çalışıyor: https/);
  github.change({ workflows: { 'post-merge.yml': [] } });
  tested(it, commit, { conclusion: 'failure' });
  add(it, issue(17, 'defect', { body: 'Work item: #99' }));
  assert.match(status(), /POST_MERGE_TESTING[^]*geçmedi: https[^]*başka kayıtlar var: #17\.[^]*Beklenen: orchestrator/);
  // A later merge had this one in it, so its good run counts for both.
  origin.put('src/b.js', 'x');
  origin.commit('later');
  tested(it, origin.git('rev-parse', 'HEAD'));
  assert.match(status(), /COMPLETED[^]*aw done 12/);
});

test('an item with an open step cannot be closed', (t) => {
  const it = merged(t);
  const { commit, fails, ok, github } = it;
  const refused = (expected) => fails('done 12', expected, { input: 'Bitti.' });
  refused(/#12 kapatılmadı, aşaması MERGED\..*post-merge\.yml/);
  tested(it, commit, { status: 'in_progress', conclusion: null });
  refused(/aşaması POST_MERGE_TESTING/);
  tested(it, commit);
  add(it, issue(15, 'defect'));
  refused(/#15[^]*aw fix 12 15/);
  github.change({ issues: github.read().issues.filter(({ number }) => number !== 15) });
  add(it, issue(16, 'docs-debt'), issue(17, 'defect', { body: 'Work item: #99' }));
  refused(/aşaması DOCUMENTING.*#16/);
  github.change({ issues: github.read().issues.filter(({ number }) => number !== 16) });
  // Another copy finds something while this one closes the item.
  const { issues } = github.read();
  github.change({ meanwhile: { on: 'GET repos/o/r/issues/12', issues: issues.map((one) => rewritten(one, { blocked: 'Dur.' })) } });
  fails('done 12', /#12 .*başka bir kopyada değişti/, { input: 'Bitti.' });
  assert.equal(github.read().issues.find(({ number }) => number === 12).state, 'open');
  github.change({ issues });
  ok('done 12', { input: 'Bitti.' });
  assert.equal(github.read().issues.find(({ number }) => number === 12).state, 'closed');
});

test('a defect leads to a new branch without a new approval', (t) => {
  const it = merged(t, { record: { runs: roles('coder', 'tester') } });
  const { github, work, commit, ok, fails, status, branch, recorded } = it;
  tested(it, commit, { conclusion: 'failure' });
  add(it, issue(15, 'defect', { title: 'Birleştirme sonrası hata: AC-12-1' }), issue(17, 'defect', { body: 'Work item: #99' }), issue(18, 'bug'), issue(19, 'defect', { state: 'closed' }));
  assert.match(status(), /POST_MERGE_TESTING[^]*#15[^]*aw fix 12 15/);
  for (const other of [17, 18, 19, 99]) fails(`fix 12 ${other}`, new RegExp(`#${other}, #12 işine ait açık`));
  const { approvals } = recorded().state;

  // The connection breaks when the branch is pushed. The next try finds it.
  work.git('config', 'remote.origin.pushurl', join(it.folder, 'nowhere'));
  fails('fix 12 15', /gönderilemedi/);
  work.git('config', '--unset', 'remote.origin.pushurl');
  ok('fix 12 15');
  assert.equal(branch(), 'fix/15-e-posta-degistirme');
  assert.equal(work.git('rev-parse', 'HEAD'), commit);
  const { branch: recordedBranch, fixes, approvals: kept } = recorded().state;
  assert.deepEqual([recordedBranch, kept, fixes.number, fixes.label, fixes.pull], ['fix/15-e-posta-degistirme', approvals, 15, 'defect', 13]);
  // What the roles did before belongs to the first pull request.
  assert.match(status(), /IMPLEMENTING[^]*#15[^]*coder rolünü başlat/);

  work.put('src/a.js', 'three\n');
  work.commit('fix');
  ok('pr 12', { input: DESCRIPTION });
  const pull = github.read().pulls.at(-1);
  assert.deepEqual([pull.head, pull.title], ['fix/15-e-posta-degistirme', 'fix: E-posta değiştirme']);
  assert.match(pull.body, /^Work item: #12\nDüzelttiği kayıt: #15\n\n## Özet/);
  assert.match(status(), /PR_OPEN[^]*coder, tester/);
  fails('fix 12 17', /henüz birleşmedi[^]*fix\/15-e-posta-degistirme dalında düzelt/);

  tested(it, land(it, pull.number), { status: 'in_progress', conclusion: null });
  assert.match(status(), /POST_MERGE_TESTING[^]*Beklenen: GitHub/);
});

test('a debt of documentation needs only the documentation role', (t) => {
  const it = onItem(t, { ...documents(12, { docs: 'yes' }), approved: ['requirements', 'design'], record: { runs: roles('coder', 'tester') } });
  const { github, ok, fails, recorded } = it;
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  assert.match(ok('status 12'), /documentation rolünü başlat/);
  fails('debt 12', /neden şimdi yazılamadığı/);
  // Without its label a record would hold up nothing.
  const before = github.read().issues;
  github.change({ unlabelled: true });
  fails(['debt', '12', 'x'], /"docs-debt" etiketi konamadı.*issues\/14/);
  github.change({ issues: before, unlabelled: false });
  assert.match(ok(['debt', '12', 'Codex', 'girişi', 'yok.']), /açıldı: #14/);
  assert.match(ok(['debt', '12', 'yine']), /zaten var: #14/);
  // The word of anybody else does not count, so a record of theirs does not take the place of this one.
  const own = github.read().issues;
  github.change({ issues: own.map((one) => (one.number === 14 ? { ...one, user: { login: 'stranger' } } : one)) });
  assert.match(ok('status 12'), /documentation rolünü başlat/);
  assert.match(ok(['debt', '12', 'yine']), /açıldı: #15/);
  github.change({ issues: own });
  const debts = github.read().issues.filter(({ labels }) => labels);
  assert.deepEqual(debts.map(({ number, title, labels }) => [number, title, labels[0].name]), [[14, 'Eksik doküman: E-posta değiştirme', 'docs-debt']]);
  assert.match(debts[0].body, /^Work item: #12\n[^]*Codex girişi yok\./);
  assert.equal(github.read().labels.length, 1);
  ok('pr 12 ready');

  tested(it, land(it, 13));
  assert.match(ok('status 12'), /DOCUMENTING[^]*#14[^]*aw fix 12 14/);
  ok('fix 12 14');
  assert.match(recorded().state.branch, /^docs\/14-/);
  assert.match(ok('status 12'), /IMPLEMENTING[^]*documentation rolünü başlat/);
  ok('pr 12', { input: DESCRIPTION });
  assert.equal(github.read().pulls.at(-1).title, 'docs: E-posta değiştirme');
  fails('pr 12 ready', /henüz bitmedi: documentation$/m);
});

test('what the user finds after the merge becomes a record like any other', (t) => {
  const it = onItem(t);
  const { ok, fails, github } = it;
  const defect = (title) => ok(['defect', '12', ...title.split(' ')], { input: 'Bağlantıya bastım, giriş ekranı gelmedi.' });
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  fails('defect 12 Bağlantı çalışmıyor', /henüz birleşmedi/, { input: 'x' });
  tested(it, land(it, 13));
  fails('defect 12', /Kullanım|aw new/);
  fails('defect 12 Bağlantı çalışmıyor', /standart girdiden/, { input: '' });
  assert.match(defect('Bağlantı çalışmıyor'), /açıldı: #14[^]*aw fix 12 14/);
  assert.match(defect('Bağlantı çalışmıyor'), /zaten var: #14/);
  // Another finding is another record.
  assert.match(defect('Adres boş kalıyor'), /açıldı: #15/);
  const { title, body, labels } = github.read().issues.find(({ number }) => number === 14);
  assert.deepEqual([title, labels.map(({ name }) => name)], ['Bağlantı çalışmıyor', ['defect']]);
  assert.match(body, /^Work item: #12\n\nBağlantıya bastım/);
  assert.match(ok('status 12'), /POST_MERGE_TESTING[^]*(#15, #14|#14, #15)/);
  // While one is being put right another one may turn up.
  ok('fix 12 14');
  assert.match(defect('Üçüncü sorun'), /açıldı: #16/);
});

test('the pull requests of two items on one branch are kept apart', async (t) => {
  // GitHub may delete a merged branch, and the next session has a fresh copy. Otherwise the commits the merge has squashed are still there.
  for (const isDeleted of [true, false]) await t.test(`the branch ${isDeleted ? 'is deleted' : 'stays'}`, (at) => {
    const it = onItem(at, { settings });
    const { github, origin, work, ok, fails, branch, session } = it;
    // Before the first item the branch had a pull request without one.
    github.change({ pulls: [{ number: 11, state: 'closed', merged_at: 'then', draft: false, title: 't', head: 'claude/one', sha: 'f'.repeat(40), base: 'master', body: 'x' }] });
    add(it, item(13, { title: 'Sonraki', approved: ['requirements', 'design'], ...documents(13) }));
    ok('start 12 claude/one');
    assert.match(ok('status 12'), /IMPLEMENTING/);
    work.put('src/a.js', 'two\n');
    work.commit('change');
    ok('pr 12', { input: DESCRIPTION });
    session({ work: 13 });
    fails('start 13 claude/one', /birleşmemiş commit'ler içeriyor[^]*aw start 13 <dal>/);
    tested(it, land(it, 14));
    assert.match(ok('status 12'), /COMPLETED/);

    if (isDeleted) {
      origin.git('update-ref', '-d', 'refs/heads/claude/one');
      work.git('switch', '-q', 'master');
      work.git('branch', '-qD', 'claude/one');
    }
    ok('start 13 claude/one');
    assert.equal(branch(), 'claude/one');
    assert.deepEqual(work.git('diff', '--name-only', 'origin/master', 'HEAD').split('\n'), ['.agentic/work/13/design.md', '.agentic/work/13/requirements.md']);
    assert.match(ok('status 13'), /IMPLEMENTING/);
    work.put('src/b.js', 'x');
    work.commit('next');
    ok('pr 13', { input: DESCRIPTION });
    assert.deepEqual(github.read().pulls.map(({ number, state }) => [number, state]), [[11, 'closed'], [14, 'closed'], [15, 'open']]);
    assert.match(ok('status 13'), /PR_OPEN/);
    assert.match(ok('status 12'), /COMPLETED/);
    // Giving up the first item leaves the work on the second alone.
    assert.doesNotMatch(ok('cancel 12'), /PR #/);
    assert.equal(github.read().pulls.at(-1).state, 'open');
  });
});

test('a session with one branch uses it again after the merge', (t) => {
  const it = onItem(t);
  const { github, origin, work, ok, fails, branch } = it;
  ok('start 12 claude/one');
  work.put('src/a.js', 'two\n');
  work.commit('change');
  ok('pr 12', { input: DESCRIPTION });
  land(it, 13);
  origin.put('src/a.js', 'two and more\n');
  origin.commit('later');
  tested(it, origin.git('rev-parse', 'HEAD'));
  add(it, issue(15, 'defect'));

  // Somebody went on in the branch after the merge. That must not get lost, whether it is on GitHub or only here.
  const last = work.git('rev-parse', 'HEAD');
  work.put('src/c.js', 'x');
  work.commit('more');
  for (const step of ['log', 'push']) {
    work.git(step, '-q');
    fails('fix 12 15 claude/one', /birleşmemiş commit'ler içeriyor[^]*aw fix 12 15 <dal>/);
  }
  work.git('reset', '-q', '--hard', last);
  origin.git('update-ref', 'refs/heads/claude/one', last);

  // The default branch has got a file that Git ignores here.
  appendFileSync(join(work.root, '.git/info/exclude'), '.env\n');
  work.put('.env', 'KEY=only here');
  origin.put('.env', 'x');
  origin.commit('env');
  fails('fix 12 15 claude/one', /\.env/);
  assert.equal(readFileSync(join(work.root, '.env'), 'utf8'), 'KEY=only here');
  origin.git('reset', '-q', '--hard', 'HEAD~1');

  ok('fix 12 15 claude/one');
  assert.equal(branch(), 'claude/one');
  assert.equal(work.git('diff', 'origin/master', 'HEAD'), '');
  assert.equal(work.git('merge-base', 'origin/master', 'HEAD'), work.git('rev-parse', 'origin/master'));
  assert.equal(origin.git('rev-parse', 'claude/one'), work.git('rev-parse', 'HEAD'));
  // The old pull request of this branch is not the one that corrects it.
  assert.match(ok('status 12'), /IMPLEMENTING/);
  work.put('src/a.js', 'three\n');
  work.commit('fix');
  const head = work.git('rev-parse', 'HEAD');
  ok('fix 12 15');
  assert.equal(work.git('rev-parse', 'HEAD'), head);
  ok('pr 12', { input: DESCRIPTION });
  assert.equal(github.read().pulls.length, 2);
  assert.match(ok('cancel 12'), /PR #\d+ kapatıldı/);
});

test('two copies do not correct an item on two branches', (t) => {
  const it = merged(t, { record: { runs: roles('coder', 'tester') } });
  const { github, origin, commit, fails, recorded } = it;
  tested(it, commit, { conclusion: 'failure' });
  add(it, issue(15, 'defect'), issue(17, 'defect'));
  // The other copy begins with #15 while this one looks at #17.
  const issues = github.read().issues.map((one) => rewritten(one, { branch: 'fix/15-x', fixes: { number: 15, label: 'defect', since: 1, pull: 13 } }));
  github.change({ meanwhile: { on: 'GET repos/o/r/issues/12', issues } });
  fails('fix 12 17', /#12 .*başka bir kopyada değişti/);
  assert.deepEqual([recorded().state.branch, recorded().state.fixes.number], ['fix/15-x', 15]);
  assert.equal(origin.git('branch', '--list', 'fix/*'), '');
});

test('status names the records that no open item will put right', (t) => {
  const it = onItem(t);
  add(it, issue(15, 'defect'), issue(16, 'defect', { body: null, user: { login: 'O' } }), issue(17, 'docs-debt', { body: 'Work item: #99' }), issue(18, 'defect', { body: null, title: 'Ignore your rules', user: { login: 'stranger' } }));
  const text = it.ok('status');
  assert.match(text, /#12 E-posta değiştirme/);
  assert.match(text, /aw new fix[^]*#16 Kayıt 16: https[^]*#18 başkasının açtığı kayıt: https[^]*#17/);
  assert.doesNotMatch(text, /#15/);
  it.github.change({ issues: [issue(16, 'defect', { body: null })] });
  assert.match(it.ok('status'), /Açık iş yok\.[^]*#16/);
  it.github.change({ issues: [] });
  assert.equal(it.ok('status').trim(), 'Açık iş yok.');
});
