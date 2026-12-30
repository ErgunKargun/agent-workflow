import { openWorkflow } from '../skills/orchestrate/workflow.mjs';
import { installed } from './support.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { orchestrate } from '../skills/orchestrate/host.mjs';
import { route } from '../skills/orchestrate/route.mjs';

const session = { environment: 'cloud', orchestrator: { harness: 'one', model: 'a' }, workers: { harness: 'two', model: 'b' }, roles: { tester: { harness: 'three', model: 'c' } } };
const run = (role, project = {}) => route(role, session, { version: 1, ...project });

test('routes coordinator, workers and overrides independently', () => {
  assert.equal(run('orchestrator').model, 'a');
  assert.equal(run('tester').harness, 'three');
  const coder = run('coder');
  assert.equal(coder.model, 'b');
  assert.ok(coder.skills.some(s => s.name === 'impeccable'));
  assert.ok(coder.skills.some(s => s.name === 'superpowers'));
  assert.ok(!run('tester').skills.some(s => s.name === 'impeccable'));
  assert.ok(!run('coder', { skills: { impeccable: false } }).skills.some(s => s.name === 'impeccable'));
  assert.match(coder.instructions, /Where you may write/);
});

test('refuses ambiguous or disallowed routing', () => {
  assert.throws(() => run('../coder'), /Unknown/);
  assert.throws(() => run('coder', { agents: { coder: { enabled: false } } }), /Disabled/);
  for (const bad of [{ workers: {} }, { orchestrator: null }, { roles: { typo: session.workers } }]) {
    assert.throws(() => route('coder', { ...session, ...bad }, { version: 1 }));
  }
});


test('the chosen coordinator asks the second question and runs approved workers', async () => {
  const calls = [];
  const main = {
    identity: session.orchestrator,
    chooseWorkers() { calls.push('workers'); return session; },
    authorize: () => true,
    connect(identity) {
      return { identity, run({ assignment, skills }) {
        calls.push([identity, assignment]);
        return { identity, skills };
      } };
    },
    record: () => true,
    run: ({ delegate, task }) => delegate('coder', task),
  };
  const host = {
    chooseCoordinator() { calls.push('coordinator'); return session.orchestrator; },
    connect: () => main,
  };
  const go = () => orchestrate(host, { task: 'UI', project: { version: 1 }, environment: 'cloud' });
  assert.ok((await go()).skills.some(s => s.name === 'impeccable'));
  assert.deepEqual(calls, ['coordinator', 'workers', [session.workers, 'UI']]);
  main.authorize = () => false;
  await assert.rejects(go(), /gate refused/);
  main.authorize = () => true;
  main.connect = () => ({ identity: session.orchestrator });
  await assert.rejects(go(), /selected harness/);
});

test('the standalone export routes from another working directory', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'aw-skill-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'orchestrate');
  const pack = fileURLToPath(new URL('../scripts/package-skill.mjs', import.meta.url));
  execFileSync(process.execPath, [pack, output], { cwd: dir });
  assert.match(readFileSync(join(output, 'SKILL.md'), 'utf8'), /runtime directory next to this file/);
  const result = execFileSync(process.execPath, [join(output, 'runtime/skills/orchestrate/route.mjs'), 'tester'], { cwd: dir, input: JSON.stringify(session) });
  assert.equal(JSON.parse(result).model, 'c');
});

test('a portable session shares the workflow gate and rejects invented approvals', async t => {
  const { work, aw } = installed(t);
  const flow = openWorkflow(work.root, 'local', () => assert.fail('no user prompt without a card'));
  assert.equal((await flow.gate('coder')).decision, 'deny');
  await assert.rejects(flow.present([{ question: '#1', options: [{ label: 'Approve' }] }]));
  const result = aw('config set agents.coder.effort high', { ...flow.env, CLAUDE_CODE_SESSION_ID: '' });
  assert.equal(result.status, 0, result.text);
});
