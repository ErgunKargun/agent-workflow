import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaults } from '../scripts/project.mjs';
import { nextVersion, notesOf, productionProblems, readRelease, releaseProblems } from '../scripts/release.mjs';
import { documents, folder, item, runAction } from './support.mjs';

const [NEW, OLD] = ['b'.repeat(40), 'a'.repeat(40)];
const facts = (patch = {}) => ({
  commit: NEW, last: { tag: 'v1.2.3', commit: OLD }, records: [], tests: { state: 'passed', url: 'run' }, unreadable: [], security: true,
  items: [{ number: 12, title: 'E-posta', type: 'feature', pull: 13, manual: [] }], ...patch,
});
const problems = (patch, wanted = {}, settings = defaults) => releaseProblems(facts(patch), { version: '1.3.0', ...wanted }, settings);

test('a release needs the newest commit, its tests and no open defect', () => {
  assert.deepEqual(problems(), []);
  assert.deepEqual(problems({}, { commit: NEW }), []);
  for (const [patch, expected, wanted] of [
    [{}, /^Onaylanan aaaaaaa artık son commit değil, arada bbbbbbb birleşti/, { commit: OLD }],
    [{ last: { tag: 'v1.2.3', commit: NEW } }, /^v1\.2\.3 sürümünden beri birleşen bir şey yok/],
    [{ tests: { state: 'unknown' } }, /post-merge\.yml yok: aw init/],
    [{ tests: { state: 'none' } }, /bbbbbbb.*çalışmadı: aw test/],
    [{ tests: { state: 'running', url: 'run' } }, /sürüyor: run/],
    [{ tests: { state: 'failed', url: 'run' } }, /geçmedi: run.*aw test/],
    [{ records: [{ number: 15, title: 'Hata', label: 'defect', item: 12 }] }, /^Açık hata #15 \(Hata\): aw fix 12 15$/],
    [{ records: [{ number: 16, title: 'Eksik', label: 'docs-debt', item: null }] }, /^Eksik doküman #16 \(Eksik\): aw new fix/],
    [{ unreadable: [14] }, /#14 kaydı okunamıyor/],
    [{ items: [{ number: 12, type: 'fix', manual: ['AC-12-2', 'AC-12-3'] }] }, /#12.*\(AC-12-2, AC-12-3\): aw card 12 manual/],
    [{ security: false }, /security rolü son commit'e \(bbbbbbb\) bakmadı.*aw resume 12.*v1\.2\.3\.\.bbbbbbb/],
    [{ security: false, last: null }, /projenin tamamı/],
  ]) {
    const found = problems(patch, wanted);
    assert.equal(found.length, 1, JSON.stringify([patch, found]));
    assert.match(found[0], expected);
  }
  // Every reason is named at once.
  assert.equal(problems({ security: false, tests: { state: 'none' }, unreadable: [1, 2] }).length, 4);
  // Without work of a role there is nothing for the security role to look at, and a project may have closed it.
  assert.deepEqual(problems({ security: false, items: [] }), []);
  const closed = structuredClone(defaults);
  closed.agents.security.enabled = false;
  assert.deepEqual(problems({ security: false }, {}, closed), []);
  assert.match(problems({}, {}, { ...defaults, release: { ...defaults.release, enabled: false } })[0], /sürüm kapalı/);
});

test('a version is a number above the last one', () => {
  for (const version of ['1.2.4', '1.3.0', '2.0.0', '1.10.0']) assert.deepEqual(problems({}, { version }), [], version);
  for (const version of ['1.2.3', '1.2.2', '1.1.9', '0.9.9']) assert.match(problems({}, { version })[0], /Son sürüm v1\.2\.3\. Yeni numara/, version);
  for (const version of ['v1.3.0', '1.3', '1.3.0-beta', '', undefined, '1.3.0; x']) assert.match(problems({}, { version })[0], /bir sürüm numarası değil/, version);
  assert.deepEqual(problems({ last: { tag: '1.9.0', commit: OLD } }, { version: '1.10.0' }), []);
  assert.deepEqual(problems({ last: null }, { version: '0.1.0' }), []);
  assert.match(problems({ last: { tag: 'nightly', commit: OLD } })[0], /Son sürümün adı nightly/);
});

test('the next number follows from what is in the release', () => {
  const next = (tag, ...types) => nextVersion({ last: tag && { tag }, items: types.map((type) => ({ type })) });
  assert.equal(next('v1.2.3', 'fix', 'feature'), '1.3.0');
  assert.equal(next('1.2.3', 'fix', 'docs'), '1.2.4');
  assert.equal(next('v1.2.9'), '1.2.10');
  assert.equal(next(null, 'feature'), '0.1.0');
  assert.equal(next('nightly', 'feature'), null);
});

test('production needs a protected environment and a written way back', () => {
  const me = { type: 'User', reviewer: { login: 'Me' } };
  const environment = (rule = {}, more = {}) => ({ protection_rules: [{ type: 'wait_timer' }, { type: 'required_reviewers', prevent_self_review: false, reviewers: [me], ...rule }], can_admins_bypass: false, ...more });
  const found = (patch) => productionProblems({ owner: 'me', isPrivate: false, environment: environment(), rollback: true, ...patch }, defaults);
  assert.deepEqual(found({}), []);
  assert.deepEqual(found({ environment: environment({ prevent_self_review: true, reviewers: [me, { type: 'User', reviewer: { login: 'other' } }] }) }), []);
  for (const [patch, expected] of [
    [{ isPrivate: true }, /^Depo özel/], [{ isPrivate: undefined }, /^Depo özel/], [{ environment: null }, /"production" adlı ortam yok/],
    [{ environment: environment({ reviewers: [] }) }, /onaylayan kimse yok/], [{ environment: { protection_rules: [], can_admins_bypass: false } }, /onaylayan kimse yok/], [{ environment: { can_admins_bypass: false } }, /onaylayan kimse yok/],
    [{ environment: environment({ prevent_self_review: true }) }, /Prevent self-review/],
    [{ environment: environment({}, { can_admins_bypass: true }) }, /yöneticiler korumayı atlayabiliyor/], [{ environment: environment({}, { can_admins_bypass: undefined }) }, /yöneticiler/],
    [{ rollback: false }, /^Geri alma adımları yazılmamış: docs\/rollback\.md$/],
  ]) {
    assert.equal(found(patch).length, 1, JSON.stringify(patch));
    assert.match(found(patch)[0], expected);
  }
});

test('the notes come from the changelog', () => {
  const text = '# Changelog\n\n## [Unreleased]\n\n- soon\n\n## [1.3.0] - 2026-12-27\n\n### Added\n\n- mail\n\n```md\n## 1.2.0\n```\n\n## v1.2.0 (old)\r\n- old\n\n## 11.2.0\n- far\n';
  assert.equal(notesOf(text, '1.3.0'), '### Added\n\n- mail\n\n```md\n## 1.2.0\n```');
  assert.equal(notesOf(text, '1.2.0'), '- old');
  // What has no number yet is what comes out now.
  for (const version of ['1.4.0', '2.0', '1.3', '0.1.2']) assert.equal(notesOf(text, version), '- soon', version);
  for (const name of ['Yayınlanmadı', 'Yayımlanmadı', 'unreleased', '[Yayımlanmamış]']) assert.equal(notesOf(`# x\n## ${name}\n- a\n# y`, '1.0.0'), '- a', name);
  assert.equal(notesOf('## 1.3.0-beta.1\n- a\n## 1.3.0.1\n- b', '1.3.0'), null);
  for (const nothing of [null, '', '# Changelog\n', '## Unreleased\n\n## 1.0.0\n- x']) assert.equal(notesOf(nothing, '2.0.0'), null);
});

const LOOKED = { id: 'sec', role: 'security', startedAt: 1, minutes: 3, failed: false, commit: NEW };
const issue = (number, record = {}, more = {}) => item(number, { user: { login: 'me' }, approved: ['requirements', 'design'], ...documents(number), record: { branch: `feature/${number}`, runs: [LOOKED], ...record }, ...more });

/** What readRelease finds when these issues are open and these pull requests are closed. OLD is in the last release, NEW is not. */
const read = (issues, pulls = [], { latest = true } = {}) => {
  const closed = pulls.map(([number, branch, commit]) => ({ number, head: `me:${branch}`, merged_at: commit && 'x', merge_commit_sha: commit ?? 'c'.repeat(40) }));
  const answers = {
    '/commits/heads/master': { sha: NEW }, ...(latest && { '/releases/latest': { tag_name: 'v1.2.3' }, '/commits/tags/v1.2.3': { sha: OLD } }), [`/compare/${NEW}...${OLD}`]: { status: 'behind' },
    ...Object.fromEntries(closed.map((pull) => [`/pulls/${pull.number}`, pull])),
  };
  return readRelease({
    owner: 'me',
    async get(path) { return answers[path] ?? (() => { throw Object.assign(new Error(path), { status: 404 }); })(); },
    async all(path, { head, creator } = {}) { return path === '/pulls' ? closed.filter((pull) => pull.head === head) : path === '/issues' && creator ? issues : []; },
  }, 'master');
};

test('a release holds what was merged since the last one', async () => {
  const issues = [
    issue(10), issue(12), issue(14), issue(16, { branch: null }), issue(18, { type: 'fix', branch: 'fix/20', fixes: { number: 20, pull: 19 } }), issue(22, { fixes: { number: 23, pull: 23 }, earlier: { pull: 23 } }), issue(20, { branch: 'feature/22', earlier: { pull: 25 } }), issue(24, {}, { body: '<!-- agent-workflow:state {} -->' }),
    issue(26, {}, { requirements: documents(26).requirements.replace('[test]', '[elle]') }),
  ];
  const pulls = [[11, 'feature/10', OLD], [13, 'feature/12', NEW], [15, 'feature/14', null], [19, 'feature/18', NEW], [21, 'fix/20', null], [25, 'feature/22', NEW], [23, 'feature/22', OLD], [27, 'feature/26', NEW]];
  const { commit, last, items, unreadable, tests } = await read(issues, pulls);
  assert.deepEqual([commit, last.tag, last.commit, unreadable, tests], [NEW, 'v1.2.3', OLD, [24], { state: 'none' }]);
  assert.deepEqual(items.map(({ number, type, pull, manual }) => [number, type, pull, manual]), [[12, 'feature', 13, []], [18, 'fix', 19, []], [22, 'feature', 25, []], [26, 'feature', 27, ['AC-26-1']]]);
  // Before the first release everything that is merged belongs to it.
  const first = await read(issues, pulls, { latest: false });
  assert.deepEqual([first.last, first.items.map(({ number }) => number)], [null, [10, 12, 18, 22, 26]]);
});

test('only a finished look at this very commit counts for the security role', async () => {
  const looked = async (...runs) => (await read([issue(12, { runs })])).security;
  assert.equal(await looked({ ...LOOKED, commit: OLD }, LOOKED), true);
  for (const wrong of [{ role: 'reviewer' }, { commit: OLD }, { commit: null }, { minutes: null }, { failed: true }]) assert.equal(await looked({ ...LOOKED, ...wrong }), false, JSON.stringify(wrong));
  assert.equal(await looked(), false);
  // One look is enough for everything that comes out together.
  assert.equal((await read([issue(12), issue(14, { runs: [] })])).security, true);
});
const PROTECTED = { protection_rules: [{ type: 'required_reviewers', prevent_self_review: false, reviewers: [{ type: 'User', reviewer: { login: 'me' } }] }], can_admins_bypass: false };

/** Runs the action for version 1.3.0 of the newest commit. Item 12 was merged after 1.2.3, item 10 before it. */
async function run(t, { inputs, env, files = {}, settings = { version: 1 }, repository = {}, tags = {}, runs = [{ status: 'completed', conclusion: 'success', html_url: 'run' }], works = [issue(12), issue(10)], defects = [], environment, makes = NEW, refuse } = {}) {
  const home = folder(t);
  const known = { 'v1.2.3': OLD, ...tags };
  const releases = new Set(Object.keys(known));
  const texts = { '.agentic/config.json': settings && JSON.stringify(settings), 'CHANGELOG.md': '## 1.3.0\n\n- E-posta', ...files };
  const answer = await runAction('actions/release/main.mjs', {
    refuse, inputs: { version: '1.3.0', commit: NEW, ...inputs },
    env: { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/master', GITHUB_ACTOR: 'Me', GITHUB_TRIGGERING_ACTOR: 'me', GITHUB_RUN_ID: '9', GITHUB_STEP_SUMMARY: join(home, 'summary.md'), GITHUB_OUTPUT: join(home, 'output'), ...env },
    answer({ method, path, query, body }) {
      if (method === 'POST' && path === '/releases') {
        if (makes) { known[body.tag_name] = makes; releases.add(body.tag_name); }
        return {};
      }
      if (path.startsWith('/contents/')) return texts[path.slice('/contents/'.length)] ?? undefined;
      if (path.startsWith('/releases/tags/')) return releases.has(path.slice('/releases/tags/'.length)) ? { html_url: `https://github.com/me/app${path}` } : undefined;
      if (path.startsWith('/commits/tags/')) return known[path.slice('/commits/tags/'.length)] && { sha: known[path.slice('/commits/tags/'.length)] };
      if (path === '/issues') return query.creator === 'me' ? works : query.labels === 'defect' ? defects : [];
      if (path === '/pulls') return [{ number: 13, merged_at: 'x', merge_commit_sha: NEW }, { number: 11, merged_at: 'x', merge_commit_sha: OLD }].filter(({ number }) => query.head === `me:feature/${number - 1}`);
      if (path === '/actions/workflows/post-merge.yml/runs') return query.head_sha === NEW ? { workflow_runs: runs } : undefined;
      return {
        '': { private: false, default_branch: 'master', ...repository }, '/releases/latest': { tag_name: 'v1.2.3', html_url: 'x' }, '/commits/heads/master': { sha: NEW },
        [`/compare/${NEW}...${OLD}`]: { status: 'behind' }, '/environments/production': environment,
      }[path];
    },
  });
  const read = (name) => (existsSync(join(home, name)) ? readFileSync(join(home, name), 'utf8') : '');
  return { ...answer, summary: read('summary.md'), outputs: read('output') };
}

test('the action makes the release the user agreed to', async (t) => {
  const { code, writes, outputs, summary, output } = await run(t);
  assert.equal(code, 0, output);
  assert.deepEqual(writes, [['POST', '/releases', { tag_name: 'v1.3.0', target_commitish: NEW, name: 'v1.3.0', body: '- E-posta', generate_release_notes: true, make_latest: 'true' }]]);
  assert.equal(outputs, 'tag=v1.3.0\nproduction=false\nrollback=docs/rollback.md\n');
  assert.match(summary, /v1\.3\.0 çıktı[^]*https/);
  assert.equal((await run(t, { files: { 'CHANGELOG.md': null } })).writes[0][2].body, '');
});

test('the action refuses what the card would refuse', async (t) => {
  for (const [options, expected] of [
    [{ inputs: { commit: OLD } }, /Onaylanan aaaaaaa artık son commit değil/], [{ runs: [] }, /çalışmadı: aw test/], [{ works: [issue(12, { runs: [] })] }, /security rolü/],
    [{ defects: [{ number: 15, title: 'x', body: 'Work item: #12', user: { login: 'me' } }] }, /Açık hata #15/], [{ inputs: { version: '1.2.3' }, tags: { 'v1.2.3': OLD } }, /başka bir commit'te/], [{ inputs: { version: '1.2.0' } }, /Son sürüm v1\.2\.3/],
    [{ settings: { version: 1, release: { enabled: false } } }, /sürüm kapalı/], [{ settings: null }, /config\.json yok/],
    // Only the user starts it, and only from the branch whose workflow file is protected.
    [{ env: { GITHUB_ACTOR: 'other' } }, /yalnızca deponun sahibi/], [{ env: { GITHUB_TRIGGERING_ACTOR: 'other' } }, /yalnızca deponun sahibi/], [{ env: { GITHUB_EVENT_NAME: 'push' } }, /elle başlatılan/], [{ env: { GITHUB_REF: 'refs/heads/x' } }, /yalnızca master dalında/],
    [{ inputs: { version: '1.3.0/../x' } }, /geçersiz/], [{ inputs: { commit: 'master' } }, /geçersiz/],
  ]) {
    const { code, writes, outputs, summary, output } = await run(t, options);
    assert.equal(code, 1, `${expected} ${output}`);
    assert.deepEqual([writes, outputs], [[], '']);
    assert.match(output, new RegExp(`::error::${/geçersiz/.test(expected) ? '' : 'v1'}[^]*çıkmadı: `));
    assert.match(summary, expected);
  }
  // Settings that are wrong and a GitHub that does not answer stop it as well.
  for (const options of [{ settings: { version: 1, release: { enabled: 'yes' } } }, { refuse: [{ on: 'GET /commits/heads/master', status: 403 }] }, { refuse: [{ on: 'GET /commits/tags/v1.3.0', status: 403 }] }]) {
    const { code, writes } = await run(t, options);
    assert.deepEqual([code, writes], [1, []]);
  }
});

test('a release that exists is not made again', async (t) => {
  // The tests of a later commit and an open defect say nothing about what is out already.
  const { code, writes, outputs, summary } = await run(t, { tags: { 'v1.3.0': NEW }, runs: [], defects: [{ number: 15, title: 'x', body: '', user: { login: 'me' } }] });
  assert.deepEqual([code, writes, outputs], [0, [], 'tag=v1.3.0\nproduction=false\nrollback=docs/rollback.md\n']);
  assert.match(summary, /v1\.3\.0 zaten çıkmıştı/);
  const other = await run(t, { tags: { 'v1.3.0': OLD } });
  assert.deepEqual([other.code, other.writes], [1, []]);
  assert.match(other.summary, /v1\.3\.0 etiketi zaten var ve başka bir commit'te: aaaa/);
  // GitHub took the request, but there is nothing to see, or somebody has made the tag elsewhere at the same moment.
  for (const makes of [null, OLD]) {
    const lost = await run(t, { makes });
    assert.deepEqual([lost.code, lost.outputs], [1, '']);
    assert.match(lost.output, /göstermiyor/);
  }
});

test('the action lets nothing go to production without its protection', async (t) => {
  const settings = { version: 1, release: { production: true } };
  const files = { 'docs/rollback.md': 'Önceki sürümü yeniden yayınla.' };
  const good = await run(t, { settings, files, environment: PROTECTED });
  assert.deepEqual([good.code, good.outputs], [0, 'tag=v1.3.0\nproduction=true\nrollback=docs/rollback.md\n'], good.output);
  assert.match(good.summary, /senin onayını bekler: https:\/\/github\.com\/me\/app\/actions\/runs\/9/);
  for (const [options, expected] of [
    [{ files }, /"production" adlı ortam yok/], [{ files, environment: { ...PROTECTED, can_admins_bypass: true } }, /atlayabiliyor/], [{ environment: PROTECTED }, /Geri alma adımları/], [{ environment: PROTECTED, files: { 'docs/rollback.md': ' \n' } }, /Geri alma adımları/],
    [{ files, environment: PROTECTED, repository: { private: true } }, /Depo özel/],
    // The protection may have been taken away since the release came out.
    [{ files, tags: { 'v1.3.0': NEW } }, /"production" adlı ortam yok/],
  ]) {
    const { code, writes, outputs, summary } = await run(t, { settings, ...options });
    assert.deepEqual([code, writes, outputs], [1, [], '']);
    assert.match(summary, expected);
  }
  // Without production nobody looks for the environment.
  assert.equal((await run(t, { refuse: [{ on: 'GET /environments/production', status: 403 }] })).code, 0);
});
