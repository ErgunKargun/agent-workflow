import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { defaults, resolve } from '../scripts/config.mjs';
import { repositoryOf } from '../scripts/github.mjs';
import { find } from '../scripts/run.mjs';
import { begin, claim, readRuns, saveRun } from '../scripts/runs.mjs';
import { withLock } from '../scripts/store.mjs';
import { rulesetFor } from '../scripts/workflows.mjs';
import { alive, AW, clone, CONFIG, folder, installed, waitFor, withSite, workcopy } from './support.mjs';

const REVIEWER = { version: 1, agents: { reviewer: { approval: [] } } };

/** A project with an open session. Its first pull request gets the number 7. */
function project(t, settings, plans) {
  const it = installed(t, settings, plans);
  it.github.change({ issues: [{ number: 6, state: 'closed', body: '', user: { login: 'o' } }] });
  it.session({});
  return { ...it, overrides: () => it.session().overrides, effort: (role, root = it.work.root) => /\neffort: (.+)\n/.exec(readFileSync(join(root, '.claude', 'agents', `${role}.md`), 'utf8'))[1] };
}

test('init adds what is missing and keeps what is there', (t) => {
  const { work, aw } = project(t, null);
  work.put('.claude/settings.json', '{"permissions":{"allow":["Bash(npm test)"]},"effortLevel":"high","env":{"X":"1"}}');
  const { status, text } = aw('init');
  assert.equal(status, 0);
  assert.match(text, /effortLevel = "high".*expects "xhigh"/);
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
  assert.match(aw('init', { cwd: folder(t) }).text, /not a Git repository/);
});

test('init adds the workflows and keeps the project\'s own', (t) => {
  const { work, origin, aw } = project(t, null);
  const has = (path) => existsSync(join(work.root, path));
  const read = (path) => readFileSync(join(work.root, path), 'utf8');
  origin.git('branch', '-m', 'main');
  work.put('package.json', '{}');
  work.put('build.gradle.kts', '');
  const first = aw('init');
  assert.equal(first.status, 0, first.text);
  for (const name of ['ci', 'label', 'review-gate', 'post-merge', 'release']) assert.ok(has(`.github/workflows/${name}.yml`), name);
  assert.match(read('.github/workflows/post-merge.yml'), /branches: \[main\]/);
  assert.deepEqual([...read('.github/dependabot.yml').matchAll(/package-ecosystem: (.+)/g)].map(([, name]) => name), ['github-actions', 'npm', 'gradle']);
  assert.match(read('.github/pull_request_template.md'), /^Work item: #\n[^]*## Documentation impact/);
  assert.match(first.text, /Still to do:\n- The project has not written its own commands: ci\.yml, post-merge\.yml\n/);
  const second = aw('init');
  assert.match(second.text, /^Was there already and stays as it is: /);
  assert.doesNotMatch(second.text, /Added:/);

  const own = project(t, { version: 1, release: { enabled: false } });
  const files = {
    '.github/workflows/build.yml': 'name: Build\non: [push, pull_request]\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps: []\n',
    '.github/workflows/gate.yaml': 'name: Gate\non:\n  workflow_run:\n    workflows: [Build]\njobs:\n  gate:\n    steps:\n      - uses: ErgunKargun/agent-workflow@v1\n        with:\n          after-merge: build.yml\n',
    // It hears of labels as well, but it is not the one the gate waits for.
    '.github/workflows/notify.yml': 'name: Notify\non:\n  pull_request:\n    types: [labeled, unlabeled]\njobs:\n  tell:\n    steps: []\n',
    '.github/dependabot.yaml': 'version: 2\n', 'docs/PULL_REQUEST_TEMPLATE.md': 'x\n', 'AGENTS.md': '# Ours\n', 'CLAUDE.md': 'x\n',
  };
  for (const [path, text] of Object.entries(files)) own.work.put(path, text);
  const { text } = own.aw('init');
  for (const [path, before] of Object.entries(files).filter(([path]) => path !== 'AGENTS.md')) assert.equal(readFileSync(join(own.work.root, path), 'utf8'), before, path);
  assert.match(readFileSync(join(own.work.root, 'AGENTS.md'), 'utf8'), /^# Ours\n\n## Code Review Rules\n/);
  assert.deepEqual(readdirSync(join(own.work.root, '.github')).sort(), ['dependabot.yaml', 'workflows']);
  assert.deepEqual(readdirSync(join(own.work.root, '.github/workflows')).sort(), ['build.yml', 'gate.yaml', 'label.yml', 'notify.yml', 'post-merge.yml']);
  for (const expected of [/gate\.yaml does not hear when a label is taken off/, /gate\.yaml does not start post-merge\.yml after a merge/, /jobs do not run for pull requests: security, acceptance/, /Examples of the jobs: .*templates/]) assert.match(text, expected);
  // The gate has to hear of the project's own workflow.
  rmSync(join(own.work.root, '.github/workflows/gate.yaml'));
  own.aw('init');
  assert.match(readFileSync(join(own.work.root, '.github/workflows/review-gate.yml'), 'utf8'), /workflows: \["Build", Label\]/);
  assert.doesNotMatch(text, /AGENTS\.md does not mention the approved documents/);
  // Rules from before the work items stay as they are, but Codex would not know of the approved documents.
  own.work.put('AGENTS.md', '## Code Review Rules\n\n- Ours.\n');
  assert.match(own.aw('init').text, /AGENTS\.md does not mention the approved documents/);
  // Settings with a mistake do not stop it. It names them.
  own.work.put(CONFIG, '{"version":1,"checks":"check"}');
  assert.match(own.aw('init').text, /config\.json is invalid: checks/);
});

test('prints the rules for the default branch with the checks of the project', (t) => {
  const { status, text } = project(t, { version: 1, checks: ['check', 'lint'] }).aw('ruleset');
  assert.equal(status, 0, text);
  assert.deepEqual(JSON.parse(text).rules.at(-1).parameters.required_status_checks.map(({ context }) => context), ['check', 'lint']);
  assert.match(project(t, { version: 1, checks: [] }).aw('ruleset').text, /settings are invalid:\n- checks/);
});

test('shows the roles and the settings with their mistakes', (t) => {
  const { aw } = project(t, { version: 1, agents: { coder: { effort: 'low' } } });
  assert.match(aw('agents').text, /\| coder \| Claude \| claude-opus-5-6 \| low \| on \|[^]*\| refactor .* off \|/);
  assert.match(aw('config').text, /Source: origin\/master \([0-9a-f]{7}\)[^]*"effort": "low"/);
  const broken = project(t, { version: 1, agents: { coder: { effort: 'maximum' } } });
  assert.match(broken.aw('agents').text, /no role starts[^]*"maximum" is not possible/);
  assert.match(project(t, null).aw('agents').text, /not installed.*aw init/);
});

test('set changes the settings of this session only and at once', (t) => {
  const { folder: home, work, aw, overrides, effort } = project(t);
  const { status, text } = aw('config set agents.coder.effort max agents.coder.maxTurns 40');
  assert.equal(status, 0, text);
  assert.match(text, /agents\.coder\.effort = "max"[^]*aw config publish/);
  assert.doesNotMatch(text, /\/effort/);
  assert.deepEqual(overrides(), { agents: { coder: { effort: 'max', maxTurns: 40 } } });
  assert.equal(effort('coder'), 'max');
  assert.match(aw('agents', { CLAUDE_CODE_SESSION_ID: 's2' }).text, /\| coder \| Claude \| claude-opus-5-6 \| xhigh \|/);
  // In another worktree the role files still belong where the session was started.
  work.git('worktree', 'add', '-q', '-b', 'side', join(home, 'tree'));
  aw('config set agents.coder.effort low', { cwd: join(home, 'tree') });
  assert.equal(effort('coder'), 'low');
  assert.equal(existsSync(join(home, 'tree', '.claude')), false);
  assert.match(aw('config set agents.orchestrator.effort high').text, /\/effort high/);
  assert.match(aw('config set security.blockAt medium').text, /gate and the checks on GitHub do not know the settings of a session\. security\.blockAt changes there/);
  assert.match(aw('config set agents.coder.effort max', { CLAUDE_CODE_SESSION_ID: '' }).text, /belongs to an open session/);
});

test('set refuses a wrong value and writes nothing', (t) => {
  const { aw, overrides } = project(t);
  for (const [args, expected] of [
    ['agents.coder.effort maximum', /"maximum" is not possible/], ['agents.coder.modell x', /no such setting/], ['agents.coder.model opus', /full name/], ['agents.pilot.effort max', /no such role/],
    ['agents.documentation.provider anthropic', /agents\.documentation\.model/], ['agents.coder.effort', /Usage/], ['__proto__.x 1', /no such setting/],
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
    ['agents.coder.model claude-opus-9-9', /claude-opus-9-9 \(xhigh\) did not run: It may not exist\./],
    ['agents.coder.model claude-opus-4-8', /claude-opus-4-8 was asked for, the model that answered: claude-opus-4-6/],
    ['agents.coder.model claude-haiku-5-5 agents.coder.effort max', /asked for max, the effort that ran: high/],
    ['agents.reviewer.model gpt-9', /no model gpt-9/],
  ]) {
    const { status, text } = aw(`config set ${args}`);
    assert.equal(status, 1);
    assert.match(text, expected);
  }
  assert.deepEqual(overrides(), { agents: { security: { enabled: false } } });
  assert.equal(effort('coder'), defaults.agents.coder.effort);
});

test('nothing is asked of Claude when the API would be billed for it', (t) => {
  const log = join(folder(t), 'asked.log');
  const asked = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []);
  const keys = { ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't' };
  for (const [login, expected] of [
    [{ loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, /way that costs money[^]*ANTHROPIC_API_KEY/],
    [{ loggedIn: true, authMethod: 'api_key_helper', apiProvider: 'firstParty', apiKeySource: 'apiKeyHelper' }, /way that costs money[^]*apiKeyHelper/],
    [{ loggedIn: true, authMethod: 'oauth_token', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, /way that costs money/],
    [{ loggedIn: true, authMethod: 'third_party', apiProvider: 'bedrock' }, /way that costs money[^]*bedrock/], [{ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'gateway' }, /way that costs money[^]*gateway/],
    [{ loggedIn: false, authMethod: 'none' }, /not logged in/], [{ loggedIn: true, authMethod: 'later' }, /way that costs money[^]*later/], ['{}', /could not be read/], ['', /could not be read/],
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
  const { origin, work, aw, github } = project(t, { version: 1, agents: { coder: { effort: 'high' } }, local: { agents: { tester: { effort: 'high' } } } });
  work.put('src/a.js', 'half done\n');
  work.put('src/b.js', 'staged\n');
  work.git('add', 'src/b.js');
  // Settings of the user add nothing to a push of the workflow.
  work.git('-c', 'tag.gpgSign=false', 'tag', '-a', 'v9', '-m', 'v9', 'HEAD');
  work.git('config', 'push.followTags', 'true');
  const state = () => [work.git('status', '--porcelain'), work.git('rev-parse', 'HEAD'), work.git('branch', '--show-current')];
  const before = state();
  assert.match(aw('config publish').text, /no setting to keep/);
  aw('config set agents.coder.effort max agents.tester.effort xhigh agents.analyst.effort max');
  const { status, text } = aw('config publish');
  assert.equal(status, 0, text);
  assert.match(text, /pull request is ready: https:\/\/github\.com\/o\/r\/pull\/7/);
  assert.deepEqual(state(), before);

  const branch = origin.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/chore');
  assert.equal(origin.git('diff', '--name-only', 'master', branch), CONFIG);
  assert.equal(origin.git('tag'), '');
  assert.equal(origin.git('rev-parse', `${branch}^`), origin.git('rev-parse', 'master'));
  // A value the project sets for this environment is changed there. One that is already so is left out.
  assert.deepEqual(JSON.parse(origin.git('show', `${branch}:${CONFIG}`)), { version: 1, agents: { coder: { effort: 'max' } }, local: { agents: { tester: { effort: 'xhigh' } } } });
  const [opened, label] = github.read().writes;
  assert.deepEqual([opened.data.head, opened.data.base], [branch, 'master']);
  assert.match(opened.data.body, /`agents\.coder\.effort` \| `"high"` \| `"max"`/);
  // Without this label a gate that does not know the file would merge the change by itself.
  assert.deepEqual([label.path, label.data], ['issues/7/labels', { labels: ['hold'] }]);

  // Anybody can open a pull request from a fork with a branch of the same name; it is never taken for ours.
  const pull = (number, head, from) => ({ number, state: 'open', head, from, base: 'master' });
  github.change({ pulls: [pull(8, branch, 'stranger/r'), pull(9, 'chore/agentic-config-x', null), pull(7, branch, 'O/r'), pull(3, 'chore/agentic-config-old', 'o/r')] });
  const again = aw('config publish');
  assert.match(again.text, /pull\/7[^]*Older pull requests[^]*pull\/3/);
  assert.doesNotMatch(again.text, /pull\/[89]/);
  // The gate would merge a settings change that lacks its label, whoever failed to set it or took it away.
  const { writes } = github.read();
  assert.deepEqual([writes.length, writes[2].method, writes[2].path, writes[2].data], [3, 'POST', 'issues/7/labels', { labels: ['hold'] }]);
  assert.equal(aw('config publish').status, 0);
  assert.equal(github.read().writes.length, 3);
  github.change({ pulls: [pull(7, branch, 'o/r')], refuse: [{ on: '/labels', status: 404 }] });
  const refused = aw('config publish');
  assert.equal(refused.status, 1);
  assert.match(refused.text, /not its label "hold".*pull\/7/);
});

test('a choice for the main session is kept where its defaults differ', async (t) => {
  const CLOUD = { CLAUDE_CODE_REMOTE: 'true' };
  const main = (model, effort) => `choose main claude ${model} ${effort}`;
  // With an empty section the project of the test names no orchestrator, so the defaults count.
  const base = { version: 1, local: {} };
  // Each case: what the project says, where the session runs, the choice, and what the project says afterwards.
  for (const [name, settings, env, choice, kept] of [
    ['in the cloud', {}, CLOUD, main('claude-sonnet-5-6', 'max'), { cloud: { agents: { orchestrator: { model: 'claude-sonnet-5-6' } } } }],
    ['only the effort in the cloud', {}, CLOUD, main('claude-opus-5-6', 'high'), { cloud: { agents: { orchestrator: { effort: 'high' } } } }],
    ['on the computer', {}, {}, main('claude-sonnet-5-6', 'high'), { local: { agents: { orchestrator: { provider: 'anthropic', model: 'claude-sonnet-5-6', effort: 'high' } } } }],
    ['what the project names itself', { agents: { orchestrator: { provider: 'anthropic', model: 'claude-opus-5-6' } } }, CLOUD, main('claude-sonnet-5-6', 'high'), { agents: { orchestrator: { provider: 'anthropic', model: 'claude-sonnet-5-6', effort: 'high' } } }],
    ['an effort the project names itself', { agents: { orchestrator: { effort: 'high' } } }, CLOUD, main('claude-opus-5-6', 'xhigh'), { agents: { orchestrator: { effort: 'xhigh' } } }],
  ]) await t.test(name, (t) => {
    const { origin, aw } = project(t, { ...base, ...settings });
    const chosen = aw(choice, env);
    assert.equal(chosen.status, 0, chosen.text);
    const { status, text } = aw('config publish', env);
    assert.equal(status, 0, text);
    const after = JSON.parse(origin.git('show', `${origin.git('for-each-ref', '--format=%(refname:short)', 'refs/heads/chore')}:${CONFIG}`));
    assert.deepEqual(after, { ...base, ...kept });
    // The other environment keeps what it had, unless the project names one setting for both.
    const mainIn = (given, environment) => { const { provider, model, effort } = resolve({ project: given, environment }).config.agents.orchestrator; return [provider, model, effort]; };
    const [here, there] = env === CLOUD ? ['cloud', 'local'] : ['local', 'cloud'];
    assert.deepEqual(mainIn(after, here), ['anthropic', ...choice.split(' ').slice(3)]);
    if (!kept.agents) assert.deepEqual(mainIn(after, there), mainIn({ ...base, ...settings }, there));
  });
});

test('publish says what went wrong, and a second try continues from there', (t) => {
  const { origin, work, aw, github } = project(t);
  aw('config set agents.coder.effort max');
  const refusing = (on) => github.change({ refuse: [{ on, status: 404 }] });
  const branches = () => origin.git('branch', '--list', 'chore/*').split('\n').filter(Boolean).length;
  assert.match(aw('config publish', { GIT_AUTHOR_NAME: '' }).text, /user\.name/);
  origin.git('config', 'receive.hideRefs', 'refs/heads/chore');
  assert.match(aw('config publish').text, /could not be pushed/);
  origin.git('config', '--unset', 'receive.hideRefs');
  assert.equal(branches(), 0);

  refusing('POST repos/o/r/pulls');
  assert.match(aw('config publish', { GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' }).text, /HTTP 404/);
  assert.equal(branches(), 1);
  refusing('/labels');
  const { status, text } = aw('config publish');
  assert.equal(status, 1);
  assert.match(text, /not its label "hold".*pull\/7/);
  assert.equal(branches(), 1);
  assert.equal(github.read().writes.length, 1);

  work.git('remote', 'remove', 'origin');
  assert.match(aw('config publish').text, /no pull request can be opened/);
});

test('publish refuses a change that would break the settings of the cloud', (t) => {
  const { aw, github } = project(t, { version: 1, cloud: { agents: { documentation: { model: 'gpt-6-sol' } } } });
  assert.equal(aw('config set agents.documentation.provider anthropic agents.documentation.model claude-opus-5-6').status, 0);
  assert.match(aw('config publish').text, /cloud\.agents\.documentation\.model/);
  assert.deepEqual(github.read().writes, []);
});

test('run hands the task to Codex and records the run', (t) => {
  const { folder: home, work, aw, runs } = project(t, REVIEWER, { codex: { record: '../record.json' } });
  const { status, text } = aw('run reviewer', { input: 'Look at src/a.js. Measure it.' });
  assert.equal(status, 0, text);
  assert.match(text, /^the report\n[^]*reviewer: gpt-6\.3-astra, max, 1 min, 6 tokens in, 4 from the cache, 3 out/);
  const { args, input, cwd } = JSON.parse(readFileSync(join(home, 'record.json'), 'utf8'));
  assert.equal(cwd, work.root);
  assert.ok(args.includes('read-only'));
  assert.match(input, /# Reviewer[^]*You may not change any file[^]*## Your task\n\nLook at src\/a\.js\. Measure it\./);
  const [run] = runs();
  assert.deepEqual([run.role, run.session, run.model, run.effort, run.problem, run.tokens], ['reviewer', 's1', 'gpt-6.3-astra', 'max', null, { in: 6, cached: 4, out: 3 }]);
  assert.ok(run.endedAt);
  assert.deepEqual([run.write, run.until], [[], run.startedAt + (defaults.agents.reviewer.timeoutMinutes + 10) * 60_000]);
  assert.match(aw('runs').text, /\| reviewer \| codex-\w+ \| gpt-6\.3-astra \| max \| 1 min \| done \|/);
});

test('run starts nothing that may not start', (t) => {
  const { aw, runs } = project(t);
  for (const [args, input, expected] of [
    ['run reviewer', 'x', /this session has none.*aw new/], ['run coder', 'x', /Agent tool/], ['run pilot', 'x', /not a registered role/], ['run', 'x', /Usage/],
  ]) assert.match(aw(args, { input }).text, expected);
  assert.match(project(t, REVIEWER).aw('run reviewer').text, /task is empty/);
  assert.match(project(t, { version: 1, agents: { reviewer: { approval: [], enabled: false } } }).aw('run reviewer', { input: 'x' }).text, /role is off/);
  assert.deepEqual(runs(), []);
});

test('a Codex role that changed foreign files has no usable result', (t) => {
  const { aw, runs } = project(t, REVIEWER, { codex: { write: 'src/a.js' } });
  const { status, text } = aw('run reviewer', { input: 'x' });
  assert.equal(status, 1);
  assert.match(text, /src\/a\.js \(changed\)/);
  assert.doesNotMatch(text, /the report/);
  assert.match(runs()[0].problem, /src\/a\.js/);
});

test('a Codex role does not begin when the branch has changed since its start was checked', async (t) => {
  const { folder: home, work, env, runs } = project(t, REVIEWER, { codex: { record: '../record.json' } });
  const child = spawn(process.execPath, [AW, 'run', 'reviewer'], { cwd: work.root, env });
  t.after(() => child.kill());
  let text = '';
  child.stderr.on('data', (part) => { text += part; });
  const closed = new Promise((resolve) => child.on('close', resolve));
  // A pipe does not hold that much. When it is through, the program reads its task, which it does after the check.
  await new Promise((resolve) => child.stdin.write('x'.repeat(1 << 20), resolve));
  work.git('switch', '-q', '-c', 'feature/y');
  child.stdin.end();
  assert.equal(await closed, 1);
  assert.match(text, /another branch was checked out/);
  assert.ok(runs()[0].endedAt);
  assert.equal(existsSync(join(home, 'record.json')), false);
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
  assert.match(runs()[0].problem, /Stopped before it was done/);
  assert.ok(runs()[0].endedAt);
  await waitFor(() => !alive(readFileSync(join(work.root, 'pid'), 'utf8')));
});

/** A project whose first role stops in the middle of looking at the files until `go` is there. */
function slowly(t, more = {}) {
  const writer = { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high', enabled: true, approval: [] };
  const all = project(t, { version: 1, agents: { devops: writer, documentation: writer } }, more);
  const { folder: home, work, env } = all;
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
  const first = start('devops', { record: at('first') }, `${at('slow')}${delimiter}${env.PATH}`);
  return { ...all, at, start, first, looks: waitFor(() => existsSync(at('looks'))), go: () => writeFileSync(at('go'), '') };
}
const SLOW = { skip: process.platform === 'win32' && 'a stand-in for git would not be found there' };

test('a Codex role has its place before it looks at the files', SLOW, async (t) => {
  const { work, at, start, first, looks, go, runs } = slowly(t);
  await looks;
  const { code, text } = await start('documentation', { record: at('second') }).closed;
  assert.equal(code, 1);
  assert.match(text, /devops/);
  assert.equal(existsSync(at('second')), false);
  // What was there before it looked is not its work.
  work.put('src/a.js', 'by somebody else');
  go();
  const { code: status, text: answer } = await first.closed;
  assert.equal(status, 0, answer);
  assert.equal(existsSync(at('first')), true);
  assert.deepEqual(runs().map(({ role, problem }) => [role, problem]), [['devops', null]]);
});

test('a Codex role that is stopped while it looks at the files leaves no open record', SLOW, async (t) => {
  const { at, first, looks, go, runs } = slowly(t);
  await looks;
  first.child.kill('SIGTERM');
  go();
  assert.equal((await first.closed).code, 130);
  assert.equal(existsSync(at('first')), false);
  assert.match(runs()[0].problem, /Stopped before it was done/);
  assert.ok(runs()[0].endedAt);
});

test('runs that start at the same moment get their places one after the other', async (t) => {
  const { root } = clone(t).work;
  const home = join(root, '.git', 'agentic');
  const run = (id) => ({ id, root, startedAt: 1, until: 11, endedAt: null });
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
  assert.match(aw('runs').text, /\| coder \| a1 .* running \|/);
  assert.match(aw('runs end a2').text, /no such run: a2/);
  assert.equal(aw('runs end a1').status, 0);
  assert.ok(runs()[0].endedAt);
  assert.match(aw('runs end a1').text, /already ended/);
});

/** The repository the actions come from, beside a project. Its tag v1 has all that the templates use. */
function withActions({ folder: home, github }) {
  mkdirSync(join(home, 'actions'));
  const origin = workcopy(join(home, 'actions'));
  origin.git('init', '-q', '-b', 'master');
  for (const path of ['', 'actions/security/', 'actions/acceptance/', 'actions/post-merge/', 'actions/release/']) origin.put(`${path}action.yml`, 'x\n');
  origin.commit('actions');
  origin.git('tag', 'v1');
  github.change({ others: { ...github.read().others, 'ErgunKargun/agent-workflow': { origin: origin.root } } });
  return origin;
}

/** Sets the workflow up in a project and brings its files to the default branch. */
function setUp({ work, origin, aw, github }) {
  aw('init');
  for (const name of ['ci', 'post-merge']) work.put(`.github/workflows/${name}.yml`, readFileSync(join(work.root, `.github/workflows/${name}.yml`), 'utf8').replace('The commands of the project are missing in this step.', 'x'));
  work.commit('set up');
  origin.git('pull', '--quiet', '--ff-only', work.root, 'HEAD');
  github.change({ rules: rulesetFor(['check', 'security', 'acceptance']).rules, scanning: 'configured' });
}

test('doctor passes a complete set-up and names whatever is missing', (t) => {
  const complete = project(t);
  setUp(complete);
  withActions(complete);
  const { status, text } = complete.aw('doctor');
  assert.equal(status, 0, text);
  assert.doesNotMatch(text, /✗/);
  for (const expected of [/✓ Claude models, with a real call \(claude-opus-5-6 max, claude-opus-5-6 xhigh\)/, /✓ Workflows\n✓ Action versions\n✓ Protection of master\n✓ CodeQL\n/]) assert.match(text, expected);

  const { aw, github } = project(t, { version: 1, agents: { coder: { model: 'claude-opus-9-9' }, tester: { effort: 'maximum' }, security: { model: 'claude-opus-8-8', enabled: false } } }, {
    claude: { version: '2.1.300', models: { 'claude-opus-9-9': { error: 'It may not exist.' } } }, codex: { login: 'Not logged in' },
  });
  github.change({ refuse: [{ on: 'repos/', status: 404 }] });
  const broken = aw('doctor');
  assert.equal(broken.status, 1);
  for (const expected of [/✗ Claude Code 2\.1\.300\n.*2\.1\.345/, /✗ GitHub\n.*gh auth login/, /"maximum" is not possible/, /switchModelsOnFlag = false/, /claude-opus-9-9 \(xhigh\) did not run: It may not exist/, /codex login/]) assert.match(broken.text, expected);
  // Neither a role that is off nor one with a wrong value is asked, and nothing on GitHub without a login.
  assert.match(broken.text, /with a real call \(claude-opus-5-6 max, claude-opus-9-9 xhigh, claude-opus-5-6 xhigh\)/);
  assert.doesNotMatch(broken.text, /Protection of/);
  github.change({ refuse: [], login: 'someone' });
  assert.match(aw('doctor').text, /✗ GitHub \(o\/r\)\n.*gh works with the account someone/);
  const elsewhere = project(t, null);
  elsewhere.work.git('remote', 'set-url', 'origin', elsewhere.origin.root);
  assert.match(elsewhere.aw('doctor').text, /✗ GitHub \(o\)\n.*not on GitHub[^]*✗ Project settings\n.*aw init/);
});

test('doctor asks Copilot only for the roles that run there, and the skills are no matter of plugins outside of Claude Code', (t) => {
  const neon = { provider: 'github', model: 'gemini-4-neon', effort: 'high' };
  const settings = { version: 1, agents: { orchestrator: neon, coder: neon, refactor: { ...neon, effort: 'low' } } };
  const fine = project(t, settings).aw('doctor').text;
  assert.match(fine, /✓ Copilot models, with a real call \(gemini-4-neon high\)/);
  assert.doesNotMatch(fine, /Skills/);
  const broken = project(t, settings, { copilot: { error: 'Model "gemini-4-neon" is not available.' } }).aw('doctor').text;
  assert.match(broken, /✗ Copilot models.*\n.*gemini-4-neon \(high\) did not run in GitHub Copilot: Model "gemini-4-neon" is not available/);
  assert.doesNotMatch(project(t).aw('doctor').text, /Copilot/);
});

test('doctor names what is missing on GitHub', (t) => {
  const it = project(t);
  const bare = it.aw('doctor');
  assert.equal(bare.status, 1);
  for (const expected of [/✗ Workflows\n  - There is no merge gate/, /✗ Protection of master\n  - The branch can be pushed to without[^]*aw ruleset/, /✗ CodeQL\n  - The code is not scanned/]) assert.match(bare.text, expected);

  setUp(it);
  // What the working copy says does not count before it is on the default branch.
  rmSync(join(it.work.root, '.github'), { recursive: true });
  it.github.change({ scanning: 'not-configured' });
  assert.match(it.aw('doctor').text, /✓ Workflows\n– Action versions: could not be read\. .*404.*\n✓ Protection of master\n✗ CodeQL/);
  // Projects may have a workflow of their own for it.
  it.origin.put('.github/workflows/codeql.yml', 'on: push\njobs:\n  scan:\n    steps:\n      - uses: github/codeql-action/analyze@x\n');
  it.origin.commit('scan');
  assert.match(it.aw('doctor').text, /✓ CodeQL/);

  // The site of the owner is no part of the project, so that it cannot be read is only said.
  assert.match(it.aw('doctor').text, /\n– Portfolio: the site could not be read.*o\/o\.github\.io.*404.*portfolio\.enabled/);
  withSite(it);
  const shown = it.aw('doctor');
  assert.equal(shown.status, 0, shown.text);
  assert.match(shown.text, /✓ CodeQL\n✓ Portfolio\n/);

  // A private repository without a paid plan has neither, and a key may not be allowed to ask. That is said, but it is no mistake of the project.
  it.github.change({ private: true, refuse: [{ on: 'rules/branches', status: 403 }] });
  const closed = it.aw('doctor');
  assert.equal(closed.status, 0, closed.text);
  assert.match(closed.text, /\n– Protection of master: GitHub offers no rules for this repository[^]*\n– CodeQL: runs in personal accounts only for public repositories/);
  assert.doesNotMatch(closed.text, /Portfolio/);
  it.github.change({ private: false, refuse: [{ on: 'default-setup', status: 403 }] });
  assert.match(it.aw('doctor').text, /\n– CodeQL: its state cannot be read with this login/);
  it.github.change({ refuse: [{ on: 'rules/branches', status: 500 }] });
  const unknown = it.aw('doctor');
  assert.equal(unknown.status, 1);
  assert.match(unknown.text, /✗ Protection of master\n  - .*500/);

  // Settings with a mistake are named, and the rest is judged by the usual ones.
  it.github.change({ refuse: [] });
  it.origin.put(CONFIG, '{"version":1,"checks":"check"}');
  it.origin.commit('mistake');
  assert.match(it.aw('doctor').text, /✗ Project settings[^\n]*\n  - checks[^]*✓ Workflows/);
});

test('doctor notices a version that does not have the actions', (t) => {
  const it = project(t);
  assert.doesNotMatch(it.aw('doctor').text, /Action versions/);
  setUp(it);
  const actions = withActions(it);
  const versions = () => /^. Action versions.*(?:\n  - .*)*/m.exec(it.aw('doctor').text)[0];
  assert.equal(versions(), '✓ Action versions');
  // The tag still stands on a commit from before two of them.
  actions.git('rm', '-q', 'actions/security/action.yml', 'actions/release/action.yml');
  actions.git('commit', '-q', '--amend', '-m', 'the gate alone');
  actions.git('tag', '-f', 'v1');
  assert.match(versions(), /^✗ Action versions\n  - Not in the version that is written there: agent-workflow\/actions\/security@v1, agent-workflow\/actions\/release@v1\. .*"master"/);
  // A version nobody has made, and one that is a branch.
  actions.git('tag', '-d', 'v1');
  assert.match(versions(), /agent-workflow\/actions\/acceptance@v1.* agent-workflow@v1\. /);
  for (const name of ['ci', 'post-merge', 'release', 'review-gate']) {
    const path = `.github/workflows/${name}.yml`;
    it.origin.put(path, readFileSync(join(it.origin.root, path), 'utf8').replace(/(ErgunKargun\/agent-workflow\S*)@v1/g, '$1@master'));
  }
  it.origin.commit('trial');
  actions.put('actions/security/action.yml', 'x\n');
  actions.put('actions/release/action.yml', 'x\n');
  actions.commit('all of them');
  assert.equal(versions(), '✓ Action versions');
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
    assert.match(text, /Usage:[^]*aw agents/);
  }
});
