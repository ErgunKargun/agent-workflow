import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync, realpathSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { siteOf } from '../scripts/pages.mjs';
import { find } from '../scripts/run.mjs';
import { DESCRIPTION, documents, DONE, folder, hooked, onItem, workcopy } from './support.mjs';

const DOCS = JSON.stringify({ $schema: 'https://mintlify.com/docs.json', theme: 'mint', name: 'x', colors: { primary: '#0f766e' }, navigation: { groups: [{ group: 'A', pages: ['index'] }] } });
const lines = (path) => readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
/** What `mint validate` prints when it finds these mistakes, and what `mint broken-links` prints, with the signs that move its progress away. */
const wrong = (...diagnostics) => ({ code: 1, out: `\n${JSON.stringify({ passed: false, summary: {}, diagnostics, build: { ran: false, reason: 'errors found' } })}\n` });
const LOST = { code: 1, out: '\u001b[2K\u001b[1A\u001b[2K\u001b[G⠋ checking for broken links...\n\u001b[2K\u001b[1A\u001b[2K\u001b[Gfound 1 broken links in 1 files\n\nindex.md\n ⎿  gone.md\n' };
const npx = (plan) => ({ FAKE_NPX: JSON.stringify(plan) });
const CODEX = { documentation: { provider: 'openai' } };

/** An item on its branch, whose design asks for documentation. */
function onBranch(t, plans) {
  const it = onItem(t, { plans, settings: { version: 1, agents: CODEX }, ...documents(12, { docs: 'yes' }) });
  it.ok('start 12');
  const committed = () => it.work.git('show', '--name-only', '--format=%s').split('\n').filter(Boolean);
  return { ...it, committed };
}

test('finds the site wherever the project keeps it', (t) => {
  const { root, git, put } = workcopy(folder(t));
  git('init', '-q');
  assert.equal(siteOf(root), null);
  // Other tools use the same name, and what git ignores is not part of the project.
  put('api/docs.json', '{"openapi":"3.1.0"}');
  put('.gitignore', 'node_modules\n');
  put('node_modules/x/docs.json', DOCS);
  assert.equal(siteOf(root), null);
  put('test/fixtures/site/docs.json', DOCS);
  assert.equal(siteOf(root), 'test/fixtures/site');
  // One with a mistake in it is a site too, otherwise the mistake would pass.
  put('docs/docs.json', '{ "navigation": ');
  assert.equal(siteOf(root), 'docs');
  put('docs.json', DOCS);
  assert.equal(siteOf(root), '');
});

test('a page that is wrong and a link that leads nowhere are both named', (t) => {
  const { work, ok, fails, env } = onItem(t);
  work.put('docs/docs.json', DOCS);
  work.put('docs/index.md', 'x\n');
  work.put('README.md', '[a](docs/index.md) [b](gone.md#x) [c](../../issues) [d](https://x.y) `[e](code.md)` [f](#x) [g](/docs/)\n\n```md\n[h](block.md)\n```\n![i](docs/gone.png "picture")\n');
  work.put('docs/old/README.md', '[only Mintlify knows its own links](/index)\n');
  const seen = join(folder(t), 'seen');
  fails('docs', /^The documentation has problems:\n- docs\/index\.md:5: Expected a closing tag\n- Links \(mint broken-links\): found 1 broken links in 1 files\nindex\.md\n ⎿ {2}gone\.md\n- README\.md: the link gone\.md#x leads nowhere\n- README\.md: the link docs\/gone\.png leads nowhere\n$/, {
    ...npx({ seen, validate: { ...wrong({ severity: 'error', file: 'index.md', line: 5, message: 'Expected a closing tag' }, { severity: 'warning', file: 'index.md', message: 'just a hint' }), err: 'mint 9.9.9 is available (you have 4.3.202). Run `mint update`.\n' }, 'broken-links': LOST }), AW_TEST_TOKEN: 'x', AW_TEST_API_KEY: 'x', AW_TEST_PLAIN: 'x',
  });
  const calls = lines(seen);
  assert.deepEqual(calls.map(({ args }) => args.join(' ')), ['validate --format json', 'broken-links --check-anchors']);
  const [{ npx: [yes, spec, ...rest], cwd, site, before, secrets }] = calls;
  assert.deepEqual([yes, ...rest, secrets], ['--yes', '--', 'node', 'mint.mjs', ['AW_TEST_PLAIN']]);
  // A version and a day fix what is fetched, and npx looks for its settings here and not in the project.
  assert.match(spec, /^--package=mint@\d+\.\d+\.\d+$/);
  assert.match(before, /^\d{4}-\d\d-\d\dT/);
  assert.equal(realpathSync(cwd), realpathSync(fileURLToPath(new URL('../scripts', import.meta.url))));
  assert.equal(realpathSync(site), realpathSync(join(work.root, 'docs')));

  // What is wrong with the settings of the site stands beside the report.
  fails('docs', /- docs\/docs\.json: build validation failed\n- Invalid docs\.json:\n#\.colors: This field is required\n/, npx({ validate: { ...wrong({ severity: 'error', file: 'docs.json', message: 'build validation failed' }), err: 'Invalid docs.json:\n#.colors: This field is required\n' } }));
  work.put('README.md', 'x\n');
  assert.match(ok('docs'), /^The Mintlify site in docs is in order\. No broken links in the other Markdown files\.$/m);
  assert.equal(env.FAKE_NPX, '{}');
});

test('a check that cannot run does not pass', (t) => {
  const { work, fails, env } = onItem(t);
  work.put('docs/docs.json', DOCS);
  const report = (more) => `${JSON.stringify({ passed: true, diagnostics: [], build: { ran: true, passed: true }, ...more })}\n`;
  for (const [plan, expected] of [
    [{ validate: { code: 1, err: 'npm error network\n' } }, /could not be checked \(mint validate\): npm error network/],
    [{ validate: { code: 0, out: 'all good' } }, /could not be checked \(mint validate\): all good/],
    [{ validate: { code: 2, out: report() } }, /could not be checked \(mint validate\)/],
    [{ validate: { out: report({ build: { ran: false, reason: 'disabled' } }) } }, /could not be checked \(mint validate\): disabled/],
    [{ validate: { out: report({ passed: false }) } }, /could not be checked \(mint validate\)/],
    [{ 'broken-links': { code: 1 } }, /Links \(mint broken-links\): no answer/],
  ]) fails('docs', expected, npx(plan));
  // Without npx nothing can be said about the pages. The folder of the stand-ins comes first on the path.
  const others = env.PATH.split(delimiter).slice(1).filter((place) => !find('npx', { PATH: place, PATHEXT: process.env.PATHEXT }));
  fails('docs', /could not be checked \(mint validate\): npx was not found/, { PATH: others.join(delimiter) });
  // Without the list of files it would look as if there were no site and no page at all.
  work.put('.git/index', 'broken');
  fails('docs', /files of the project could not be read/);
});

test('commits only documentation, and only when it is in order', (t) => {
  const { work, origin, ok, fails, committed, branch, github } = onBranch(t);
  work.put('docs/docs.json', DOCS);
  work.put('docs/a [1].md', 'x\n');
  work.put('src/a.js', 'not documentation\n');
  const before = work.git('rev-parse', 'HEAD');
  fails('docs 12', /^No documentation was committed, this has to be corrected first:\n- Links/, npx({ 'broken-links': LOST }));
  assert.equal(work.git('rev-parse', 'HEAD'), before);
  assert.match(ok('docs 12'), /Checked and committed: docs\/a \[1\]\.md, docs\/docs\.json\nTo push it: aw pr 12/);
  assert.deepEqual(committed(), ['docs: update the documentation of #12', 'docs/a [1].md', 'docs/docs.json']);
  assert.equal(work.git('status', '--porcelain'), 'M src/a.js');
  assert.match(ok('docs 12'), /no uncommitted documentation/);
  // A page that is gone is a change like any other. "aw pr" sends all of it.
  work.git('rm', '-q', '--', 'docs/a [[]1].md');
  ok('docs 12');
  assert.deepEqual(committed(), ['docs: update the documentation of #12', 'docs/a [1].md']);
  ok('pr 12', { input: DESCRIPTION });
  assert.equal(origin.git('rev-parse', branch()), work.git('rev-parse', 'HEAD'));
  assert.equal(github.read().pulls.length, 1);

  work.put('README.md', 'x\n');
  fails('docs 13', /works on #12/);
  work.git('stash', '-q');
  work.git('switch', '-q', 'master');
  work.put('README.md', 'x\n');
  fails('docs 12', /is not checked out in this copy: aw resume 12/);
});

test('files of a failed try are part of the next commit', (t) => {
  const { work, ok, fails, committed, recorded } = onBranch(t, { codex: { write: 'docs/a.md' } });
  work.put('docs/docs.json', DOCS);
  const command = 'run documentation';
  fails(command, /result of the documentation role cannot be used: No page was committed, this has to be corrected first:\n- Links/, { input: 'task', ...npx({ 'broken-links': LOST }) });
  const failed = () => recorded().state.runs.map((entry) => entry.failed);
  assert.deepEqual(failed(), [true]);
  assert.equal(work.git('status', '--porcelain'), '?? docs/');
  fails('pr 12 ready', /these roles have not finished with the approved documents/);
  // The next try writes another page. What the first one left goes along.
  const text = ok(command, { input: 'task', FAKE_CODEX: JSON.stringify({ write: 'docs/b.md' }) });
  assert.match(text, /the report[^]*Checked and committed: docs\/a\.md, docs\/b\.md, docs\/docs\.json\n/);
  assert.deepEqual(failed(), [true, false]);
  assert.deepEqual(committed().slice(1), ['docs/a.md', 'docs/b.md', 'docs/docs.json']);
  // What a role leaves that did not end well is not committed, and no other role commits documentation.
  work.put('docs/c.md', 'x\n');
  fails(command, /result of the documentation role cannot be used: Codex/, { input: 'task', FAKE_CODEX: JSON.stringify({ exit: 1 }) });
  ok('run reviewer', { input: 'task' });
  assert.equal(work.git('status', '--porcelain'), '?? docs/c.md');
  // When GitHub is gone at the wrong moment, the run has failed and does not stay open.
  fails(command, /No page was committed/, { input: 'task', FAKE_CODEX: JSON.stringify({ write: '../hub/github.json' }) });
  assert.match(ok('runs').split('\n')[2], /documentation .* problem: No page was committed/);
});

test('documentation outside of an item is not committed', (t) => {
  const { work, ok } = onItem(t, { settings: { version: 1, agents: { documentation: { approval: [] } } }, plans: { codex: { write: 'README.md' } } });
  const before = work.git('rev-parse', 'HEAD');
  assert.match(ok('run documentation', { input: 'task', CLAUDE_CODE_SESSION_ID: 's2' }), /the report/);
  assert.deepEqual([work.git('rev-parse', 'HEAD'), work.git('status', '--porcelain')], [before, '?? README.md']);
});

test('the pull request is not opened for the review with documentation that nobody checked', (t) => {
  const { work, github, fails, ok } = onItem(t, { settings: { version: 1, agents: CODEX }, ...documents(12), record: { runs: [DONE('coder'), DONE('tester')] } });
  ok('start 12');
  work.put('src/a.js', 'later\n');
  fails('pr 12 ready', /changes that are not committed: src\/a\.js\.\n$/, { input: DESCRIPTION });
  work.put('README.md', 'x\n');
  fails('pr 12 ready', /README\.md\. To check and commit the documentation: aw docs 12\n$/, { input: DESCRIPTION });
  assert.equal(github.read().pulls.length, 0);
});

test('the tool runs in the site', (t) => {
  const { root, put } = workcopy(folder(t));
  put('node_modules/mint/package.json', '{"type":"module"}');
  put('node_modules/mint/index.js', 'console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));\n');
  // What npm puts there is a link or, on Windows, a small script.
  for (const name of ['mint', 'mint.cmd']) put(`node_modules/.bin/${name}`, '');
  if (process.platform !== 'win32') chmodSync(join(root, 'node_modules/.bin/mint'), 0o755);
  put('my site/docs.json', DOCS);
  const { stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/mint.mjs', import.meta.url)), 'validate', '--format', 'json'], { encoding: 'utf8', env: { ...process.env, PATH: join(root, 'node_modules', '.bin'), MINT_SITE: join(root, 'my site') } });
  assert.deepEqual(JSON.parse(stdout || stderr), { cwd: join(root, 'my site'), args: ['validate', '--format', 'json'] });
});

test('an agent cannot publish the site or use the account', (t) => {
  const { uses } = hooked(t, { version: 1, agents: { documentation: { provider: 'anthropic', model: 'claude-opus-5-6' } } });
  for (const command of ['mint deploy', 'npx --yes mint@latest claim', 'npx mint@4.3.202 login', 'mintlify update', 'bunx mint agent setup', 'cd docs && mint new']) assert.match(uses('coder', 'Bash', { command })?.permissionDecisionReason ?? command, /Only the commands of Mintlify that check and preview/);
  for (const command of ['mint validate', 'npx --yes mint@4.3.202 broken-links --check-anchors', 'mint dev --port 3333', 'npx mint --help', 'mint', 'grep -r mint docs']) assert.equal(uses('coder', 'Bash', { command }), undefined, command);
  const aw = (command, who) => uses(who, 'Bash', { command: `node "/x/scripts/aw.mjs" ${command}` });
  assert.equal(aw('docs', 'coder'), undefined);
  assert.match(aw('docs 12', 'coder').permissionDecisionReason, /Only the orchestrator/);
  assert.equal(aw('docs 12'), undefined);
});

test('the documentation role leaves the commit to the check', (t) => {
  const { uses } = hooked(t, { version: 1, agents: { documentation: { provider: 'anthropic', model: 'claude-opus-5-6' } } });
  const shell = (command) => uses('documentation', 'Bash', { command });
  for (const command of ['git add docs && git commit -m docs', 'git push -u origin feature/x']) assert.match(shell(command)?.permissionDecisionReason ?? command, /workflow checks and commits/);
  assert.equal(shell('git status && git diff'), undefined);
});
