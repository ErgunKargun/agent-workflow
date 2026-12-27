import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The content of a JSON file, or null when it is missing or damaged. */
export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/** Writes a JSON file in one step, so a hook that reads at the same moment never sees half of it. */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const draft = `${path}.${process.pid}`;
  writeFileSync(draft, `${JSON.stringify(value, null, 2)}\n`);
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(draft, path);
    } catch (error) {
      // Windows refuses while another process has the file open; that lasts only a moment.
      if (attempt === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) {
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
