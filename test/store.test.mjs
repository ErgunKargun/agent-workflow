import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { isLocked, withLock } from '../scripts/store.mjs';
import { folder } from './support.mjs';

test('a lock left by a process that is gone does not stop anyone', async (t) => {
  const home = folder(t);
  mkdirSync(join(home, 'locks'));
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise((resolve) => gone.on('close', resolve));
  writeFileSync(join(home, 'locks', 'x'), String(gone.pid));
  assert.equal(await withLock(home, 'x', async () => readFileSync(join(home, 'locks', 'x'), 'utf8')), String(process.pid));
  await assert.rejects(withLock(home, 'x', () => { throw new Error('mine'); }), /mine/);
  assert.equal(await withLock(home, 'x', () => 'free again'), 'free again');
  // Two at the same time take turns.
  const order = [];
  const slowly = (name) => withLock(home, 'y', async () => { order.push(name); await new Promise((resolve) => setTimeout(resolve, 80)); order.push(name); });
  await Promise.all([slowly('a'), slowly('b')]);
  assert.equal(order[0], order[1]);
  assert.equal(order[2], order[3]);
});

test('a lock counts as long as its work goes on, also after more than ten minutes', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const home = folder(t);
  const path = join(home, 'locks', 'x');
  const long = new Date(Date.now() - 20 * 60_000);
  assert.equal(isLocked(home, 'x'), false);
  await withLock(home, 'x', () => {
    assert.equal(isLocked(home, 'x'), true);
    utimesSync(path, long, long);
    assert.equal(isLocked(home, 'x'), false);
    t.mock.timers.tick(60_000);
    assert.ok(Date.now() - statSync(path).mtimeMs < 60_000);
    assert.equal(isLocked(home, 'x'), true);
  });
  assert.equal(isLocked(home, 'x'), false);
});
