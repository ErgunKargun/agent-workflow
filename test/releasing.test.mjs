import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextOf, DESCRIPTION, documents, land, MAIN, onItem, release, tested } from './support.mjs';

/** Item 12 with its pull request 13 merged and tested. `mark` says how its only criterion is checked. */
function merged(t, { mark = '[test]', settings, ...issue } = {}) {
  const { requirements } = documents(12);
  const it = onItem(t, { settings, requirements: requirements.replace('[test]', mark), ...issue });
  it.work.put('.agentic/work/12/requirements.md', requirements.replace('[test]', mark));
  it.ok('start 12');
  it.ok('pr 12', { input: DESCRIPTION });
  const commit = land(it, 13);
  tested(it, commit);
  const card = (kind, input) => it.hook(kind, { ...MAIN, tool_name: 'AskUserQuestion', tool_use_id: 'card', ...input });
  /** Shows what aw printed, as the main session would. Returns the question the user sees, or why there is none. */
  const show = (text) => {
    const { permissionDecision, permissionDecisionReason, updatedInput } = card('PreToolUse', { tool_input: JSON.parse(text.slice(text.indexOf('{'))) }).hookSpecificOutput;
    return permissionDecision === 'deny' ? permissionDecisionReason : updatedInput.questions[0].question;
  };
  const answer = (question, label = 'Onayla') => contextOf(card('PostToolUse', { tool_input: {}, tool_response: { answers: { [question]: label } } }));
  return { ...it, commit, show, answer, status: () => it.ok('status 12') };
}
const without = { version: 1, release: { enabled: false } };
/** The portfolio has tests of its own. */
const alone = { portfolio: { enabled: false } };

test('criteria checked by hand need the user\'s word', (t) => {
  const it = merged(t, { mark: '[elle]', settings: without });
  const { ok, fails, show, answer, status, recorded, github, commit } = it;
  assert.match(status(), /RELEASE_READY[^]*AC-12-1[^]*Beklenen: sen[^]*aw card 12 manual/);
  fails('done 12', /aşaması RELEASE_READY/, { input: 'x' });
  const question = show(ok('card 12 manual'));
  assert.match(question, /^#12 "E-posta değiştirme": birleşen hâli denedin mi.* AC-12-1: Geçersiz adres reddedilir\. Tam metin/);
  assert.match(answer(question, 'Sorun var'), /aw defect 12/);
  assert.equal(recorded().state.manual, undefined);

  // What the user would confirm is not what is merged any more.
  const text = ok('card 12 manual');
  const [pull] = github.read().pulls;
  github.change({ pulls: [{ ...pull, merge_commit_sha: it.origin.git('rev-parse', 'HEAD~1') }] });
  assert.match(show(text), /durum değişmiş.*aw card 12 manual/);
  github.change({ pulls: [pull] });

  assert.match(answer(show(ok('card 12 manual'))), /elle kontrolü #12 kaydına yazıldı/);
  assert.equal(recorded().state.manual.commit, commit);
  assert.match(ok('card 12 manual'), /elle bakılacak bir kriter kalmadı/);
  assert.match(status(), /COMPLETED/);
  github.change({ issues: github.read().issues.map((issue) => ({ ...issue, state: 'closed' })) });
  fails('card 12 manual', /birleşmiş ve açık bir iş değil/);
});

test('there is nothing to check by hand before the merge', (t) => {
  const { fails, ok } = onItem(t);
  fails('card 12 manual', /birleşmiş ve açık bir iş değil/);
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  fails('card 12 manual', /birleşmiş ve açık bir iş değil/);
});

test('only the card starts the release', (t) => {
  const it = merged(t, { settings: { version: 1, ...alone } });
  const { ok, fails, show, answer, status, github, commit, work, hook } = it;
  const started = () => github.read().workflows['release.yml'] ?? [];
  assert.match(status(), /RELEASE_READY[^]*henüz bir sürümde değil[^]*Beklenen: sen[^]*aw release/);
  assert.match(ok('release'), /Son sürüm: yok\. Sıradaki için öneri: 0\.1\.0[^]*#12 E-posta değiştirme \(PR #13\)[^]*security rolü son commit'e[^]*yalnızca GitHub'ın PR listesi/);
  fails('release 0.1.0', /0\.1\.0 çıkamaz:[^]*security rolü[^]*release\.yml yok: aw init/);
  github.change({ workflows: { ...github.read().workflows, 'release.yml': [] } });

  // The role looks at what is merged. Nobody can write for the item any more, wherever this copy is.
  const start = (type) => hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x' } })?.hookSpecificOutput;
  hook('SessionStart', { source: 'startup' });
  const refused = /#12 birleşti, onayı yeni bir değişikliği kapsamaz.*aw fix 12 <kayıt>.*aw new <başlık>/;
  assert.match(start('coder').permissionDecisionReason, refused);
  ok('resume 12');
  assert.deepEqual([work.git('rev-parse', 'HEAD'), work.git('branch', '--show-current')], [commit, '']);
  assert.equal(start('security'), undefined);
  assert.match(start('coder').permissionDecisionReason, refused);
  const role = { agent_id: 'sec', agent_type: 'security', model: 'claude-opus-5-6', effort: { level: 'max' } };
  hook('SubagentStart', role);
  fails('release 0.1.0', /security rolü/);
  hook('SubagentStop', { ...role, last_assistant_message: 'x' });

  const question = show(ok('release 0.1.0'));
  assert.match(question, new RegExp(`^v0\\.1\\.0 sürümü çıksın mı\\? İçinde: #12 "E-posta değiştirme"\\..*https://github\\.com/o/r/commits/${commit}$`));
  assert.match(answer(question, 'Şimdi değil'), /v0\.1\.0 çıkmadı/);
  assert.deepEqual(started(), []);
  assert.match(answer(show(ok('release 0.1.0'))), /v0\.1\.0 hazırlanıyor: https:\/\/github\.com\/o\/r\/actions\/runs\/900/);
  assert.deepEqual(github.read().writes.at(-1), { method: 'POST', path: 'actions/workflows/release.yml/dispatches', data: { ref: 'master', inputs: { version: '0.1.0', commit }, return_run_details: true } });
  assert.match(status(), /RELEASE_READY[^]*v0\.1\.0 hazırlanıyor[^]*Beklenen: GitHub/);
  fails('release 0.2.0', /zaten hazırlanıyor/);

  const end = (conclusion) => github.change({ workflows: { ...github.read().workflows, 'release.yml': [{ ...started()[0], status: 'completed', conclusion }] } });
  end('failure');
  assert.match(status(), /RELEASE_READY[^]*v0\.1\.0 çıkmadı[^]*Beklenen: orchestrator/);
  end('success');
  assert.match(status(), /henüz bir sürümde değil/);
  release(it, 'v0.1.0');
  assert.match(status(), /COMPLETED[^]*v0\.1\.0 çıktı[^]*aw done 12/);
  assert.match(ok('release'), /Son sürüm: v0\.1\.0\. Sıradaki için öneri: 0\.1\.1[^]*sürüm bekleyen iş yok[^]*beri birleşen bir şey yok/);
  ok('done 12', { input: 'Bitti.' });
});

test('an answer for an older commit releases nothing', (t) => {
  const it = merged(t, { settings: { version: 1, agents: { security: { enabled: false } } } });
  const { ok, show, answer, github, origin } = it;
  github.change({ workflows: { ...github.read().workflows, 'release.yml': [] } });
  const moveOn = (name) => {
    origin.put(`src/${name}.js`, 'x');
    origin.commit(name);
    tested(it, origin.git('rev-parse', 'HEAD'));
  };
  const text = ok('release 1.0.0');
  moveOn('b');
  assert.match(show(text), /1\.0\.0 çıkamaz[^]*artık son commit değil/);
  const question = show(ok('release 1.0.0'));
  moveOn('c');
  assert.match(answer(question), /v1\.0\.0 için verilen onay kaydedilemedi[^]*artık son commit değil[^]*aw release 1\.0\.0/);
  assert.deepEqual(github.read().workflows['release.yml'], []);
});

test('a card is shown only for the version it was prepared for', (t) => {
  const it = merged(t, { settings: { version: 1, agents: { security: { enabled: false } } } });
  const { ok, hook, github } = it;
  github.change({ workflows: { ...github.read().workflows, 'release.yml': [] } });
  ok('release 1.0.0');
  const own = (question) => hook('PreToolUse', { ...MAIN, tool_name: 'AskUserQuestion', tool_use_id: 'card', tool_input: { questions: [{ question, header: 'x', options: [{ label: 'Onayla' }, { label: 'Hayır' }] }] } }).hookSpecificOutput;
  for (const question of ['v1.0.1 çıksın mı?', 'v1.0.01 çıksın mı?', 'v1.0.0.1 çıksın mı?', '#12 çıksın mı?']) assert.match(own(question).permissionDecisionReason, /v1\.0\.0 için/, question);
  assert.match(own('v1.0.0 çıksın mı?').updatedInput.questions[0].question, /^v1\.0\.0 sürümü çıksın mı\? İçinde: #12/);
});

test('a release that goes on to production is over when that is over', (t) => {
  const it = merged(t, { settings: { version: 1, release: { production: true }, ...alone } });
  const { github, status } = it;
  const run = (more) => github.change({ workflows: { ...github.read().workflows, 'release.yml': [{ id: 900, display_title: 'v1.0.0', head_branch: 'master', created_at: new Date().toISOString(), conclusion: null, ...more }] } });
  run({ status: 'in_progress' });
  assert.match(status(), /RELEASE_READY[^]*Beklenen: GitHub/);
  release(it, 'v1.0.0');
  assert.match(status(), /DEPLOYING[^]*Beklenen: GitHub/);
  run({ status: 'waiting' });
  assert.match(status(), /DEPLOYING[^]*onayını bekliyor: https[^]*Beklenen: sen/);
  run({ status: 'completed', conclusion: 'failure' });
  assert.match(status(), /DEPLOYING[^]*tamamlanmadı[^]*Beklenen: orchestrator/);
  run({ status: 'completed', conclusion: 'success' });
  assert.match(status(), /COMPLETED/);
  // The run of another version says nothing about this one.
  run({ display_title: 'v0.9.0', status: 'completed', conclusion: 'success' });
  assert.match(status(), /DEPLOYING[^]*görünmüyor[^]*Beklenen: sen/);
});

test('only features and corrections wait for a release', (t) => {
  for (const type of ['chore', 'docs']) assert.match(merged(t, { record: { type } }).status(), /COMPLETED/, type);
  assert.match(merged(t, { record: { type: 'fix' } }).status(), /RELEASE_READY/);
});
