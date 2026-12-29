import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** The content of a JSON file, or null when it is missing or damaged. */
export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** What Windows answers while another process has a file open or is removing it; that lasts only a moment. */
const BUSY = ['EPERM', 'EACCES', 'EBUSY'];

/** Writes a JSON file in one step, so a hook that reads at the same moment never sees half of it. */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const draft = `${path}.${process.pid}`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`);
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(draft, path);
    } catch (error) {
      if (attempt === 20 || !BUSY.includes(error.code)) {
        rmSync(draft, { force: true });
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * attempt);
    }
  }
}

const DAY = 24 * 60 * 60_000;

/** The JSON files of a folder. Files older than a month are removed on the way. */
export function readFolder(folder, now = Date.now()) {
  let names = [];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const path = join(folder, name);
    if (now - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now) > 30 * DAY) rmSync(path, { force: true });
    return readJson(path) ?? [];
  });
}

/** A lock whose process is gone. One that nobody has renewed for ten minutes does not count either, because its number may belong to another process by now. */
function abandoned(path) {
  try {
    if (Date.now() - statSync(path).mtimeMs > 10 * 60_000) return true;
    process.kill(Number(readFileSync(path, 'utf8')), 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

const lockFile = (folder, name) => join(folder, 'locks', name);
/** Whether somebody is doing what has this name, for those who cannot wait for it. */
export const isLocked = (folder, name) => existsSync(lockFile(folder, name)) && !abandoned(lockFile(folder, name));

/** Lets only one process of this computer at a time do something that has this name. */
export async function withLock(folder, name, action) {
  const path = lockFile(folder, name);
  mkdirSync(dirname(path), { recursive: true });
  for (const end = Date.now() + 60_000; ; await sleep(50)) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' });
      break;
    } catch (error) {
      if (!['EEXIST', ...BUSY].includes(error.code)) throw error;
      if (abandoned(path)) rmSync(path, { force: true });
      else if (Date.now() > end) throw new Error(`Another aw command has not finished for a minute (${name}). Try again a little later.`);
    }
  }
  const renewed = setInterval(() => { const now = new Date(); try { utimesSync(path, now, now); } catch { /* The next time may work. */ } }, 60_000);
  renewed.unref();
  try {
    return await action();
  } finally {
    clearInterval(renewed);
    rmSync(path, { force: true });
  }
}
