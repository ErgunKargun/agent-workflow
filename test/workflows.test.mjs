import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const yaml = (folder) => readdirSync(new URL(`../${folder}/`, import.meta.url)).filter((name) => /\.ya?ml$/.test(name)).map((name) => `${folder}/${name}`);

test('every third-party action is pinned to a full commit', () => {
  const uses = [...yaml('.github/workflows'), ...yaml('templates')].flatMap((file) => [...read(file).matchAll(/uses:\s*([^\s@]+)@(\S+)/g)].map(([, action, ref]) => ({ file, action, ref })));
  assert.ok(uses.length > 0);
  // Projects follow the v1 tag of this repository on purpose.
  for (const { file, action, ref } of uses.filter((u) => u.action !== 'ErgunKargun/agent-workflow')) assert.match(ref, /^[0-9a-f]{40}$/, `${action} in ${file}`);
});

test('the rule on the default branch waits for the CI job and nobody can bypass it', () => {
  const { rules, bypass_actors, conditions, enforcement } = JSON.parse(read('templates/ruleset.json'));
  const parameters = (type) => rules.find((rule) => rule.type === type).parameters;
  assert.deepEqual(rules.map((rule) => rule.type).sort(), ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']);
  assert.deepEqual([bypass_actors, conditions.ref_name.include, enforcement], [[], ['~DEFAULT_BRANCH'], 'active']);
  assert.equal(parameters('pull_request').required_review_thread_resolution, true);
  assert.deepEqual(parameters('required_status_checks').required_status_checks, [{ context: 'check', integration_id: 15368 }]);
});

test('the required check passes only when every system passed', { skip: process.platform === 'win32' && 'the job runs on Linux' }, () => {
  // GitHub counts a skipped required check as passed, so the job must run even when the tests fail.
  const job = /^ {2}check:\n {4}if: always\(\)\n {4}needs: test\n(?: {4}\S.*\n)* {6}- run: (.+)\n {8}env:\n {10}RESULT: \$\{\{ needs\.test\.result \}\}\n$/m;
  const [, command] = job.exec(read('.github/workflows/ci.yml')) ?? assert.fail('the check job has another shape');
  const passes = (RESULT) => spawnSync('sh', ['-ec', command], { env: { ...process.env, RESULT } }).status === 0;
  assert.deepEqual(['success', 'failure', 'cancelled', 'skipped', 'unknown', ''].filter(passes), ['success']);
});
