import assert from 'node:assert/strict';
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

test('the rule on the default branch waits for the CI job that fails when any system fails', () => {
  const { rules, bypass_actors, conditions, enforcement } = JSON.parse(read('templates/ruleset.json'));
  const parameters = (type) => rules.find((rule) => rule.type === type).parameters;
  assert.deepEqual(rules.map((rule) => rule.type).sort(), ['deletion', 'non_fast_forward', 'pull_request', 'required_status_checks']);
  assert.deepEqual([bypass_actors, conditions.ref_name.include, enforcement], [[], ['~DEFAULT_BRANCH'], 'active']);
  assert.equal(parameters('pull_request').required_review_thread_resolution, true);
  // GitHub counts a skipped required check as passed, so the job must run even when the tests fail.
  assert.deepEqual(parameters('required_status_checks').required_status_checks, [{ context: 'check', integration_id: 15368 }]);
  assert.match(read('.github/workflows/ci.yml'), /^ {2}check:\n {4}if: always\(\)\n {4}needs: test\n/m);
});
