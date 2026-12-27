import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { codexProblems, runCodex } from '../scripts/codex.mjs';
import { find, run } from '../scripts/run.mjs';
import { alive, folder, standIns, waitFor } from './support.mjs';

/** Lets this process find a stand-in for Codex. */
function fake(t, plan) {
  const home = folder(t);
  const before = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  Object.assign(process.env, standIns(t, { codex: plan(home) }));
  return home;
}
const ask = (change = {}) => runCodex({ prompt: 'Görev: "ölç" & bitir', model: 'gpt-6.3-astra', effort: 'max', writes: false, cwd: process.cwd(), deadline: Date.now() + 20_000, ...change });

test('returns the last answer and the used tokens', async (t) => {
  fake(t, () => ({}));
  assert.deepEqual(await ask(), { text: 'the report', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3, reasoning_output_tokens: 1 }, problem: null });
});

test('passes the model, the effort and the narrowest sandbox, and never an API key', async (t) => {
  const home = fake(t, (f) => ({ record: join(f, 'record.json') }));
  process.env.OPENAI_API_KEY = 'x';
  process.env.CODEX_API_KEY = 'x';
  const cwd = join(home, 'my project');
  mkdirSync(cwd);
  await ask({ cwd });
  const seen = JSON.parse(readFileSync(join(home, 'record.json'), 'utf8'));
  assert.equal(seen.input, 'Görev: "ölç" & bitir');
  assert.equal(realpathSync.native(seen.cwd), cwd);
  assert.deepEqual(seen.keys, []);
  const value = (name) => seen.args[seen.args.indexOf(name) + 1];
  assert.deepEqual([value('--model'), value('--effort'), value('--sandbox'), value('--web-search')], ['gpt-6.3-astra', 'max', 'read-only', 'disabled']);
  for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--no-subagents', '--json']) assert.ok(seen.args.includes(flag), flag);
  await ask({ writes: true });
  assert.ok(JSON.parse(readFileSync(join(home, 'record.json'), 'utf8')).args.includes('workspace-write'));
});

test('does not start without the subscription, the model or the effort', async (t) => {
  for (const [plan, change, expected] of [
    [{ login: 'Not logged in' }, {}, /giriş yapılmamış/],
    [{ login: 'Logged in using an API key - sk-1' }, {}, /ücretli/],
    [{ models: 'no json' }, {}, /model listesi okunamadı/],
    [{}, { model: 'gpt-9' }, /gpt-9 modeli yok\. Olanlar: gpt-6\.3-astra$/],
    [{}, { effort: 'xhigh' }, /xhigh eforu yok\. Olanlar: low, high, max/],
  ]) {
    const home = fake(t, (f) => ({ ...plan, record: join(f, 'record.json') }));
    assert.match((await ask(change)).problem, expected);
    assert.equal(existsSync(join(home, 'record.json')), false);
  }
});

test('names a missing program', async (t) => {
  const home = fake(t, () => ({}));
  process.env.PATH = join(home, 'empty');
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
  const home = fake(t, (f) => ({ hang: join(f, 'pid') }));
  assert.match((await ask({ deadline: Date.now() + 1_500 })).problem, /süresi doldu/);
  await waitFor(() => !alive(readFileSync(join(home, 'pid'), 'utf8')));
});

test('looking at Codex first is part of the time of the role', async (t) => {
  /** How long a role with this time took, and whether its prompt was sent. */
  const took = async (slow, time) => {
    const home = fake(t, (f) => ({ slow, hang: join(f, 'pid'), record: join(f, 'record.json') }));
    const began = Date.now();
    assert.match((await ask({ deadline: began + time })).problem, /süresi doldu/);
    return [Date.now() - began, existsSync(join(home, 'record.json'))];
  };
  const [first, second] = [await took(20_000, 1_000), await took(2_000, 6_000)];
  assert.equal(first[1], false);
  assert.ok(first[0] < 15_000, `${first[0]} ms`);
  assert.equal(second[1], true);
  assert.ok(second[0] < 8_000, `${second[0]} ms`);
  // Without an end nothing starts at all.
  const home = fake(t, (f) => ({ record: join(f, 'record.json') }));
  assert.match((await ask({ deadline: undefined })).problem, /süresi doldu/);
  assert.equal(existsSync(join(home, 'record.json')), false);
});

test('a program that is stopped ends everything it runs at that moment', { skip: process.platform === 'win32' && 'Windows ends a program without telling it' }, async (t) => {
  const place = folder(t);
  const long = 'require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)';
  const all = `import { run } from ${JSON.stringify(new URL('../scripts/run.mjs', import.meta.url).href)};
    await Promise.all(['a', 'b', 'c'].map((name) => run(process.execPath, ['-e', ${JSON.stringify(long)}, name])));`;
  const program = spawn(process.execPath, ['--input-type=module', '-e', all], { cwd: place });
  const closed = new Promise((resolve) => program.on('close', resolve));
  const pids = () => ['a', 'b', 'c'].map((name) => existsSync(join(place, name)) && readFileSync(join(place, name), 'utf8'));
  await waitFor(() => pids().every(Boolean));
  program.kill('SIGTERM');
  assert.equal(await closed, 130);
  await waitFor(() => !pids().some(alive));
});

test('what does not want to end is gone before the program that started it', { skip: process.platform === 'win32' && 'Windows has no signal that a program can ignore' }, async (t) => {
  const place = folder(t);
  const deaf = 'process.on("SIGTERM", () => {}); require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)';
  // It leaves its helper alone and ends at once, so only the group still knows of the helper.
  const leader = `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(deaf)}, process.argv[1]], { stdio: "ignore" }); setInterval(() => {}, 1000)`;
  const start = (name, timeoutMs, more = '') => spawn(process.execPath, ['--input-type=module', '-e', `import { readFileSync } from 'node:fs';
    import { run } from ${JSON.stringify(new URL('../scripts/run.mjs', import.meta.url).href)};
    import { alive } from ${JSON.stringify(new URL('./support.mjs', import.meta.url).href)};
    ${more}
    await run(process.execPath, ['-e', ${JSON.stringify(leader)}, ${JSON.stringify(name)}], ${JSON.stringify({ timeoutMs })});
    console.log('went on', alive(readFileSync(${JSON.stringify(name)}, 'utf8')));`], { cwd: place });
  const over = async (program) => {
    let text = '';
    program.stdout.on('data', (chunk) => { text += chunk; });
    return [await new Promise((resolve) => program.on('close', resolve)), text.trim()];
  };
  const pid = (name) => existsSync(join(place, name)) && readFileSync(join(place, name), 'utf8');
  // Nothing new begins while it waits for the end.
  const stopped = start('stopped', undefined, "process.on('SIGTERM', () => setTimeout(() => run(process.execPath, ['-e', 'require(\"fs\").writeFileSync(\"late\", \"\")']), 100));");
  const answers = [over(stopped), over(start('late one', 1_000))];
  await waitFor(() => pid('stopped'));
  stopped.kill('SIGTERM');
  assert.deepEqual(await answers[0], [130, '']);
  assert.equal(alive(pid('stopped')), false);
  assert.equal(existsSync(join(place, 'late')), false);
  assert.deepEqual(await answers[1], [0, 'went on false']);
});

test('starting a script that npm installed adds nothing to the output', async (t) => {
  const bin = folder(t);
  // Only Windows has such scripts. Elsewhere this shows that the same arguments arrive.
  const name = process.platform === 'win32' ? 'say it.cmd' : 'say it';
  writeFileSync(join(bin, name), process.platform === 'win32' ? '@echo %1 %2\r\n' : '#!/bin/sh\necho "$1 $2"\n', { mode: 0o755 });
  const code = `import { run } from ${JSON.stringify(new URL('../scripts/run.mjs', import.meta.url).href)};
    const { code, stdout, stderr } = await run(${JSON.stringify(join(bin, name))}, ['one', 'two']);
    console.log(JSON.stringify([code, stdout.trim(), stderr]));`;
  const { code: status, stdout, stderr } = await run(process.execPath, ['--input-type=module', '-e', code]);
  assert.deepEqual([status, JSON.parse(stdout), stderr], [0, [0, 'one two', ''], '']);
});

test('a program that has ended leaves nothing behind, except where that is wanted', { skip: process.platform === 'win32' && 'Windows does not say what belonged to a program that is gone' }, async (t) => {
  const place = folder(t);
  const pid = () => readFileSync(join(place, 'pid'), 'utf8');
  const leaves = 'const child = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); require("fs").writeFileSync("pid", String(child.pid)); child.unref()';
  /** Whether what this program leaves behind goes on. */
  const goesOn = async (...program) => {
    assert.equal((await run(...program, { cwd: place })).code, 0);
    const left = Number(pid());
    t.after(() => { if (alive(left)) process.kill(left); });
    return alive(left);
  };
  assert.equal(await goesOn(process.execPath, ['-e', leaves]), false);
  // Git keeps passwords in a program that goes on. Without it the next push would have to ask.
  assert.equal(await goesOn('git', ['-c', `alias.leaves=!'${process.execPath}' -e '${leaves}'`, 'leaves']), true);
});

test('a program that does not read its input is no error by itself', async () => {
  const { code, stdout } = await run(process.execPath, ['-e', 'console.log(1)'], { input: 'x'.repeat(1_000_000) });
  assert.deepEqual([code, stdout.trim()], [0, '1']);
});
