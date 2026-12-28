import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { repositoryOf } from '../scripts/github.mjs';
import { defaults, readSession, saveSession } from '../scripts/project.mjs';
import { find } from '../scripts/run.mjs';
import { begin, claim, readRuns, saveRun } from '../scripts/runs.mjs';
import { withLock } from '../scripts/store.mjs';
import { alive, clone, CONFIG, folder, standIns, waitFor, workcopy } from './support.mjs';

const AW = fileURLToPath(new URL('../scripts/aw.mjs', import.meta.url));
const REVIEWER = { version: 1, agents: { reviewer: { approval: [] } } };

/** A project with an open session, in which `aw` runs with stand-ins for the programs it calls. */
function project(t, settings, plans = {}) {
  const { folder: home, origin, work } = clone(t, settings);
  const log = join(home, 'github.log');
  const identity = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((who) => [[`GIT_${who}_NAME`, 't'], [`GIT_${who}_EMAIL`, 't@example.com']]));
  const env = { ...standIns(t, { claude: {}, codex: {}, ...plans, gh: { log, ...plans.gh } }), ...identity, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_CODE_REMOTE: '' };
  const place = { common: join(work.root, '.git') };
  saveSession(place, { id: 's1', root: work.root, startedAt: 1, overrides: {} });
  const aw = (args, { input = '', cwd = work.root, ...more } = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [AW, ...args.split(' ')], { cwd, input, encoding: 'utf8', env: { ...env, ...more } });
    return { status, text: stdout + stderr };
  };
  return {
    home, origin, work, env, aw,
    overrides: () => readSession(place, 's1').overrides, runs: () => readRuns(join(place.common, 'agentic')),
    effort: (role, root = work.root) => /\neffort: (.+)\n/.exec(readFileSync(join(root, '.claude', 'agents', `${role}.md`), 'utf8'))[1],
    github: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : []),
  };
}

test('init adds what is missing and keeps what is there', (t) => {
  const { work, aw } = project(t, null);
  work.put('.claude/settings.json', '{"permissions":{"allow":["Bash(npm test)"]},"effortLevel":"high","env":{"X":"1"}}');
  const { status, text } = aw('init');
  assert.equal(status, 0);
  assert.match(text, /effortLevel = "high".*"xhigh" bekliyor/);
  const settings = () => readFileSync(join(work.root, '.claude/settings.json'), 'utf8');
  assert.deepEqual(JSON.parse(settings()), { permissions: { allow: ['Bash(npm test)'] }, effortLevel: 'high', env: { X: '1', CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: '1' }, switchModelsOnFlag: false });
  assert.deepEqual(JSON.parse(readFileSync(join(work.root, CONFIG), 'utf8')), { version: 1 });
  work.put(CONFIG, '{"version":1,"agents":{"refactor":{"enabled":true}}}');
  const before = settings();
  aw('init');
  assert.equal(settings(), before);
  assert.match(readFileSync(join(work.root, CONFIG), 'utf8'), /refactor/);
  const compact = JSON.stringify(JSON.parse(before));
  work.put('.claude/settings.json', compact);
  aw('init');
  assert.equal(settings(), compact);
  work.put('.claude/settings.json', '{ // mine');
  assert.equal(aw('init').status, 1);
  assert.equal(settings(), '{ // mine');
  assert.match(aw('init', { cwd: folder(t) }).text, /Git deposu değil/);
});

test('shows the roles and the settings with their mistakes', (t) => {
  const { aw } = project(t, { version: 1, agents: { coder: { effort: 'xhigh' } } });
  assert.match(aw('agents').text, /\| coder \| Claude \| claude-opus-5-6 \| xhigh \| açık \|[^]*\| refactor .* kapalı \|/);
  assert.match(aw('config').text, /Kaynak: origin\/master \([0-9a-f]{7}\)[^]*"effort": "xhigh"/);
  const broken = project(t, { version: 1, agents: { coder: { effort: 'maximum' } } });
  assert.match(broken.aw('agents').text, /hiçbir rol başlamaz[^]*"maximum" olamaz/);
  assert.match(project(t, null).aw('agents').text, /kurulu değil.*aw init/);
});

test('set changes the settings of this session only and at once', (t) => {
  const { work, home, aw, overrides, effort } = project(t);
  const { status, text } = aw('config set agents.coder.effort max agents.coder.maxTurns 40');
  assert.equal(status, 0, text);
  assert.match(text, /agents\.coder\.effort = "max"[^]*aw config publish/);
  assert.doesNotMatch(text, /\/effort/);
  assert.deepEqual(overrides(), { agents: { coder: { effort: 'max', maxTurns: 40 } } });
  assert.equal(effort('coder'), 'max');
  assert.match(aw('agents', { CLAUDE_CODE_SESSION_ID: 's2' }).text, /\| coder \| Claude \| claude-opus-5-6 \| high \|/);
  // In another worktree the role files still belong where the session was started.
  work.git('worktree', 'add', '-q', '-b', 'side', join(home, 'tree'));
  aw('config set agents.coder.effort low', { cwd: join(home, 'tree') });
  assert.equal(effort('coder'), 'low');
  assert.equal(existsSync(join(home, 'tree', '.claude')), false);
  assert.match(aw('config set agents.orchestrator.effort high').text, /\/effort high/);
  assert.match(aw('config set agents.coder.effort max', { CLAUDE_CODE_SESSION_ID: '' }).text, /oturumuna bağlıdır/);
});

test('set refuses a wrong value and writes nothing', (t) => {
  const { aw, overrides } = project(t);
  for (const [args, expected] of [
    ['agents.coder.effort maximum', /"maximum" olamaz/], ['agents.coder.modell x', /böyle bir ayar yok/], ['agents.coder.model opus', /tam adı/], ['agents.pilot.effort max', /böyle bir rol yok/],
    ['agents.documentation.provider anthropic', /agents\.documentation\.model/], ['agents.coder.effort', /Kullanım/], ['__proto__.x 1', /böyle bir ayar yok/],
  ]) {
    const { status, text } = aw(`config set ${args}`);
    assert.equal(status, 1);
    assert.match(text, expected);
  }
  assert.deepEqual(overrides(), {});
  assert.equal(aw('config set agents.documentation.provider anthropic agents.documentation.model claude-opus-5-6').status, 0);
});

test('set names a model or an effort that does not run and keeps the old one', (t) => {
  const { aw, overrides, effort } = project(t, undefined, { claude: { models: { 'claude-opus-9-9': { error: 'It may not exist.' }, 'claude-opus-4-8': { as: 'claude-opus-4-6' }, 'claude-haiku-5-5': { effort: 'high' } } } });
  aw('config set agents.security.enabled false');
  for (const [args, expected] of [
    ['agents.coder.model claude-opus-9-9', /claude-opus-9-9 \(high\) çalışmadı: It may not exist\./],
    ['agents.coder.model claude-opus-4-8', /claude-opus-4-8 istendi, cevap veren model: claude-opus-4-6/],
    ['agents.coder.model claude-haiku-5-5 agents.coder.effort max', /max istendi, çalışan efor: high/],
    ['agents.reviewer.model gpt-9', /gpt-9 modeli yok/],
  ]) {
    const { status, text } = aw(`config set ${args}`);
    assert.equal(status, 1);
    assert.match(text, expected);
  }
  assert.deepEqual(overrides(), { agents: { security: { enabled: false } } });
  assert.equal(effort('coder'), 'high');
});

test('nothing is asked of Claude when the API would be billed for it', (t) => {
  const log = join(folder(t), 'asked.log');
  const asked = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  const keys = { ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't' };
  for (const [login, expected] of [
    [{ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, /ücretli bir yolla[^]*ANTHROPIC_API_KEY/],
    [{ loggedIn: true, authMethod: 'api_key_helper', apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' }, /ücretli bir yolla[^]*apiKeyHelper/],
    [{ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, /ücretli bir yolla/],
    [{ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }, /ücretli bir yolla[^]*bedrock/], [{ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'gateway' }, /ücretli bir yolla[^]*gateway/],
    [{ loggedIn: false, authMethod: 'none' }, /giriş yapılmamış/], [{ loggedIn: true, authMethod: 'later' }, /ücretli bir yolla[^]*later/], ['{}', /okunamadı/], ['', /okunamadı/],
  ]) {
    const { aw, overrides } = project(t, undefined, { claude: { login, log } });
    const { status, text } = aw('config set agents.coder.effort max', keys);
    assert.equal(status, 1, text);
    assert.match(text, expected);
    assert.deepEqual(overrides(), {});
    assert.match(aw('doctor', keys).text, expected);
  }
  assert.deepEqual(asked(), []);
  // A key from the shell stays behind, and one in the user's settings is emptied.
  const { aw } = project(t, undefined, { claude: { login: { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' }, log } });
  assert.equal(aw('config set agents.coder.effort max', keys).status, 0);
  assert.deepEqual(asked(), ['[[null,""],[null,""]]']);
});

test('publish opens a pull request without touching the working copy', (t) => {
  const { origin, work, aw, github, env } = project(t, { version: 1, agents: { coder: { effort: 'high' } }, local: { agents: { tester: { effort: 'high' } } } });
  work.put('src/a.js', 'half done\n');
  work.put('src/b.js', 'staged\n');
  work.git('add', 'src/b.js');
  // Settings of the user add nothing to a push of the workflow.
  work.git('-c', 'tag.gpgSign=false', 'tag', '-a', 'v9', '-m', 'v9', 'HEAD');
  work.git('config', 'push.followTags', 'true');
  const state = () => [work.git('status', '--porcelain'), work.git('rev-parse', 'HEAD'), work.git('branch', '--show-current')];
  const before = state();
  assert.match(aw('config publish').text, /Kalıcı yapılacak bir ayar yok/);
  aw('config set agents.coder.effort max agents.tester.effort xhigh agents.analyst.effort max');
  const { status, text } = aw('config publish');
  assert.equal(status, 0, text);
  assert.match(text, /PR hazır: https:\/\/github\.com\/o\/r\/pull\/7/);
  assert.deepEqual(state(), before);

  const branch = origin.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/chore');
  assert.equal(origin.git('diff', '--name-only', 'master', branch), CONFIG);
  assert.equal(origin.git('tag'), '');
  assert.equal(origin.git('rev-parse', `${branch}^`), origin.git('rev-parse', 'master'));
  // A value the project sets for this environment is changed there. One that is already so is left out.
  assert.deepEqual(JSON.parse(origin.git('show', `${branch}:${CONFIG}`)), { version: 1, agents: { coder: { effort: 'max' } }, local: { agents: { tester: { effort: 'xhigh' } } } });
  const [opened, label] = github();
  assert.deepEqual([opened.body.head, opened.body.base], [branch, 'master']);
  assert.match(opened.body.body, /`agents\.coder\.effort` \| `"high"` \| `"max"`/);
  // Without this label a gate that does not know the file would merge the change by itself.
  assert.match(label.path, /issues\/7\/labels$/);
  assert.deepEqual(label.body, { labels: ['hold'] });

  // Anybody can open a pull request from a fork with a branch of the same name; it is never taken for ours.
  const pull = (number, ref, from) => ({ number, head: { ref, repo: from && { full_name: from } }, html_url: `https://github.com/o/r/pull/${number}` });
  const pulls = [pull(8, branch, 'stranger/r'), pull(9, 'chore/agentic-config-x', null), pull(7, branch, 'O/r'), pull(3, 'chore/agentic-config-old', 'o/r')];
  const again = aw('config publish', { FAKE_GH: JSON.stringify({ ...JSON.parse(env.FAKE_GH), pulls }) });
  assert.match(again.text, /pull\/7[^]*eski PR[^]*pull\/3/);
  assert.doesNotMatch(again.text, /pull\/[89]/);
  // The gate would merge a settings change that lacks its label, whoever failed to set it or took it away.
  const { method, path, body } = github().at(-1);
  assert.deepEqual([github().length, method, path, body], [3, 'POST', 'repos/o/r/issues/7/labels', { labels: ['hold'] }]);
  const labelled = pulls.map((pr) => ({ ...pr, labels: [{ name: 'hold' }] }));
  assert.equal(aw('config publish', { FAKE_GH: JSON.stringify({ ...JSON.parse(env.FAKE_GH), pulls: labelled }) }).status, 0);
  assert.equal(github().length, 3);
  const refused = aw('config publish', { FAKE_GH: JSON.stringify({ ...JSON.parse(env.FAKE_GH), pulls, refuse: '/labels' }) });
  assert.equal(refused.status, 1);
  assert.match(refused.text, /"hold" etiketi konamadı.*pull\/7/);
});

test('publish says what went wrong, and a second try continues from there', (t) => {
  const { origin, work, env, aw, github } = project(t);
  aw('config set agents.coder.effort max');
  const refusing = (refuse) => ({ FAKE_GH: JSON.stringify({ ...JSON.parse(env.FAKE_GH), refuse }) });
  const branches = () => origin.git('branch', '--list', 'chore/*').split('\n').filter(Boolean).length;
  assert.match(aw('config publish', { GIT_AUTHOR_NAME: '' }).text, /user\.name/);
  origin.git('config', 'receive.hideRefs', 'refs/heads/chore');
  assert.match(aw('config publish').text, /gönderilemedi/);
  origin.git('config', '--unset', 'receive.hideRefs');
  assert.equal(branches(), 0);

  assert.match(aw('config publish', { ...refusing('POST repos/o/r/pulls'), GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' }).text, /HTTP 404/);
  assert.equal(branches(), 1);
  const { status, text } = aw('config publish', refusing('/labels'));
  assert.equal(status, 1);
  assert.match(text, /"hold" etiketi konamadı.*pull\/7/);
  assert.equal(branches(), 1);
  assert.equal(github().length, 1);

  work.git('remote', 'remove', 'origin');
  assert.match(aw('config publish').text, /PR açılamaz/);
});

test('publish refuses a change that would break the settings of the cloud', (t) => {
  const { aw, github } = project(t, { version: 1, cloud: { agents: { documentation: { model: 'gpt-6-sol' } } } });
  assert.equal(aw('config set agents.documentation.provider anthropic agents.documentation.model claude-opus-5-6').status, 0);
  assert.match(aw('config publish').text, /cloud\.agents\.documentation\.model/);
  assert.deepEqual(github(), []);
});

test('run hands the task to Codex and records the run', (t) => {
  const { home, work, aw, runs } = project(t, REVIEWER, { codex: { record: '../record.json' } });
  const { status, text } = aw('run reviewer', { input: 'Look at src/a.js. Ölç.' });
  assert.equal(status, 0, text);
  assert.match(text, /^the report\n[^]*reviewer: gpt-6\.3-astra, max, 1 dakika, girdi 10 ve çıktı 3 token/);
  const { args, input, cwd } = JSON.parse(readFileSync(join(home, 'record.json'), 'utf8'));
  assert.equal(cwd, work.root);
  assert.ok(args.includes('read-only'));
  assert.match(input, /# Reviewer[^]*You may not change any file[^]*## Your task\n\nLook at src\/a\.js\. Ölç\./);
  const [run] = runs();
  assert.deepEqual([run.role, run.session, run.model, run.effort, run.problem, run.usage.output_tokens], ['reviewer', 's1', 'gpt-6.3-astra', 'max', null, 3]);
  assert.ok(run.endedAt);
  assert.deepEqual([run.write, run.until], [[], run.startedAt + (defaults.agents.reviewer.timeoutMinutes + 10) * 60_000]);
  assert.match(aw('runs').text, /\| reviewer \| codex-\w+ \| gpt-6\.3-astra \| max \| 1 dakika \| bitti \|/);
});

test('run starts nothing that may not start', (t) => {
  const { aw, runs } = project(t);
  for (const [args, input, expected] of [
    ['run reviewer', 'x', /Onay kaydı okunamıyor/], ['run coder', 'x', /Agent aracı/], ['run pilot', 'x', /kayıtlı bir rol değil/], ['run', 'x', /Kullanım/],
  ]) assert.match(aw(args, { input }).text, expected);
  assert.match(project(t, REVIEWER).aw('run reviewer').text, /Görev boş/);
  assert.match(project(t, { version: 1, agents: { reviewer: { approval: [], enabled: false } } }).aw('run reviewer', { input: 'x' }).text, /kapalı/);
  assert.deepEqual(runs(), []);
});

test('a Codex role that changed foreign files has no usable result', (t) => {
  const { aw, runs } = project(t, REVIEWER, { codex: { write: 'src/a.js' } });
  const { status, text } = aw('run reviewer', { input: 'x' });
  assert.equal(status, 1);
  assert.match(text, /src\/a\.js \(değişti\)/);
  assert.doesNotMatch(text, /the report/);
  assert.match(runs()[0].problem, /src\/a\.js/);
});

test('a Codex role that is stopped leaves no open record', { skip: process.platform === 'win32' && 'Windows ends a program without telling it' }, async (t) => {
  const { work, env, runs } = project(t, REVIEWER, { codex: { hang: 'pid' } });
  const child = spawn(process.execPath, [AW, 'run', 'reviewer'], { cwd: work.root, env });
  t.after(() => child.kill());
  child.stdin.end('x');
  const closed = new Promise((resolve) => child.on('close', resolve));
  await waitFor(() => existsSync(join(work.root, 'pid')));
  assert.equal(runs()[0].endedAt, null);
  child.kill('SIGTERM');
  await closed;
  assert.match(runs()[0].problem, /durduruldu/);
  assert.ok(runs()[0].endedAt);
  await waitFor(() => !alive(readFileSync(join(work.root, 'pid'), 'utf8')));
});

/** A project whose first role stops in the middle of looking at the files until `go` is there. */
function slowly(t, more = {}) {
  const writer = { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high', enabled: true, approval: [] };
  const all = project(t, { version: 1, agents: { refactor: writer, documentation: writer } }, more);
  const { home, work, env } = all;
  const at = (name) => join(home, name);
  mkdirSync(at('slow'));
  writeFileSync(at('slow/git'), `#!/bin/sh\ncase "$*" in status*) : > "${at('looks')}"; while [ ! -e "${at('go')}" ]; do sleep 0.05; done;; esac\nexec "${find('git')}" "$@"\n`, { mode: 0o755 });
  const start = (role, plan, path = env.PATH) => {
    const child = spawn(process.execPath, [AW, 'run', role], { cwd: work.root, env: { ...env, FAKE_CODEX: JSON.stringify(plan), PATH: path } });
    t.after(() => child.kill());
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { text += chunk; });
    child.stdin.end('x');
    return { child, closed: new Promise((resolve) => child.on('close', (code) => resolve({ code, text }))) };
  };
  const first = start('refactor', { record: at('first') }, `${at('slow')}${delimiter}${env.PATH}`);
  return { ...all, at, start, first, looks: waitFor(() => existsSync(at('looks'))), go: () => writeFileSync(at('go'), '') };
}
const SLOW = { skip: process.platform === 'win32' && 'a stand-in for git would not be found there' };

test('a Codex role has its place before it looks at the files', SLOW, async (t) => {
  const { work, at, start, first, looks, go, runs } = slowly(t);
  await looks;
  const { code, text } = await start('documentation', { record: at('second') }).closed;
  assert.equal(code, 1);
  assert.match(text, /refactor/);
  assert.equal(existsSync(at('second')), false);
  // What was there before it looked is not its work.
  work.put('src/a.js', 'by somebody else');
  go();
  const { code: status, text: answer } = await first.closed;
  assert.equal(status, 0, answer);
  assert.equal(existsSync(at('first')), true);
  assert.deepEqual(runs().map(({ role, problem }) => [role, problem]), [['refactor', null]]);
});

test('a Codex role that is stopped while it looks at the files leaves no open record', SLOW, async (t) => {
  const { at, first, looks, go, runs } = slowly(t);
  await looks;
  first.child.kill('SIGTERM');
  go();
  assert.equal((await first.closed).code, 130);
  assert.equal(existsSync(at('first')), false);
  assert.match(runs()[0].problem, /durduruldu/);
  assert.ok(runs()[0].endedAt);
});

test('runs that start at the same moment get their places one after the other', async (t) => {
  const home = folder(t);
  const run = (id) => ({ id, startedAt: 1, until: 11, endedAt: null, before: null });
  saveRun(home, { ...run('from a clock that was ahead'), startedAt: Date.now() + 60_000 });
  const places = [];
  for (const { startedAt, until } of await Promise.all(['a', 'b', 'c'].map((id) => claim(home, run(id))))) {
    assert.equal(until - startedAt, 10); // Its time begins when it has its place.
    places.push(startedAt);
  }
  assert.ok(places.every((place) => place > Date.now() + 50_000));
  assert.equal(new Set(places).size, 3);
  assert.deepEqual(readRuns(home).map(({ startedAt }) => startedAt).sort().slice(1), places.sort());
  // Nobody gets a place while another process still gives one.
  const other = withLock(home, 'runs', async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    saveRun(home, { ...run('d'), startedAt: places[2] + 60_000 });
  });
  assert.ok((await claim(home, run('e'))).startedAt > places[2] + 60_000);
  await other;
});

test('a record that was left open can be closed by hand', (t) => {
  const { work, aw, runs } = project(t);
  saveRun(join(work.root, '.git', 'agentic'), begin({ id: 'a1', role: 'coder', session: 's1', root: work.root, config: defaults }));
  assert.match(aw('runs').text, /\| coder \| a1 .* çalışıyor \|/);
  assert.match(aw('runs end a2').text, /Böyle bir çalışma yok: a2/);
  assert.equal(aw('runs end a1').status, 0);
  assert.ok(runs()[0].endedAt);
  assert.match(aw('runs end a1').text, /zaten bitmiş/);
});

test('doctor passes a complete set-up and names whatever is missing', (t) => {
  const complete = project(t);
  complete.aw('init');
  const { status, text } = complete.aw('doctor');
  assert.equal(status, 0, text);
  assert.doesNotMatch(text, /✗/);
  assert.match(text, /✓ Claude modelleri, gerçek çağrıyla \(claude-opus-5-6 max, claude-opus-5-6 high\)/);

  const { aw } = project(t, { version: 1, agents: { coder: { model: 'claude-opus-9-9' }, tester: { effort: 'maximum' } } }, {
    claude: { version: '2.1.300', models: { 'claude-opus-9-9': { error: 'It may not exist.' } } }, codex: { login: 'Not logged in' }, gh: { refuse: 'repos/' },
  });
  const broken = aw('doctor');
  assert.equal(broken.status, 1);
  for (const expected of [/✗ Claude Code 2\.1\.300\n.*2\.1\.345/, /✗ GitHub\n.*gh auth login/, /"maximum" olamaz/, /switchModelsOnFlag = false/, /claude-opus-9-9 \(high\) çalışmadı: It may not exist/, /codex login/]) assert.match(broken.text, expected);
  const elsewhere = project(t, null);
  elsewhere.work.git('remote', 'set-url', 'origin', elsewhere.origin.root);
  assert.match(elsewhere.aw('doctor').text, /✗ GitHub\n.*GitHub'da değil[^]*✗ Proje ayarı\n.*aw init/);
});

test('only an address on GitHub names a repository there', (t) => {
  const { root, git } = workcopy(folder(t));
  git('init', '-q');
  assert.equal(repositoryOf(root), null);
  for (const [address, expected] of [
    ['https://github.com/o/r', 'o/r'], ['https://github.com/o/my.app.git', 'o/my.app'], ['https://user:key@github.com/o/r.git/', 'o/r'],
    ['git@github.com:o/r.git', 'o/r'], ['git@github.com-work:o/r.git', 'o/r'], ['ssh://git@ssh.github.com:443/o/r.git', 'o/r'],
    ['https://gitlab.com/o/r.git', null], ['https://github.com.example.org/o/r', null], ['https://example.org/github.com/o/r/x', null], ['/home/me/o/r', null], ['C:\\code\\o\\r', null],
  ]) {
    git('config', 'remote.origin.url', address);
    assert.equal(repositoryOf(root), expected, address);
  }
});

test('an unknown command shows the usage', (t) => {
  const { aw } = project(t);
  assert.equal(aw('help').status, 0);
  for (const args of ['agent', 'config sett', 'runs stop']) {
    const { status, text } = aw(args);
    assert.equal(status, 1, args);
    assert.match(text, /Kullanım:[^]*aw agents/);
  }
});
