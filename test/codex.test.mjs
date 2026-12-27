import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { codexProblems, runCodex } from '../scripts/codex.mjs';
import { find, run } from '../scripts/run.mjs';

const FAKE = fileURLToPath(new URL('fake-codex.mjs', import.meta.url));

/** Puts a program called "codex" first on the path, in the form npm installs it. */
function fake(t, plan) {
  const folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'aw codex ')));
  const before = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  if (process.platform === 'win32') writeFileSync(join(folder, 'codex.cmd'), `@"${process.execPath}" "${FAKE}" %*\r\n`);
  else {
    writeFileSync(join(folder, 'codex'), `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    chmodSync(join(folder, 'codex'), 0o755);
  }
  process.env.PATH = `${folder}${delimiter}${process.env.PATH}`;
  process.env.FAKE_CODEX = JSON.stringify(plan(folder));
  return folder;
}
const ask = (change = {}) => runCodex({ prompt: 'Görev: "ölç" & bitir', model: 'gpt-6.3-astra', effort: 'max', writes: false, cwd: process.cwd(), timeoutMs: 20_000, ...change });

test('returns the last answer and the used tokens', async (t) => {
  fake(t, () => ({}));
  assert.deepEqual(await ask(), { text: 'the report', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3, reasoning_output_tokens: 1 }, problem: null });
});

test('passes the model, the effort and the narrowest sandbox, and never an API key', async (t) => {
  const folder = fake(t, (f) => ({ record: join(f, 'record.json') }));
  process.env.OPENAI_API_KEY = 'x';
  process.env.CODEX_API_KEY = 'x';
  const cwd = join(folder, 'my project');
  mkdirSync(cwd);
  await ask({ cwd });
  const seen = JSON.parse(readFileSync(join(folder, 'record.json'), 'utf8'));
  assert.equal(seen.input, 'Görev: "ölç" & bitir');
  assert.equal(realpathSync.native(seen.cwd), cwd);
  assert.deepEqual(seen.keys, []);
  const value = (name) => seen.args[seen.args.indexOf(name) + 1];
  assert.deepEqual([value('--model'), value('--effort'), value('--sandbox'), value('--web-search')], ['gpt-6.3-astra', 'max', 'read-only', 'disabled']);
  for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-subagents', '--json']) assert.ok(seen.args.includes(flag), flag);
  await ask({ writes: true });
  assert.ok(JSON.parse(readFileSync(join(folder, 'record.json'), 'utf8')).args.includes('workspace-write'));
});

test('does not start without the subscription, the model or the effort', async (t) => {
  for (const [plan, change, expected] of [
    [{ login: 'Not logged in' }, {}, /codex login/],
    [{ login: 'Logged in using an API key - sk-1' }, {}, /ücretli/],
    [{ models: 'no json' }, {}, /model listesi okunamadı/],
    [{}, { model: 'gpt-9' }, /gpt-9 modeli yok\. Olanlar: gpt-6\.3-astra$/],
    [{}, { effort: 'xhigh' }, /xhigh eforu yok\. Olanlar: low, high, max/],
  ]) {
    const folder = fake(t, (f) => ({ ...plan, record: join(f, 'record.json') }));
    assert.match((await ask(change)).problem, expected);
    assert.equal(existsSync(join(folder, 'record.json')), false);
  }
});

test('names a missing program', async (t) => {
  const folder = fake(t, () => ({}));
  process.env.PATH = join(folder, 'empty');
  assert.match((await codexProblems([]))[0], /kurulu değil/);
  assert.equal(find('codex'), null);
});

test('a result of another model is never accepted', async (t) => {
  fake(t, () => ({ events: [
    { type: 'item.completed', item: { type: 'error', message: 'model rerouted: gpt-6.3-astra -> gpt-6-luna (HighRiskCyberActivity)' } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'looks fine' } },
    { type: 'turn.completed', usage: {} },
  ] }));
  assert.match((await ask()).problem, /gpt-6\.3-astra yerine gpt-6-luna/);
});

test('a turn that failed or never ended is a problem', async (t) => {
  for (const [plan, expected] of [
    [{ events: [{ type: 'turn.failed', error: { message: 'usage limit reached' } }], exit: 1 }, /usage limit reached/],
    [{ events: [], exit: 1, stderr: 'warning\nno network' }, /kod 1\): no network/],
    [{ events: [{ type: 'item.completed', item: { type: 'agent_message', text: 'half' } }] }, /bitirmeden kapandı/],
    [{ events: [{ type: 'turn.completed', usage: {} }] }, /boş cevap/],
  ]) {
    fake(t, () => plan);
    assert.match((await ask()).problem, expected);
  }
});

test('when the time is over the program ends with everything it started', async (t) => {
  const folder = fake(t, (f) => ({ hang: join(f, 'pid') }));
  assert.match((await ask({ timeoutMs: 1_500 })).problem, /süresi doldu/);
  const pid = Number(readFileSync(join(folder, 'pid'), 'utf8'));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 50 && alive(); i++) await sleep(100);
  assert.equal(alive(), false);
});

test('a program that does not read its input is no error by itself', async () => {
  const { code, stdout } = await run(process.execPath, ['-e', 'console.log(1)'], { input: 'x'.repeat(1_000_000) });
  assert.deepEqual([code, stdout.trim()], [0, '1']);
});
