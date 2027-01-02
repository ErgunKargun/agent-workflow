import { spawn, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const WINDOWS = process.platform === 'win32';
const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** The full path of a program, or null when it is not installed. */
export function find(name, env = process.env) {
  if (isAbsolute(name)) return isFile(name) ? name : null;
  const value = (key) => env[Object.keys(env).find((k) => k.toUpperCase() === key)];
  const endings = WINDOWS ? (value('PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';') : [''];
  const places = (value('PATH') ?? '').split(delimiter).filter(Boolean);
  return places.flatMap((folder) => endings.map((ending) => join(folder, name + ending))).find(isFile) ?? null;
}

/** The variables of this computer without its keys, for a program that needs none of them. */
export const withoutKeys = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/token|secret|password|credential|api_?key/i.test(name)));

/** The variables of this program without some of them, whose letter case does not matter on Windows. */
export const without = (names, env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name.toUpperCase())));

/** Ends a program together with everything it started and waits until all of it is gone. */
async function end(child) {
  if (WINDOWS) return void spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
  const signal = (name) => { try { return process.kill(-child.pid, name); } catch { return false; /* It is gone already. */ } };
  for (const name of ['SIGTERM', 'SIGKILL']) {
    signal(name);
    for (let i = 0; i < 30 && signal(0); i++) await sleep(100);
  }
}

/** The events a program printed, one JSON object on a line. Every other line is left out. */
export const eventsIn = (text) => text.split('\n').flatMap((line) => {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
});

/** What runs at the moment. Each leads a group of its own, so it would go on when this program is stopped. */
const running = new Set();
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
let holds = 0;
let stopping = false;
/** Ends this program with everything it runs. Until that is gone it neither goes on with a result nor starts anything. */
export async function quit(code) {
  if (stopping) return;
  stopping = true;
  await Promise.all([...running].map(end));
  process.exit(code);
}
const stop = () => quit(130);
const hold = () => { if (!holds++) SIGNALS.forEach((signal) => process.on(signal, stop)); };
const letGo = () => { if (!--holds) SIGNALS.forEach((signal) => process.off(signal, stop)); };
function keep(child) {
  hold();
  running.add(child);
}
const release = (child) => { if (running.delete(child)) letGo(); };

/**
 * Does something when this program ends or is stopped before its work is done.
 * @returns what to call when it is done
 */
export function unlessDone(action) {
  hold();
  process.once('exit', action);
  return () => {
    process.off('exit', action);
    letGo();
  };
}

/**
 * Runs a program and waits for it. It never throws because of the program itself. Afterwards everything it started is gone too, unless that left its group.
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string, timedOut: boolean, missing: boolean }>}
 */
export function run(name, args, { cwd, input = '', timeoutMs, env = process.env } = {}) {
  const result = { code: null, stdout: '', stderr: '', timedOut: false, missing: false };
  const program = find(name, env);
  if (!program) return Promise.resolve({ ...result, missing: true });
  // Windows starts the scripts that npm installs only through its shell, which would interpret special characters.
  const script = WINDOWS && /\.(cmd|bat)$/i.test(program);
  if (script && args.some((arg) => !/^[\w.,:=@*/\\[\]-]+$/.test(arg))) throw new Error(`This argument cannot be passed on safely on Windows: ${args.join(' ')}`);
  return new Promise((resolve) => {
    if (stopping) return;
    // On other systems the program leads its own group, so that ending the group ends all of it.
    // The shell gets one line, which is what Node makes of the arguments anyway. Handed over apart they make it print a warning.
    const child = spawn(script ? [`"${program}"`, ...args].join(' ') : program, script ? [] : args, { cwd, env, shell: script, windowsHide: true, detached: !WINDOWS });
    keep(child);
    let ended;
    const timer = timeoutMs && setTimeout(() => { result.timedOut = true; ended = end(child); }, timeoutMs);
    const finish = async (code) => {
      clearTimeout(timer);
      // What it left running could still change files. Only Git may keep the program that holds its passwords.
      // Windows does not say any more what belonged to a program that is gone.
      await (ended ?? (WINDOWS || name === 'git' ? null : end(child)));
      if (stopping) return;
      release(child);
      resolve({ ...result, code });
    };
    for (const stream of ['stdout', 'stderr']) child[stream].setEncoding('utf8').on('data', (text) => { result[stream] += text; });
    child.on('error', (error) => { result.stderr += error.message; finish(null); });
    child.on('close', finish);
    child.stdin.on('error', () => {}); // The program ended before it read everything; its own result says why.
    child.stdin.end(input);
  });
}
