import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { instructions } from '../scripts/agents.mjs';
import { resolve, ROLES } from '../scripts/config.mjs';
import { bringSkills, skillFolder } from '../scripts/skill-files.mjs';
import { folder, installed, workcopy } from './support.mjs';

/** A repository of skills that stands in for GitHub. Its first commit was reviewed, its second was not. */
function source(t) {
  const origin = workcopy(folder(t));
  origin.git('init', '-q', '-b', 'main');
  for (const [name, value] of [['uploadpack.allowFilter', 'true'], ['uploadpack.allowAnySHA1InWant', 'true']]) origin.git('config', name, value);
  origin.put('many/skills/one/SKILL.md', 'one, reviewed\n');
  origin.put('many/skills/two/SKILL.md', 'two, reviewed\n');
  origin.put('single/SKILL.md', 'single, reviewed\n');
  origin.put('other/install.sh', 'not part of a skill\n');
  origin.commit('reviewed');
  const commit = origin.git('rev-parse', 'HEAD');
  origin.put('single/SKILL.md', 'single, changed later\n');
  origin.commit('later');
  const url = pathToFileURL(origin.root).href;
  return { origin, registry: Object.fromEntries(['many', 'single'].map((name) => [name, { source: url, path: name, commit }])) };
}

test('brings exactly the reviewed version, and only the files of the skill', async (t) => {
  const { origin, registry } = source(t);
  const home = folder(t);
  const { files, missing } = await bringSkills(home, ['many', 'single'], registry);
  assert.deepEqual(missing, []);
  assert.equal(readFileSync(files.single.file, 'utf8'), 'single, reviewed\n');
  assert.deepEqual(readdirSync(files.many.folder).sort(), ['one', 'two']);
  assert.ok(files.single.file.startsWith(skillFolder(home)));
  assert.deepEqual(readdirSync(dirname(dirname(files.single.file))).sort(), ['.git', 'single']);

  // What is there already needs no network, and what somebody changed or added is undone.
  rmSync(origin.root, { recursive: true, force: true });
  writeFileSync(files.single.file, 'changed by a role\n');
  writeFileSync(join(dirname(files.single.file), 'more.md'), 'added by a role\n');
  const again = await bringSkills(home, ['single'], registry);
  assert.deepEqual(again, { files: { single: files.single }, missing: [] });
  assert.equal(readFileSync(files.single.file, 'utf8'), 'single, reviewed\n');
  assert.equal(existsSync(join(dirname(files.single.file), 'more.md')), false);
});

test('a skill that cannot be brought is named with the reason, and the others come', async (t) => {
  const { registry } = source(t);
  const nowhere = { ...registry, gone: { ...registry.single, source: pathToFileURL(join(folder(t), 'none')).href }, wrong: { ...registry.single, commit: 'a'.repeat(40) } };
  const { files, missing } = await bringSkills(folder(t), ['gone', 'wrong', 'single'], nowhere);
  assert.deepEqual(Object.keys(files), ['single']);
  assert.match(missing[0], /^gone \(.*(none|not appear to be a git repository).*\)$/);
  assert.match(missing[1], /^wrong \(.+\)$/);
});

test('a role learns where the files of its skills are, whichever program runs it', () => {
  const { config } = resolve({ project: { version: 1, agents: { coder: { provider: 'github', model: 'gemini-4-neon' } } }, environment: 'local' });
  const text = instructions('coder', config, { files: { ponytail: { file: '/s/ponytail/SKILL.md' }, superpowers: { folder: '/s/superpowers/skills' } } });
  assert.match(text, /read its `SKILL\.md` and follow it/);
  assert.match(text, /- `ponytail` \(`\/s\/ponytail\/SKILL\.md`\): /);
  assert.match(text, /- `superpowers` \(one folder each in `\/s\/superpowers\/skills`\): /);
  assert.doesNotMatch(text, /Skill tool|impeccable/);
  // Without files only Claude Code can load them.
  assert.doesNotMatch(instructions('coder', config), /## Skills/);
  for (const role of ROLES) assert.doesNotMatch(instructions(role, config, { files: {} }), /## Skills/);
});

test('outside of Claude Code aw skills names the files instead of plugins to install', (t) => {
  const it = installed(t, { version: 1 });
  it.session({ harness: 'codex' });
  Object.assign(it.env, { CLAUDE_CODE_SESSION_ID: '', CODEX_THREAD_ID: 's1' });
  const all = it.aw('skills');
  assert.doesNotMatch(all.text, /claude plugin install/);
  assert.match(all.text, /superpowers/);
  const own = it.aw('skills superpowers');
  assert.equal(own.status, 0);
  assert.match(own.text, /Its files could not be brought: superpowers \(.*nowhere.*\)/);
  assert.match(it.aw('skills superpowers', { CODEX_SANDBOX_NETWORK_DISABLED: '1' }).text, /require_escalated/);
  assert.equal(it.aw('skills', { CODEX_SANDBOX_NETWORK_DISABLED: '1' }).status, 0);
});
