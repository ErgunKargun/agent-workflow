/** Brings the reviewed files of a skill to this computer, so that every program reads the same version. Claude Code installs them as plugins itself. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from './run.mjs';
import { SKILLS } from './skills.mjs';
import { withLock } from './store.mjs';

/** Where all of them are, inside Git's own folder, where no role may write. */
export const skillFolder = (folder) => join(folder, 'skills');

/** Puts the reviewed commit into `place`, with nothing else beside it. What somebody changed there is undone. */
async function bring(place, { source, path, commit }) {
  const git = async (...args) => {
    const { code, stderr } = await run('git', args, { cwd: place, timeoutMs: 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    if (code !== 0) throw new Error(/^(?:fatal|error): (.+)/m.exec(stderr)?.[1] ?? `git ${args[0]} did not work`);
  };
  mkdirSync(place, { recursive: true });
  await git('init', '--quiet');
  for (const [name, value] of [['remote.origin.url', source], ['core.autocrlf', 'false'], ['core.longpaths', 'true'], ['core.sparseCheckout', String(path !== '.')]]) await git('config', name, value);
  mkdirSync(join(place, '.git', 'info'), { recursive: true });
  writeFileSync(join(place, '.git', 'info', 'sparse-checkout'), `/${path}/\n`);
  const isHere = await git('cat-file', '-e', `${commit}^{commit}`).then(() => true, () => false);
  // Git compares everything it fetches with the commit, so what arrives is what was reviewed.
  if (!isHere) await git('fetch', '--quiet', '--depth', '1', '--no-tags', '--filter=blob:none', 'origin', commit);
  await git('checkout', '--quiet', '--force', '--detach', commit);
  await git('clean', '--quiet', '--force', '--force', '-d', '-x');
}

/**
 * @param folder the folder of the workflow inside Git's own
 * @returns {Promise<{ files: Record<string, { file: string } | { folder: string }>, missing: string[] }>} `file` is a single skill, `folder` holds several, each in a folder of its own. `missing` says what could not be brought and why
 */
export async function bringSkills(folder, names, registry = SKILLS) {
  const found = await Promise.all(names.map((name) => withLock(folder, `skill-${name}`, async () => {
    const { path, commit } = registry[name];
    const place = join(skillFolder(folder), `${name}-${commit.slice(0, 12)}`);
    try {
      await bring(place, registry[name]);
    } catch (error) {
      return { missing: `${name} (${error.message})` };
    }
    const home = join(place, path);
    if (existsSync(join(home, 'SKILL.md'))) return { name, at: { file: join(home, 'SKILL.md') } };
    return { name, at: { folder: existsSync(join(home, 'skills')) ? join(home, 'skills') : home } };
  })));
  return { files: Object.fromEntries(found.filter(({ at }) => at).map(({ name, at }) => [name, at])), missing: found.flatMap(({ missing }) => missing ?? []) };
}
