import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge } from '../scripts/criteria.mjs';
import { readRequirements } from '../scripts/documents.mjs';
import { readJUnit } from '../scripts/junit.mjs';

const brief = (text) => readJUnit(text).map(({ name, suites, result }) => [name, suites, result]);

test('reads the reports of Node, Vitest and Playwright', () => {
  // Each one is cut down from a report the program really wrote. Node leaves ">" as it is and puts tests with parts into suites.
  assert.deepEqual(brief(`<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testcase name="AC-12-1 wrong &lt;address> &amp; refused" time="0.000691" classname="test"/>
	<testcase name="AC-12-2 fails" time="0.000820" classname="test" failure="1 !== 2">
		<failure type="testCodeFailure" message="1 !== 2">
[Error [ERR_TEST_FAILURE]: Expected values:
      at TestContext.&lt;anonymous> (file:///a.test.mjs:4:36)
		</failure>
	</testcase>
	<testcase name="todo" time="0.000158" classname="test">
		<skipped type="todo" message="true"/>
	</testcase>
	<testsuite name="email" time="0.000706" disabled="0" errors="0" tests="2" failures="1" skipped="0" hostname="vm">
		<testsuite name="deep" time="0.000274" disabled="0" errors="0" tests="1" failures="0" skipped="0" hostname="vm">
			<testcase name="nested" time="0.000120" classname="test"/>
		</testsuite>
	</testsuite>
	<!-- tests 9 -->
</testsuites>
`), [['AC-12-1 wrong <address> & refused', ['test'], 'passed'], ['AC-12-2 fails', ['test'], 'failed'], ['todo', ['test'], 'skipped'], ['nested', ['email', 'deep', 'test'], 'passed']]);
  assert.deepEqual(brief(`<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="3" failures="1" errors="0" time="0.009">
    <testsuite name="a.test.js" timestamp="2026-12-27T04:00:45.988Z" hostname="vm" tests="3" failures="1" errors="0" skipped="1" time="0.009">
        <testcase classname="a.test.js" name="AC-12-1 top &quot;level&quot;" time="0.0012">
        </testcase>
        <testcase classname="a.test.js" name="email &gt; AC-12-2 fails" time="0.005">
            <failure message="expected 1 to be 2 // Object.is equality" type="AssertionError">
AssertionError: expected 1 to be 2
            </failure>
        </testcase>
        <testcase classname="a.test.js" name="email &gt; AC-12-3 skipped" time="0">
            <skipped/>
        </testcase>
    </testsuite>
</testsuites>`), [['AC-12-1 top "level"', ['a.test.js', 'a.test.js'], 'passed'], ['email > AC-12-2 fails', ['a.test.js', 'a.test.js'], 'failed'], ['email > AC-12-3 skipped', ['a.test.js', 'a.test.js'], 'skipped']]);
  assert.deepEqual(brief(`<testsuites id="" name="" tests="2" failures="1" skipped="0" errors="0" time="1.4">
<testsuite name="a.spec.js" timestamp="2026-12-27T04:05:15.781Z" hostname="" tests="2" failures="1" skipped="0" time="0.02" errors="0">
<testcase name="email › AC-12-2 fails" classname="a.spec.js" time="0.015">
<system-out>
<![CDATA[
[[ATTACHMENT|test-results/a/error-context.md]]
]]>
</system-out>
<failure message="expect(received).toBe(expected)" type="expect.toBe">
<![CDATA[  a.spec.js:3:32 › email › AC-12-2 fails
    > 3 | <testcase name="AC-12-9 looks like one"/>
]]>
</failure>
</testcase>
<testcase name="AC-12-6 flaky" classname="a.spec.js" time="0.002">
<system-out>
<![CDATA[ <failure> ]]>
</system-out>
</testcase>
</testsuite>
</testsuites>`), [['email › AC-12-2 fails', ['a.spec.js', 'a.spec.js'], 'failed'], ['AC-12-6 flaky', ['a.spec.js', 'a.spec.js'], 'passed']]);
});

test('a report that is cut off or is something else is an error', () => {
  const whole = '<testsuites><testsuite name="a"><testcase name="b"><failure message="1 > 2">x</failure></testcase></testsuite></testsuites>';
  assert.equal(readJUnit(whole)[0].result, 'failed');
  for (let end = 0; end < whole.length; end += 1) assert.throws(() => readJUnit(whole.slice(0, end)), Error, whole.slice(0, end));
  for (const text of ['<coverage line-rate="1"/>', '<testsuites></testsuite>', '<testsuites><testcase name=b/></testsuites>', '<testsuites/><testsuites/>', '<testsuites/>x', '{}', '<html><testcase name="x"/></html>', '<testsuites><testcase/></testsuites>']) assert.throws(() => readJUnit(text), Error, text);
  assert.deepEqual(readJUnit('\uFEFF<testsuites/>'), []);
  assert.deepEqual(readJUnit('<testsuite name="x" tests="0">\r\n</testsuite>'), []);
});

test('an error counts as a failure, wherever it stands in the test', () => {
  assert.deepEqual(readJUnit(`<testsuite name='s'><testcase name='a &#x41;&#66;&apos;'><properties><property name="x"/></properties><error/><skipped/></testcase></testsuite>`), [{ name: 'a AB\'', suites: ['s'], result: 'failed' }]);
});

const criteria = (...marks) => marks.map((mark, i) => ({ id: `AC-12-${i + 1}`, requirements: ['REQ-12-1'], text: 'x', marks: [mark].flat() }));
const ran = (...tests) => tests.map(([name, result = 'passed', ...suites]) => ({ name, result, suites }));
const results = (list, tests, mark) => judge(list, tests, mark).map(({ result }) => result);

test('a criterion needs a test of its own number', () => {
  const one = criteria('test');
  for (const name of ['AC-12-1 rejects', 'email › AC-12-1 rejects', '(AC-12-1)', 'test_ac_12_1_rejects', 'TestAC_12_1', 'AC-12-1: x', 'AC-12-10 and AC-12-1']) assert.deepEqual(results(one, ran([name])), ['passed'], name);
  for (const name of ['AC-12-10 rejects', 'AC-1-12', 'AC-112-1', 'AC-12-11', 'MAC-12-1', 'mac_12_1', 'BR-12-1', 'AC 12 1', 'AC-12']) assert.deepEqual(results(one, ran([name])), ['missing'], name);
  assert.deepEqual(results(one, ran(['rejects', 'passed', 'email', 'AC-12-1 the address'])), ['passed']);
});

test('one failed test is enough to fail a criterion, and a skipped one proves nothing', () => {
  const one = criteria('test');
  assert.deepEqual(results(one, ran(['AC-12-1 a'], ['AC-12-1 b', 'failed'])), ['failed']);
  assert.deepEqual(results(one, ran(['AC-12-1 a', 'skipped'])), ['skipped']);
  assert.deepEqual(results(one, ran(['AC-12-1 a', 'skipped'], ['AC-12-1 b'])), ['passed']);
  assert.deepEqual(results(one, ran(['other', 'failed'])), ['missing']);
  assert.deepEqual(judge(one, ran(['AC-12-1 a'], ['x', 'passed', 'AC-12-1']))[0].tests, [{ name: 'AC-12-1 a', result: 'passed' }, { name: 'x', result: 'passed' }]);
});

test('what is looked at later is not missing now', () => {
  const list = criteria('test', 'post-merge', 'manual', ['test', 'manual'], ['manual', 'post-merge']);
  assert.deepEqual(results(list, ran(['AC-12-1'], ['AC-12-2'])), ['passed', 'later', 'manual', 'missing', 'later']);
  assert.deepEqual(results(list, ran(['AC-12-2']), 'post-merge'), ['later', 'passed', 'manual', 'later', 'missing']);
});

test('the criteria come out of the approved document', () => {
  const text = '## Requirements\n\n- REQ-12-1 a\n- REQ-12-2 b\n\n## Acceptance criteria\n\n- AC-12-1 (REQ-12-1, REQ-12-2) [test] A wrong address (empty) is refused.\n- **AC-12-2** (REQ-12-2) [post-merge][manual]: The mail arrives.\n\n```\n- AC-12-3 (REQ-12-1) [test] example\n```\n';
  const { problems, criteria: found } = readRequirements(text, 12, { small: true });
  assert.deepEqual(problems, []);
  assert.deepEqual(found, [
    { id: 'AC-12-1', requirements: ['REQ-12-1', 'REQ-12-2'], marks: ['test'], text: 'A wrong address (empty) is refused.' },
    { id: 'AC-12-2', requirements: ['REQ-12-2'], marks: ['post-merge', 'manual'], text: 'The mail arrives.' },
  ]);
});
