import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readLeaks, readOsv, scan } from '../scripts/scan.mjs';
import { fetchTool } from '../actions/security/tools.mjs';
import { folder, runAction, workcopy } from './support.mjs';

/** One package with one vulnerability, in the form OSV-Scanner reports it. */
const report = ({ score = '', severity, id = 'GHSA-1', uses, events = [{ introduced: '0' }, { fixed: '1.2.6' }], groups = [{ ids: [id], aliases: ['CVE-1'], max_severity: score }], path = '/x/package-lock.json' } = {}) => ({
  results: [{ source: { path, type: 'lockfile' }, packages: [{ package: { name: 'lib', version: '1.2.0', ecosystem: 'npm' }, dependency_groups: uses, groups, vulnerabilities: [{ id, database_specific: severity && { severity }, affected: [{ package: { name: 'lib', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '0.2.1' }] }, { type: 'SEMVER', events }] }] }] }] }],
});
const only = (options, blockAt = 'high') => readOsv(report(options), blockAt)[0];

test('a finding at or above the limit blocks', () => {
  for (const [score, level] of [['9.0', 'critical'], ['8.9', 'high'], ['7.0', 'high'], ['6.9', 'medium'], ['4.0', 'medium'], ['3.9', 'low'], ['0.1', 'low']]) assert.equal(only({ score }).level, level, score);
  const blocks = (score) => ['low', 'medium', 'high', 'critical'].filter((limit) => only({ score }, limit).blocks);
  assert.deepEqual(blocks('9.8'), ['low', 'medium', 'high', 'critical']);
  assert.deepEqual(blocks('7.5'), ['low', 'medium', 'high']);
  assert.deepEqual(blocks('5'), ['low', 'medium']);
  assert.deepEqual(blocks('1'), ['low']);
  // About 750 records for npm have a word and no score.
  for (const [severity, level] of [['CRITICAL', 'critical'], ['HIGH', 'high'], ['MODERATE', 'medium'], ['LOW', 'low']]) assert.equal(only({ severity }).level, level);
  assert.deepEqual(only({ score: '5.0', severity: 'CRITICAL' }).level, 'medium');
});

test('a finding without any level blocks', () => {
  for (const options of [{ id: 'MAL-2025-1' }, { severity: 'WEIRD' }, { score: '0.0' }, { groups: [] }, { groups: undefined }]) assert.deepEqual([only(options, 'critical').level, only(options, 'critical').blocks], [null, true]);
});

test('a finding says where it is and what repairs it', () => {
  assert.deepEqual(only({ score: '9.8', uses: ['dev'] }), { id: 'GHSA-1', package: 'lib', version: '1.2.0', source: '/x/package-lock.json', dev: true, level: 'critical', fixed: '1.2.6', blocks: true });
  assert.equal(only({ events: [{ introduced: '0' }, { fixed: '1.10.0' }] }).fixed, '1.10.0');
  assert.equal(only({ events: [{ introduced: '0' }] }).fixed, null);
});

test('a secret is never repeated', () => {
  const leak = { RuleID: 'github-pat', Description: 'x', StartLine: 3, Match: 'k = ghp_abc', Secret: 'ghp_abc', File: 'a.js', Commit: 'abc', Author: 't', Email: 't@example.com', Message: 'ghp_abc', Fingerprint: 'f' };
  assert.deepEqual(readLeaks([leak, { ...leak, Commit: '' }]), [{ file: 'a.js', line: 3, rule: 'github-pat', commit: 'abc' }, { file: 'a.js', line: 3, rule: 'github-pat', commit: null }]);
});

/** Scans a repository of two commits with stand-ins for the scanners. */
async function scanned(t, { osv = {}, gitleaks = {}, range = null, ...options } = {}) {
  const work = workcopy(folder(t));
  const seen = (name) => join(folder(t), name);
  const plan = (given) => (typeof given === 'function' ? given(work) : given);
  const plans = { osv: { out: '{"results":[]}', seen: seen('osv'), ...plan(osv) }, gitleaks: { out: '[]', seen: seen('gitleaks'), ...plan(gitleaks) } };
  work.git('init', '-q');
  work.put('a.js', '1');
  work.commit('one');
  work.put('a.js', '2');
  work.commit('two');
  process.env.FAKE_SCANNER = JSON.stringify(plans);
  const tool = (name) => [process.execPath, fileURLToPath(new URL('fake-scanner.mjs', import.meta.url)), name];
  const answer = await scan({ tools: { osv: tool('osv'), gitleaks: tool('gitleaks') }, root: work.root, blockAt: 'high', range: plan(range), ...options });
  return { ...answer, work, args: (name) => JSON.parse(readFileSync(plans[name].seen, 'utf8')) };
}

test('a pull request is scanned by its commits, anything else by its files', async (t) => {
  const files = await scanned(t);
  assert.deepEqual([files.findings, files.leaks, files.problems], [[], [], []]);
  assert.deepEqual(files.args('gitleaks').slice(0, 2), ['dir', '.']);
  assert.ok(files.args('osv').includes('--no-ignore'));
  assert.ok(files.args('gitleaks').includes('--ignore-gitleaks-allow'));
  assert.ok(files.args('gitleaks').includes('--redact'));
  const commits = await scanned(t, { range: ({ git }) => `${git('rev-parse', 'HEAD~1')}..${git('rev-parse', 'HEAD')}` });
  assert.deepEqual(commits.problems, []);
  assert.deepEqual(commits.args('gitleaks').slice(0, 3), ['git', `--log-opts=--remerge-diff --text ${commits.work.git('rev-parse', 'HEAD~1')}..${commits.work.git('rev-parse', 'HEAD')}`, '.']);
});

test('what the scanners found is given from the root of the repository', async (t) => {
  const { findings, leaks, problems } = await scanned(t, {
    osv: ({ root }) => ({ code: 1, out: JSON.stringify(report({ score: '9.8', path: join(root, 'web', 'package-lock.json') })) }), gitleaks: { code: 3, out: JSON.stringify([{ RuleID: 'r', StartLine: 1, File: 'web\\a.js', Commit: '' }]) },
  });
  assert.deepEqual([findings[0].source, leaks, problems], ['web/package-lock.json', [{ file: 'web/a.js', line: 1, rule: 'r', commit: null }], []]);
});

test('a scanner that did not finish is a problem, not a clean result', async (t) => {
  const problem = async (options, expected) => { const { problems } = await scanned(t, options); assert.equal(problems.length, 1, problems.join()); assert.match(problems[0], expected); };
  // Each of these is an answer the real programs gave.
  await problem({ osv: { code: 127, out: '', err: 'Error running vulnmatch/osvdev enricher: max retries exceeded\n' } }, /OSV-Scanner could not finish the scan: Error running vulnmatch/);
  await problem({ osv: { code: 130, err: 'Ignored invalid config file at osv-scanner.toml because: toml\n' } }, /Ignored invalid config/);
  await problem({ osv: { code: 1, out: JSON.stringify(report({ score: '1' })), err: 'Error running javascript/packagelockjson extractor: b/package-lock.json: could not extract\n' } }, /b\/package-lock\.json/);
  await problem({ gitleaks: { code: 0, err: '4:46AM ERR [git] fatal: Invalid revision range\n4:46AM INF no leaks found\n' } }, /gitleaks could not finish the scan: 4:46AM ERR/);
  await problem({ gitleaks: { code: 1, out: null, err: '4:47AM FTL unable to load gitleaks config\n' } }, /FTL/);
  await problem({ osv: { code: 2 } }, /code 2/);
  await problem({ gitleaks: { code: 1 } }, /code 1/);
  await problem({ osv: { out: '{}' } }, /result of .* could not be read/);
  await problem({ gitleaks: { out: '{ "a": 1 }' } }, /result of .* could not be read/);
  await problem({ gitleaks: { out: null } }, /result of .* could not be read/);
});

test('findings beside a problem are still shown', async (t) => {
  const { findings, problems } = await scanned(t, { osv: { code: 1, out: JSON.stringify(report({ score: '9.8' })), err: 'Error running x\n' } });
  assert.deepEqual([findings.length, problems.length], [1, 1]);
});

test('an unknown range of commits is a problem', async (t) => {
  for (const range of [`${'1'.repeat(40)}..HEAD`, 'HEAD..HEAD', '..x']) {
    const { problems, leaks } = await scanned(t, { range });
    assert.deepEqual(leaks, []);
    assert.match(problems.join(), /range of commits could not be read.*fetch-depth: 0/);
  }
});

test('a program that is missing or takes too long is a problem', async (t) => {
  const tool = [process.execPath, fileURLToPath(new URL('fake-scanner.mjs', import.meta.url)), 'osv'];
  const { problems } = await scanned(t, { tools: { osv: tool, gitleaks: ['there-is-no-such-program'] } });
  assert.match(problems.join(), /gitleaks could not finish the scan: the program was not found/);
  const late = await scanned(t, { tools: { osv: tool, gitleaks: [process.execPath, '-e', 'setTimeout(() => {}, 60_000)'] }, timeoutMs: 1_500 });
  assert.match(late.problems.join(), /gitleaks could not finish the scan: its time was over/);
});

/** Runs the action in a repository of two commits. The second one is what a pull request adds. */
async function secured(t, { event = 'pull_request', osv = {}, gitleaks = {}, settings, inputs = { 'block-at': 'high' } } = {}) {
  const work = workcopy(folder(t));
  const notes = folder(t);
  work.git('init', '-q');
  work.put('a.js', '1');
  work.commit('one');
  work.put('a.js', '2');
  work.commit('two');
  const [base, head] = ['HEAD~1', 'HEAD'].map((name) => ({ sha: work.git('rev-parse', name) }));
  writeFileSync(join(notes, 'event.json'), JSON.stringify(event === 'pull_request' ? { pull_request: { base, head } } : {}));
  const plans = { osv: { out: '{"results":[]}', seen: join(notes, 'osv'), ...osv }, gitleaks: { out: '[]', seen: join(notes, 'gitleaks'), ...gitleaks } };
  const answer = await runAction('test/run-security.mjs', {
    cwd: work.root, inputs, answer: ({ path }) => ({ '': { default_branch: 'main' }, '/contents/.agentic/config.json': settings })[path],
    env: { FAKE_SCANNER: JSON.stringify(plans), GITHUB_EVENT_PATH: join(notes, 'event.json'), GITHUB_STEP_SUMMARY: join(notes, 'summary.md'), GITHUB_OUTPUT: join(notes, 'output') },
  });
  const read = (name) => (existsSync(join(notes, name)) ? readFileSync(join(notes, name), 'utf8') : '');
  return { ...answer, summary: read('summary.md'), result: read('output').trim(), range: `${base.sha}..${head.sha}`, scannedWith: read('gitleaks') };
}

test('the action passes a clean repository and says what was scanned', async (t) => {
  const pull = await secured(t);
  assert.deepEqual([pull.code, pull.result], [0, 'result=passed'], pull.output);
  assert.match(pull.summary, /clean[^]*the commits of the pull request[^]*What is high or higher blocks/);
  assert.ok(pull.scannedWith.includes(pull.range));
  const push = await secured(t, { event: 'push' });
  assert.equal(push.code, 0);
  assert.match(push.summary, /the files of the repository/);
  assert.match(push.scannedWith, /"dir"/);
});

test('the action fails on what blocks, by the level the project sets', async (t) => {
  const osv = { code: 1, out: JSON.stringify(report({ score: '5.0', uses: ['dev'] })) };
  assert.equal((await secured(t, { osv })).code, 0);
  const strict = await secured(t, { osv, settings: '{ "version": 1, "security": { "blockAt": "medium" } }', inputs: { 'block-at': 'critical' } });
  assert.deepEqual([strict.code, strict.result], [1, 'result=failed']);
  assert.match(strict.summary, /\| `lib 1\.2\.0` \(development\) \| medium \| yes \| `GHSA-1` \| `1\.2\.6` \|/);
  assert.match(strict.output, /::error::lib 1\.2\.0: GHSA-1, level medium\./);
  const leak = await secured(t, { gitleaks: { code: 3, out: JSON.stringify([{ RuleID: 'github-pat', StartLine: 4, File: 'a|b.js', Commit: 'abcdef1234', Secret: 'ghp_x', Message: 'ghp_x' }]) } });
  assert.equal(leak.code, 1);
  assert.match(leak.summary, /\| `a\\\|b\.js:4` \| `github-pat` \| abcdef1 \|[^]*Revoke it/);
  assert.doesNotMatch(leak.summary + leak.output, /ghp_x/);
});

test('the action fails when it cannot say that nothing is there', async (t) => {
  const failed = await secured(t, { osv: { code: 127, out: '', err: 'Error running x\n' } });
  assert.equal(failed.code, 1);
  assert.match(failed.summary, /not finished[^]*Error running x/);
  assert.notEqual((await secured(t, { settings: '{ broken' })).code, 0);
  assert.notEqual((await secured(t, { inputs: { 'block-at': 'severe' } })).code, 0);
});

test('a download with another content is not run', async (t) => {
  const place = folder(t);
  writeFileSync(join(place, 'tool'), 'program');
  execFileSync('tar', ['-czf', 'tool.tar.gz', 'tool'], { cwd: place });
  const packed = readFileSync(join(place, 'tool.tar.gz'));
  const failures = ['cut off', 503];
  const server = createServer((request, response) => {
    if (request.url === '/gone') return response.writeHead(404).end();
    if (request.url === '/away') return request.socket.destroy();
    const failure = failures.shift();
    if (failure) return failure === 503 ? response.writeHead(503).end() : request.socket.destroy();
    return response.end(request.url.endsWith('.gz') ? packed : 'program');
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((resolve) => server.on('listening', resolve));
  const at = (path) => `http://127.0.0.1:${server.address().port}${path}`;
  const print = (content) => createHash('sha256').update(content).digest('hex');
  const target = folder(t);
  assert.equal(readFileSync(await fetchTool('tool', { url: at('/tool'), sha256: print('program') }, target), 'utf8'), 'program');
  assert.equal(readFileSync(await fetchTool('tool', { url: at('/tool.tar.gz'), sha256: print(packed) }, folder(t)), 'utf8'), 'program');
  const empty = folder(t);
  await assert.rejects(fetchTool('tool', { url: at('/tool'), sha256: print('another') }, empty), /is not the expected file and was not run/);
  await assert.rejects(fetchTool('tool', { url: at('/gone'), sha256: print('program') }, empty), /404/);
  await assert.rejects(fetchTool('tool', { url: at('/away'), sha256: print('program') }, empty));
  assert.deepEqual(readdirSync(empty), []);
});

test('the scanners are fixed to a version and to their content', () => {
  const tools = JSON.parse(readFileSync(new URL('../actions/security/tools.json', import.meta.url), 'utf8'));
  for (const [name, { version, ...builds }] of Object.entries(tools)) {
    assert.deepEqual(Object.keys(builds), ['x64', 'arm64']);
    for (const { url, sha256 } of Object.values(builds)) {
      assert.match(url, new RegExp(`^https://github\\.com/[\\w-]+/${name}/releases/download/v${version}/`));
      assert.match(sha256, /^[0-9a-f]{64}$/);
    }
  }
});
