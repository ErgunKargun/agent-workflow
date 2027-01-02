/** What the stand-ins of Claude Code and Copilot share: they run the hook of the plugin they were given, as the real programs do. */
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

/**
 * @param plugin the folder after --plugin-dir, or nothing when the program was started without it
 * @param harness the argument the hook file of that program gives to the hook
 * @returns the answer of the hook, {} without one
 */
export function askHook(plugin, harness, event) {
  if (!plugin) return {};
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(resolve(plugin), 'scripts', 'hook.mjs'), ...harness], { encoding: 'utf8', input: JSON.stringify({ cwd: process.cwd(), ...event }) });
  if (status !== 0) throw new Error(stderr);
  return stdout ? JSON.parse(stdout) : {};
}
