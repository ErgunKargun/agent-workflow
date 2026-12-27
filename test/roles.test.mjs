import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { contextOf, hooked, item, MAIN } from './support.mjs';

test('a role on another model is stopped, and the main session hears of it once', (t) => {
  const { hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('analyst'));
  assert.equal(hook('PreToolUse', { ...role('analyst'), tool_name: 'Read', tool_input: { file_path: '/x' } }), null);
  const answer = hook('PreToolUse', { ...role('analyst', { model: 'claude-opus-4-8' }), tool_name: 'Read', tool_input: { file_path: '/x' } });
  assert.equal(answer.continue, false);
  assert.match(answer.stopReason, /claude-opus-5-6.*claude-opus-4-8/);
  assert.equal(answer.hookSpecificOutput.permissionDecision, 'deny');
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('PostToolUse', { ...MAIN, tool_name: 'Agent', tool_response: { status: 'completed', agentId: 'id-analyst' } })), /analyst rolünün sonucu.*claude-opus-4-8/);
  assert.equal(hook('UserPromptSubmit', { prompt: 'x' }), null);
});

test('a role that never used a tool is checked at its end', (t) => {
  const { hook, role } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('analyst'));
  assert.equal(hook('SubagentStop', role('analyst', { effort: { level: 'low' } })), null);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: 'x' })), /max eforuyla.*low/);
});

test('a role that ends with an API error no longer counts as working', (t) => {
  const { hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('coder'));
  assert.equal(hook('StopFailure', { ...role('coder'), error: 'model_not_found', last_assistant_message: 'It may not exist.' }), null);
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('UserPromptSubmit', { prompt: '<task-notification>' })), /coder.*model_not_found.*It may not exist/);
  // The same event of the main session concerns no role.
  assert.equal(hook('StopFailure', { ...MAIN, error: 'rate_limit' }), null);
});

test('a role starts only on the approved text and the branch of the work item', (t) => {
  const { work, hook, start, prepare, github, session } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const texts = prepare({ branch: null });
  assert.equal(start('designer'), undefined);
  assert.match(start('coder').permissionDecisionReason, /aw start 12/);
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch: 'feature/x' } })] });
  assert.match(start('coder').permissionDecisionReason, /feature\/x dalında/);
  work.git('switch', '-q', '-c', 'feature/x');
  assert.equal(start('coder'), undefined);
  work.put('.agentic/work/12/design.md', `${texts.design}\nbir satır daha`);
  assert.match(start('coder').permissionDecisionReason, /design\.md onaylanan metin değil/);
  assert.equal(start('designer'), undefined);
  work.put('.agentic/work/12/design.md', texts.design.replaceAll('\n', '\r\n'));
  assert.equal(start('coder'), undefined);
  github.change({ refuse: [{ on: 'GET', status: 403 }] });
  assert.match(start('coder').permissionDecisionReason, /okunamıyor.*HTTP 403/);
  // Whoever reads for the main session needs no work item.
  assert.equal(start('Explore'), undefined);
  session({ work: undefined });
  assert.match(start('analyst').permissionDecisionReason, /aw new/);
});

test('the runs of the roles show in the work item', (t) => {
  const { work, hook, role, prepare, recorded, runs, github } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  hook('SubagentStart', role('coder'));
  assert.deepEqual(recorded().state.runs.map(({ role: name, minutes }) => [name, minutes]), [['coder', null]]);
  const usage = (input, output) => ({ input_tokens: input, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: output });
  const lines = [{ type: 'user' }, { type: 'assistant', message: { id: 'm1', usage: usage(1, 2) } }, { type: 'assistant', message: { id: 'm1', usage: usage(1, 5) } }, { type: 'assistant', message: { id: 'm2', usage: usage(3, 7) } }];
  work.put('../transcript.jsonl', `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
  hook('SubagentStop', role('coder', { agent_transcript_path: join(work.root, '../transcript.jsonl') }));
  const [run] = recorded().state.runs;
  assert.deepEqual([run.model, run.effort, run.minutes, run.failed, run.tokens, run.env], ['claude-opus-5-6', 'high', 1, false, { in: 24, cached: 200, out: 12 }, 'local']);
  // GitHub being away stops neither the role nor its record on this computer.
  github.change({ refuse: [{ on: 'PATCH', status: 502 }] });
  hook('SubagentStart', role('security'));
  assert.equal(runs().length, 2);
  assert.equal(recorded().state.runs.length, 1);
  github.change({ refuse: [] });
  hook('SubagentStop', role('security'));
  assert.equal(recorded().state.runs.find((r) => r.role === 'security').tokens, null);
});

test('a role that goes on after its end is checked like one that starts', (t) => {
  const { hook, role, uses, prepare, runs, github, session } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  prepare();
  const reads = () => hook('PreToolUse', { ...role('coder'), tool_name: 'Read', tool_input: { file_path: '/x' } });
  hook('SubagentStart', role('coder'));
  hook('SubagentStop', role('coder'));
  const { startedAt, endedAt } = runs()[0];
  hook('SubagentStart', role('coder'));
  assert.equal(runs()[0].endedAt, endedAt);
  assert.equal(reads(), null);
  assert.deepEqual([runs()[0].endedAt, runs()[0].earlier], [null, endedAt - startedAt]);
  hook('SubagentStop', role('coder'));
  // Its session has turned to another item since.
  session({ work: 13 });
  assert.match(reads().stopReason, /başka bir iş üzerinde/);
  session({ work: 12 });

  prepare({ approved: ['requirements'], branch: null });
  assert.match(reads().stopReason, /tasarım onayı yok/);
  assert.ok(runs()[0].endedAt);
  // One that went wrong starts afresh, so that its failure counts.
  hook('SubagentStart', role('security'));
  hook('StopFailure', { ...role('security'), error: 'overloaded' });
  assert.match(uses('security', 'Read', { file_path: '/x' }).permissionDecisionReason, /yeniden başlatılmalı/);
  assert.ok(github.read().issues.length);
});

test('in a small job the coder writes the acceptance tests as well', (t) => {
  for (const [size, expected] of [['small', undefined], ['normal', 'deny']]) {
    const { work, hook, role, start, uses, prepare, runs } = hooked(t);
    hook('SessionStart', { source: 'startup' });
    prepare({ size });
    assert.equal(start('coder'), undefined);
    hook('SubagentStart', role('coder'));
    assert.equal(uses('coder', 'Write', { file_path: join(work.root, 'test', 'acceptance', 'a.test.js') })?.permissionDecision, expected, size);
    work.put('test/acceptance/a.test.js', 'x');
    assert.equal(hook('SubagentStop', role('coder'))?.decision, size === 'small' ? undefined : 'block');
    assert.equal(runs()[0].small, size === 'small');
    assert.equal(uses('coder', 'Write', { file_path: join(work.root, 'AGENTS.md') }).permissionDecision, 'deny');
  }
});

test('files a role changed without permission send it back twice, then its result is marked', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'changed through the shell\n');
  for (let round = 1; round <= 2; round++) {
    const answer = hook('SubagentStop', role('security'));
    assert.equal(answer.decision, 'block');
    assert.match(answer.reason, /src\/a\.js \(değişti\)/);
    // It may be the user who is editing, so the role must not undo what is not its own.
    assert.match(answer.reason, /Sen yapmadıysan dokunma/);
  }
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.ok(runs()[0].endedAt);
  assert.match(contextOf(hook('PreToolUse', { ...MAIN, tool_name: 'Read', tool_input: { file_path: '/x' } })), /security.*src\/a\.js/);
  assert.equal(hook('PreToolUse', { ...MAIN, tool_name: 'Read', tool_input: { file_path: '/x' } }), null);
});

test('the report waits until the files are in order again', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'two\n');
  const report = () => hook('PreToolUse', { ...role('security'), tool_name: 'SubagentHandback', tool_input: { message: 'done' } });
  assert.equal(report().hookSpecificOutput.permissionDecision, 'deny');
  work.put('src/a.js', 'one\n');
  assert.equal(report(), null);
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.equal(runs()[0].problem, null);
});

test('changes that were there before, or belong to a role working meanwhile, are not held against a role', (t) => {
  const { work, hook, role, runs } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  work.put('src/user.js', 'work of the user');
  hook('SubagentStart', role('coder'));
  hook('SubagentStart', role('security'));
  work.put('src/a.js', 'work of the coder');
  assert.equal(hook('SubagentStop', role('security')), null);
  assert.equal(hook('SubagentStop', role('coder')), null);
  assert.deepEqual(runs().map((r) => r.problem), [null, null]);
});
