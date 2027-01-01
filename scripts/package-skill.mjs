/** Copies the skill `orchestrate` with everything it needs into a folder of its own, for a program that takes single skills and no plugins. Usage: node scripts/package-skill.mjs <new folder> */
import { cpSync, lstatSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** What a plugin consists of. Nothing else of the checkout is copied, such as settings of this computer. */
const PARTS = ['.claude-plugin', '.codex-plugin', '.github/plugin', 'hooks', 'roles', 'scripts', 'skills', 'templates', 'decide.mjs', 'defaults.json', 'skills.json', 'LICENSE', 'package.json'];

if (!process.argv[2]) {
  console.error('Name a new folder for the skill: node scripts/package-skill.mjs <folder>');
  process.exit(1);
}
const out = resolve(process.argv[2]);
mkdirSync(out); // It fails when there is one already, so nothing is overwritten.
const isPlain = (path) => lstatSync(path).isFile() || lstatSync(path).isDirectory();
for (const part of PARTS) cpSync(join(ROOT, part), join(out, 'runtime', part), { recursive: true, filter: isPlain });
cpSync(join(ROOT, 'skills', 'orchestrate', 'SKILL.md'), join(out, 'SKILL.md'));
console.log(`The skill is in ${out}`);
