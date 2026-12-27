/** What several tests need: throwaway projects and stand-ins for the programs the workflow calls. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const CONFIG = '.agentic/config.json';

/** On the Windows machines of GitHub the usual place is on a slow disk. */
const PLACE = (process.platform === 'win32' && process.env.RUNNER_TEMP) || tmpdir();

/** A folder that is gone after the test. The space in its name is there on purpose. */
export function folder(t) {
  const path = realpathSync.native(mkdtempSync(join(PLACE, 'aw test ')));
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  return path;
}

/** Waits until something is so, for ten seconds at most. */
export async function waitFor(ready) {
  for (let i = 0; i < 100 && !ready(); i++) await sleep(100);
  assert.ok(ready());
}

/** Whether the program with this number still runs. */
export function alive(pid) {
  try {
    process.kill(Number(pid), 0);
  } catch {
    return false;
  }
  // One that has ended keeps its number until the system collects it.
  return process.platform === 'win32' || /^[^Z]/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim());
}

export function workcopy(root) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  return { root, git, put, commit: (message, ...paths) => { git('add', '-A', ...paths); git('commit', '-q', '-m', message); } };
}

/** A project cloned from an "origin" whose default branch holds these settings; null leaves them out. */
export function clone(t, settings = { version: 1 }) {
  const home = folder(t);
  mkdirSync(join(home, 'origin'));
  const origin = workcopy(join(home, 'origin'));
  origin.git('init', '-q', '-b', 'master');
  origin.put('src/a.js', 'one\n');
  if (settings) origin.put(CONFIG, typeof settings === 'string' ? settings : JSON.stringify(settings));
  origin.commit('first');
  origin.git('clone', '-q', origin.root, join(home, 'work'));
  const work = workcopy(join(home, 'work'));
  // It looks like a project on GitHub, but Git reads and writes the folder beside it.
  work.git('remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  work.git('config', `url.${origin.root}.insteadOf`, 'https://github.com/o/r.git');
  return { folder: home, origin, work };
}

/**
 * Puts stand-ins for programs first on the path, in the form npm installs them.
 * @param plans what each program does, by its name; test/fake-<name>.mjs reads it from FAKE_<NAME>
 */
export function standIns(t, plans) {
  const bin = folder(t);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CODE_EXECPATH: '' };
  for (const [name, plan] of Object.entries(plans)) {
    const script = fileURLToPath(new URL(`fake-${name}.mjs`, import.meta.url));
    if (process.platform === 'win32') writeFileSync(join(bin, `${name}.cmd`), `@"${process.execPath}" "${script}" %*\r\n`);
    else {
      writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
      chmodSync(join(bin, name), 0o755);
    }
    env[`FAKE_${name.toUpperCase()}`] = JSON.stringify(plan);
  }
  return env;
}
