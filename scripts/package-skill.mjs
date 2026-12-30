// Export to an unused folder. Never include checkout metadata, local state or credentials.
import { cpSync, mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = process.argv[2];
if (!destination) throw new Error('Provide a new path for the orchestrate skill');
const out = resolve(destination);
const filter = path => {
  const file = lstatSync(path);
  return file.isDirectory() || (file.isFile() && /(?:\.(?:md|mjs|json|yml)|LICENSE)$/.test(path));
};
mkdirSync(out);
const runtime = join(out, 'runtime');
for (const name of ['scripts', 'roles', 'templates', 'defaults.json', 'skills.json', 'decide.mjs', 'LICENSE', 'package.json']) {
  cpSync(join(root, name), join(runtime, name), { recursive: true, filter, errorOnExist: true, force: false });
}
for (const skill of ['setup', 'pr-loop', 'release', 'refactor', 'orchestrate']) {
  const from = join(root, 'skills', skill);
  const to = join(runtime, 'skills', skill);
  mkdirSync(to, { recursive: true });
  if (skill === 'orchestrate') {
    for (const file of ['host.mjs', 'route.mjs', 'workflow.mjs']) cpSync(join(from, file), join(to, file));
  } else cpSync(from, to, { recursive: true, filter });
}
const source = readFileSync(join(root, 'skills/orchestrate/SKILL.md'), 'utf8');
writeFileSync(join(out, 'SKILL.md'), source.replace('two directories above the real path of this file. Keep the checkout available when installing this skill.', 'the runtime directory next to this file. Load companion skills from runtime/skills and the host modules from runtime/skills/orchestrate.'));
