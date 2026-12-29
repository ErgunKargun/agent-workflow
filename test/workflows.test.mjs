import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GATE_JOB, PULL_HEADINGS } from '../scripts/pulls.mjs';
import { defaults } from '../scripts/config.mjs';
import { GATE } from '../scripts/work.mjs';
import { ruleProblems, rulesetFor, survey, template, workflowProblems } from '../scripts/workflows.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const yaml = (folder) => readdirSync(new URL(`../${folder}/`, import.meta.url), { recursive: true }).filter((name) => /\.ya?ml$/.test(name)).map((name) => `${folder}/${name}`);

test('every third-party action is pinned to a full commit', () => {
  const uses = ['action.yml', ...['.github', 'templates', 'actions'].flatMap(yaml)].flatMap((file) => [...read(file).matchAll(/uses:\s*([^\s@]+)@(\S+)/g)].map(([, action, ref]) => ({ file, action, ref })));
  assert.ok(uses.length > 0);
  // Projects follow the v1 tag of this repository on purpose. Its own gate does not, so that no change to it judges itself.
  for (const { file, action, ref } of uses) assert.match(ref, file.startsWith('templates/') && action.startsWith('ErgunKargun/agent-workflow') ? /^v1$/ : /^[0-9a-f]{40}$/, `${action} in ${file}`);
});

test('the gate of this repository is a fixed commit and waits for its CI', () => {
  const [gate, ci] = [read('.github/workflows/review-gate.yml'), read('.github/workflows/ci.yml')];
  assert.match(gate, /uses: ErgunKargun\/agent-workflow@[0-9a-f]{40}\n/);
  // With one of these names wrong it would wait for ever, or merge and leave the default branch untested.
  const [, awaited] = /^ {4}workflows: \[(.+)\]$/m.exec(gate);
  assert.ok(awaited.split(', ').includes(/^name: (.+)$/m.exec(ci)[1]));
  const [, job] = /^ {10}required-check: (.+)$/m.exec(gate);
  assert.match(ci, new RegExp(`^  ${job}:$`, 'm'));
  // The standard of the fixed commit is still five rounds, and the work items count with this one.
  assert.equal(Number(/^ {10}max-rounds: (\d+)$/m.exec(gate)?.[1]), GATE.maxRounds);
  assert.match(gate, /^ {10}after-merge: ci\.yml$/m);
  assert.match(ci, /^ {2}workflow_dispatch:$/m);
  // A pull request must not bring its own gate, so none of these events runs the file from its branch.
  assert.doesNotMatch(gate, /^ {2}(pull_request\w*|push):/m);
});

test('the CI of this repository leaves no test file out', () => {
  const ci = read('.github/workflows/ci.yml');
  const [, parts] = /^ {8}part: \[(.+)\]$/m.exec(ci);
  const [, total] = /--test-shard=\$\{\{ matrix\.part \}\}\/(\d+) .*"test\/\*\.test\.mjs"$/m.exec(ci);
  assert.deepEqual(parts.split(', ').map(Number), Array.from({ length: Number(total) }, (_, i) => i + 1));
  // The other systems stay ready and run only when a person asks for them.
  assert.match(ci, /^ {6}other-systems:\n {8}description: .+\n {8}type: boolean\n {8}default: false$/m);
  assert.match(ci, /^ {8}os: \$\{\{ fromJSON\(inputs\.other-systems && '\["ubuntu-latest", "windows-latest", "macos-latest"\]' \|\| '\["ubuntu-latest"\]'\) \}\}$/m);
});

test('the gate hears that a label was taken off', () => {
  // Without "hold" it has to go on at once. GitHub starts the hourly run hours late, or never.
  // GitHub blocks pull_request_target in public repositories, so a workflow without any rights passes it on.
  const label = template('label.yml');
  assert.match(label, /^ {2}pull_request:\n {4}types: \[unlabeled\]\n\npermissions: \{\}$/m);
  assert.doesNotMatch(label, /uses:|\$\{\{/);
  for (const folder of ['.github/workflows', 'templates']) {
    assert.equal(read(`${folder}/label.yml`), label, folder);
    const [, awaited] = /^ {2}workflow_run:\n {4}workflows: \[(.+)\]\n {4}types: \[completed\]$/m.exec(read(`${folder}/review-gate.yml`));
    assert.ok(awaited.split(', ').includes(/^name: (.+)$/m.exec(label)[1]), folder);
    assert.doesNotMatch(read(`${folder}/review-gate.yml`), /pull_request/, folder);
    assert.match(read(`${folder}/review-gate.yml`), new RegExp(`^jobs:\\n {2}${GATE_JOB}:$`, 'm'), folder);
  }
  // Older gates show their job among the checks of a pull request. Under this name it is left out.
  assert.equal(/^ {2}job:\n {4}description: .+\n {4}default: (.+)$/m.exec(read('action.yml'))[1], GATE_JOB);
});

test('the template of a pull request has the headings aw asks for', () => {
  const headings = [...template('pull_request_template.md').matchAll(/^## (.+)$/gm)].map(([, heading]) => heading);
  assert.deepEqual(headings, PULL_HEADINGS);
});

test('the rule on the default branch waits for every check and nobody can bypass it', () => {
  const { rules, bypass_actors, conditions, enforcement } = rulesetFor(defaults.checks);
  const parameters = (type) => rules.find((rule) => rule.type === type).parameters;
  assert.deepEqual(rules.map((rule) => rule.type).sort(), ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']);
  assert.deepEqual([bypass_actors, conditions.ref_name.include, enforcement], [[], ['~DEFAULT_BRANCH'], 'active']);
  assert.equal(parameters('pull_request').required_review_thread_resolution, true);
  assert.deepEqual(parameters('required_status_checks').required_status_checks, ['check', 'security', 'acceptance'].map((context) => ({ context, integration_id: 15368 })));
  // The file itself is for projects that only have the gate.
  assert.deepEqual(rulesetFor(['check']), JSON.parse(read('templates/ruleset.json')));
});

test('names what the active rules leave open', () => {
  const { rules } = rulesetFor(defaults.checks);
  assert.deepEqual(ruleProblems(rules, defaults.checks), []);
  const without = (type) => rules.filter((rule) => rule.type !== type);
  const changed = (type, parameters) => [...without(type), { type, parameters }];
  for (const [active, expected] of [
    [without('deletion'), ['The branch can be deleted.']], [without('non_fast_forward'), ['Force pushes are possible.']],
    [without('pull_request'), ['The branch can be pushed to without a pull request.', 'A merge is possible while a comment is open.']],
    [changed('pull_request', { required_review_thread_resolution: false }), ['A merge is possible while a comment is open.']],
  ]) assert.deepEqual(ruleProblems(active, defaults.checks), expected);
  const free = (list) => ruleProblems(changed('required_status_checks', { required_status_checks: list }), defaults.checks).join();
  assert.match(free([{ context: 'check', integration_id: 15368 }]), /not required[^:]*: security, acceptance$/);
  assert.match(free([{ context: 'check' }, ...['security', 'acceptance'].map((context) => ({ context, integration_id: 15368 }))]), /: check$/);
  assert.match(ruleProblems(without('required_status_checks'), defaults.checks).join(), /: check, security, acceptance$/);
  // Several rulesets can cover one branch. Together they count.
  assert.deepEqual(ruleProblems([...rules, { type: 'pull_request', parameters: { required_review_thread_resolution: false } }], defaults.checks), []);
});

const TEMPLATES = ['ci.yml', 'label.yml', 'post-merge.yml', 'release.yml', 'review-gate.yml'];
/** The workflows of a project that has written its own commands into the templates. `change` replaces text in one file or takes it away. */
function workflows(change = {}) {
  const files = Object.fromEntries(TEMPLATES.map((name) => [name, template(name).replaceAll('The commands of the project are missing in this step.', 'x')]));
  for (const [name, edit] of Object.entries(change)) {
    if (edit === null) delete files[name];
    else if (typeof edit === 'string') files[name] = edit;
    else for (const [from, to] of edit) { assert.ok(files[name].includes(from), `${name}: ${from}`); files[name] = files[name].replaceAll(from, to); }
  }
  return files;
}

test('the workflows of the templates fit each other and the settings', () => {
  assert.deepEqual(workflowProblems(workflows(), defaults), []);
  // They fail until the project has written its own commands into them.
  const raw = Object.fromEntries(TEMPLATES.map((name) => [name, template(name)]));
  assert.deepEqual(workflowProblems(raw, defaults), ['The project has not written its own commands: ci.yml, post-merge.yml']);
  assert.match(workflowProblems(raw, { ...defaults, release: { enabled: true, production: true } }).join(), /: ci\.yml, post-merge\.yml, release\.yml$/);
});

test('names what keeps the workflows of a project from working together', () => {
  const steps = '    runs-on: ubuntu-latest\n    steps:\n      - run: x\n';
  const job = '  check:\n    runs-on: ubuntu-latest\n';
  for (const [change, expected, settings = defaults] of [
    [{ 'review-gate.yml': null }, /^There is no merge gate[^,]*, so no pull request is merged by itself\.$/],
    [{ 'review-gate.yml': [['after-merge: post-merge.yml', 'after-merge: ci.yml']] }, /^review-gate\.yml does not start post-merge\.yml after a merge\. The line it needs: after-merge: ci\.yml, post-merge\.yml$/],
    [{ 'review-gate.yml': [['          after-merge: post-merge.yml\n', '']] }, /The line it needs: after-merge: post-merge\.yml$/],
    [{ 'ci.yml': [['name: CI', 'name: Build']] }, /^review-gate\.yml does not hear when these workflows end[^:]*: Build\./],
    [{ 'ci.yml': [['name: CI\n', '']] }, /: \.github\/workflows\/ci\.yml\./],
    // It has to hear of every workflow that holds one of the checks.
    [{ 'ci.yml': [['  check:\n', '  build:\n'], ['[check, security]', '[build, security]']], 'build.yml': `name: Build\non: pull_request\njobs:\n  check:\n${steps}` }, /^review-gate\.yml does not hear when these workflows end[^:]*: Build\./],
    // Then "hold" would keep a finished pull request for hours after it is gone.
    [{ 'label.yml': null }, /^review-gate\.yml does not hear when a label is taken off[^|]*$/],
    [{ 'label.yml': [['types: [unlabeled]', 'types: [labeled]']] }, /^review-gate\.yml does not hear when a label is taken off[^|]*$/],
    // The label of an issue is not the one of a pull request.
    [{ 'label.yml': null, 'ci.yml': [['  pull_request:\n', '  issues:\n    types: [unlabeled]\n  pull_request:\n']] }, /^review-gate\.yml does not hear when a label is taken off[^|]*$/],
    [{ 'review-gate.yml': [['[CI, Label]', '[CI]']] }, /^review-gate\.yml does not hear when a label is taken off[^|]*$/],
    // The same job in the workflow after the merge is no check of a pull request.
    [{ 'ci.yml': [['  security:\n', '  scan:\n'], ['[check, security]', '[check, scan]']] }, /^These jobs do not run for pull requests: security\./],
    [{ 'ci.yml': [['  pull_request:\n', '  push:\n']] }, /^These jobs do not run for pull requests: check, security, acceptance\.[^|]*\| No job for pull requests uploads its test report/],
    // The checks of these carry longer names, such as "check (22)".
    [{ 'ci.yml': [[job, `  check:\n    strategy:\n      matrix: { node: [22, 24] }\n    runs-on: ubuntu-latest\n`]] }, /^These jobs do not run for pull requests: check\./],
    [{ 'ci.yml': [[job, '  check:\n    uses: ./.github/workflows/build.yml\n']] }, /^These jobs do not run for pull requests: check\./],
    [{ 'ci.yml': [[job, '  check:\n    name: Build and test\n    runs-on: ubuntu-latest\n']] }, /^These jobs do not run for pull requests: check\./],
    [{ 'ci.yml': [['name: junit', 'name: tests']] }, /^No job for pull requests uploads its test report under the name "junit"[^|]*$/],
    [{ 'post-merge.yml': null }, /^post-merge\.yml is missing/],
    [{ 'post-merge.yml': `on: push\njobs:\n  test:\n${steps}` }, /^post-merge\.yml is missing or does not use the action that records/],
    [{ 'release.yml': null }, /^release\.yml is missing/],
  ]) assert.match(workflowProblems(workflows(change), settings).join(' | '), expected);
  // A project that brings out its versions in its CI keeps that beside the wider tests.
  assert.deepEqual(workflowProblems(workflows({ 'review-gate.yml': [['after-merge: post-merge.yml', 'after-merge: "ci.yml, post-merge.yml" # both']] }), defaults), []);
  // What the settings leave out is not missed.
  assert.deepEqual(workflowProblems(workflows({ 'release.yml': null }), { ...defaults, release: { enabled: false } }), []);
  assert.deepEqual(workflowProblems(workflows({ 'ci.yml': `name: CI\non: pull_request\njobs:\n  check:\n${steps}` }), { ...defaults, checks: ['check'] }), []);
});

test('reads a workflow however it is written', () => {
  const jobs = (text) => survey({ 'x.yml': text }).forPulls.map(({ name, jobs: found }) => [name, ...found]);
  assert.deepEqual(jobs('# mine: x\n"name": \'My CI\' # the name\n"on":\n    pull_request:\n        branches: [main]\njobs:\n    # first: x\n    build:\n        name: "check" # shown\n        steps:\n            - name: Test\n              run: |\n                name: no\n\n    "other_job":\n        needs: build\n'), [['My CI', 'check', 'other_job']]);
  assert.deepEqual(jobs('on: [push, pull_request]\njobs:\n  a:\n    steps: []\npermissions: {}\n'), [['.github/workflows/x.yml', 'a']]);
  for (const other of ['on: push\njobs:\n  a:\n    steps: []\n', 'on: pull_request_target\njobs:\n  a:\n    steps: []\n', '', 'no yaml']) assert.deepEqual(jobs(other), []);
  // The gate hears of a workflow by its name, in whatever form the list has.
  for (const list of ['[Label, "Build, test"]', "['Build, test',Label ]", '\n      - Label\n      - Build, test', "\n    - 'Build, test'\n    - \"Label\""]) {
    const files = workflows({ 'ci.yml': [['name: CI', 'name: "Build, test"']], 'review-gate.yml': [['workflows: [CI, Label]', `workflows: ${list}`]] });
    assert.deepEqual(workflowProblems(files, defaults), [], list);
  }
});

test('the required check passes only when every system and the pages passed', { skip: process.platform === 'win32' && 'the job runs on Linux' }, () => {
  // GitHub counts a skipped required check as passed, so the job must run even when the tests fail.
  const job = /^ {2}check:\n {4}if: always\(\)\n {4}needs: \[test, docs\]\n(?: {4}\S.*\n)* {6}- run: (.+)\n {8}env:\n {10}RESULTS: \$\{\{ needs\.test\.result \}\} \$\{\{ needs\.docs\.result \}\}\n$/m;
  const [, command] = job.exec(read('.github/workflows/ci.yml')) ?? assert.fail('the check job has another shape');
  const passes = (RESULTS) => spawnSync('sh', ['-ec', command], { env: { ...process.env, RESULTS } }).status === 0;
  const results = ['success', 'failure', 'cancelled', 'skipped', 'unknown', ''];
  assert.deepEqual(results.flatMap((test) => results.map((docs) => `${test} ${docs}`)).filter(passes), ['success success']);
});
