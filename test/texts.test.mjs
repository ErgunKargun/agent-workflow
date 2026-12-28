/** What people and roles read has to match what the program does. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { overview } from '../scripts/agents.mjs';
import { defaults, resolve, values, withValue } from '../scripts/config.mjs';
import { SKILLS } from '../scripts/skills.mjs';

const at = (path) => new URL(`../${path}`, import.meta.url);
const read = (path) => readFileSync(at(path), 'utf8').replaceAll('\r\n', '\n');
const files = (folder, end) => readdirSync(at(`${folder}/`), { recursive: true }).map((name) => `${folder}/${name.replaceAll('\\', '/')}`).filter((name) => name.endsWith(end));
const pages = files('docs', '.md').filter((name) => !name.startsWith('docs/agentic-workflow/'));
const usage = spawnSync(process.execPath, ['scripts/aw.mjs', 'help'], { cwd: at(''), encoding: 'utf8' }).stdout.trim();
const texts = ['README.md', ...pages, ...files('roles', '.md'), ...files('skills', '.md')];
/** The first cells of the rows below a table's head. */
const firstCells = (text, head) => text.split('\n\n').filter((block) => block.startsWith(`| ${head} |`)).flatMap((table) => table.trim().split('\n').slice(2).map((row) => row.split(' | ')[0].slice(2)));
const has = (page, row) => assert.ok(read(page).includes(`\n${row}`), `${page} lacks: ${row}`);
const code = (value) => (Array.isArray(value) ? value.map((v) => `\`${v}\``).join(', ') : `\`${value}\``);

test('every command the texts name exists, and the page about using it shows them all', () => {
  const known = new Set([...usage.matchAll(/^ {2}aw ([a-z]+)/gm)].map(([, command]) => command));
  assert.ok(known.has('init') && known.has('status'));
  assert.ok(pages.length > 5 && texts.length > 15);
  for (const file of texts) for (const [, command] of read(file).matchAll(/`aw ([a-z]+)/g)) assert.ok(known.has(command), `aw ${command} in ${file}`);
  assert.ok(read('docs/kullanim.md').includes(`\n\`\`\`text\n${usage}\n\`\`\`\n`), 'docs/kullanim.md shows other commands than aw help');
});

test('every change of a setting that the texts name is accepted', () => {
  const changes = texts.flatMap((file) => [...read(file).matchAll(/`aw config set ([^`<]+)`/g)].map(([, change]) => [file, change]));
  assert.ok(changes.length > 10);
  for (const [file, change] of changes) {
    const words = change.split(' ');
    const project = words.reduce((all, path, i) => (i % 2 ? all : withValue(all, path, /^(true|false|\d+)$/.test(words[i + 1]) ? JSON.parse(words[i + 1]) : words[i + 1])), { version: 1 });
    assert.deepEqual(resolve({ project, environment: 'local' }).errors, [], `${change} in ${file}`);
  }
});

test('the page about the settings names each of them with its default', () => {
  has('docs/ayarlar.md', `${overview(defaults)}\n`);
  const { agents, skills, ...common } = defaults;
  for (const [path, value] of values(common)) has('docs/ayarlar.md', `| \`${path}\` | ${code(value)} | `);
  for (const field of new Set([...Object.values(agents).flatMap(Object.keys), 'schedule'])) has('docs/ayarlar.md', `| \`${field}\` | `);
  const inputs = [...read('action.yml').matchAll(/^ {2}([\w-]+):\n {4}description: .+\n {4}default: (.*)$/gm)].map(([, name, value]) => [name, value.replaceAll("'", '')]);
  assert.equal(inputs.length, 6);
  for (const [name, value] of inputs) has('docs/ayarlar.md', `| \`${name}\` | ${value.startsWith('$') ? 'Çalışmanın kendi anahtarı ' : value && `\`${value}\` `}| `);
});

test('the page about the skills shows the registry as it is', () => {
  const RESULTS = { passed: 'geçti', limited: 'sınırlı', open: 'yapılmadı', rejected: 'kurulmaz' };
  for (const [name, { source, enabled, when, review }] of Object.entries(SKILLS)) {
    has('docs/beceriler.md', `| [${name}](${source}) | ${enabled ? 'açık' : 'kapalı'} | ${Object.keys(when).join(', ') || '—'} | ${RESULTS[review.result]} | ${review.notes} |\n`);
  }
  assert.equal(firstCells(read('docs/beceriler.md'), 'Beceri').length, Object.keys(SKILLS).length);
});

test('the pages name every stage and only messages that exist', () => {
  const stages = new Set([...read('scripts/stage.mjs').matchAll(/'([A-Z]{4,}|[A-Z]+(?:_[A-Z]+)+)'/g)].map(([, stage]) => stage));
  assert.ok(stages.size > 15);
  assert.deepEqual(new Set(firstCells(read('docs/kullanim.md'), 'Aşama').flatMap((cell) => cell.split(', '))), stages);
  // A message is quoted with "..." for what differs from case to case.
  const source = files('scripts', '.mjs').map(read).join('\n').replaceAll("\\'", "'");
  const quoted = firstCells(read('docs/sorun-giderme.md'), 'Yazan');
  assert.ok(quoted.length > 10);
  for (const message of quoted) for (const part of message.split('...').map((text) => text.trim()).filter(Boolean)) assert.ok(source.includes(part), `no message says "${part}"`);
});

test('every page of the site can be reached from its navigation', () => {
  const { navigation: { languages } } = JSON.parse(read('docs/docs.json'));
  const listed = languages.flatMap(({ groups }) => groups.flatMap((group) => group.pages)).map((name) => `docs/${name}.md`);
  assert.deepEqual([...listed].sort(), [...pages].sort());
});
