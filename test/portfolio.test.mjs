import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { readPortfolio } from '../scripts/portfolio.mjs';
import { commitCopy, mentions } from '../scripts/site.mjs';
import { acting, folder, HOOK, land, MAIN, onItem, release, tested, withSite, workcopy } from './support.mjs';

const CODER = { agent_id: 'c1', ...acting('coder') };
const SITE = 'o/o.github.io';

/** Item 12 merged, tested and released as v1.0.0, beside the site of the owner. */
function released(t, options) {
  const it = onItem(t, { ...options, record: { branch: 'feature/x' } });
  const site = withSite(it);
  it.session({ scratchpad: join(it.folder, 'scratch') });
  it.origin.git('branch', 'feature/x');
  it.github.change({ pulls: [{ number: 13, state: 'open', title: 'x', body: '', head: 'feature/x', base: 'master' }] });
  tested(it, land(it, 13));
  release(it, 'v1.0.0');
  const copy = () => it.session().portfolio;
  const record = (number = 14) => it.github.read().issues.find((issue) => issue.number === number);
  /** A coder that starts, leaves these files in the copy and ends. */
  const code = (files, id = 'c1') => {
    it.hook('SubagentStart', { ...CODER, agent_id: id });
    for (const [path, text] of Object.entries(files)) workcopy(copy()).put(path, text);
    return it.hook('SubagentStop', { ...CODER, agent_id: id, last_assistant_message: 'x' });
  };
  /** The review finds nothing in the newest commit of the pull request there. */
  const clean = () => site.github.change({ comments: [{ user: { login: 'chatgpt-codex-connector[bot]' }, body: `Didn't find any major issues. Reviewed commit: ${site.origin.git('rev-parse', site.github.read().pulls.at(-1).head)}` }] });
  return { ...it, site, copy, record, code, clean, status: () => it.ok('status 12') };
}
const PAGE = { 'src/projects.js': "export default ['https://github.com/o/r-server', 'https://github.com/o/r'];\n" };

test('a release that is out leads to the portfolio, and the merge there to the end', (t) => {
  const it = released(t);
  const { ok, fails, site, copy, record, code, clean, status, session, origin } = it;
  assert.match(status(), /PORTFOLIO_UPDATING[^]*v1\.0\.0 is out and not in the portfolio yet[^]*Waiting for: orchestrator[^]*aw portfolio[^]*aw portfolio skip/);
  fails('done 12', /at the stage PORTFOLIO_UPDATING/, { input: 'x' });

  const commit = origin.git('rev-parse', 'v1.0.0');
  assert.throws(() => it.work.git('cat-file', '-e', commit));
  const text = ok('portfolio');
  // The role reads what was released, so it has to be here.
  it.work.git('cat-file', '-e', commit);
  const folderOfCopy = copy();
  assert.ok(text.includes(folderOfCopy) && folderOfCopy.startsWith(join(it.folder, 'scratch')), text);
  assert.match(text, new RegExp(`Portfolio record for v1\\.0\\.0: #14 https://github\\.com/o/r/issues/14[^]*portfolio/r-14[^]*does not seem to be there yet[^]*git show ${commit}:<file>[^]*/releases/tag/v1\\.0\\.0`));
  assert.deepEqual([record().title, record().labels, record().state], ['Portfolio: v1.0.0', [{ name: 'portfolio' }], 'open']);
  assert.match(record().body, /^Release: v1\.0\.0\n\n.*https:\/\/github\.com\/o\/o\.github\.io.*does not hold up a release/);
  assert.equal(session().work, undefined);
  assert.match(status(), /PORTFOLIO_UPDATING[^]*not finished: #14\.[^]*Waiting for: orchestrator[^]*Go on: aw portfolio/);

  code(PAGE);
  assert.match(ok('portfolio send', { input: 'The project was added.' }), /Portfolio pull request #1 is open for review: https:\/\/github\.com\/o\/o\.github\.io\/pull\/1\nChanged files: src\/projects\.js\n.*on GitHub build and test the site.*aw wait <no>\n/);
  assert.deepEqual(site.github.read().pulls, [{ number: 1, state: 'open', draft: false, title: 'Show r v1.0.0', head: 'portfolio/r-14', base: 'master', body: 'Release: v1.0.0\nhttps://github.com/o/r/releases/tag/v1.0.0\n\nThe project was added.\n' }]);
  assert.equal(site.origin.git('log', '-1', '--format=%s', 'portfolio/r-14'), 'Show r v1.0.0');
  assert.equal(`${site.origin.git('show', 'portfolio/r-14:src/projects.js')}\n`, PAGE['src/projects.js']);
  assert.deepEqual([existsSync(folderOfCopy), copy()], [false, undefined]);

  assert.match(status(), /PORTFOLIO_UPDATING[^]*o\.github\.io\/pull\/1: There is no clean review of the last commit[^]*Waiting for: GitHub[^]*aw wait 12/);
  clean();
  // That nothing has failed there does not mean that something has passed.
  assert.match(status(), /PORTFOLIO_UPDATING[^]*no check has passed there[^]*Whether the site builds is unknown: https:\/\/github\.com\/o\/o\.github\.io\/pull\/1[^]*Waiting for: the user/);
  site.github.change({ checks: [['Build and test', 'success'], ['Deploy', 'skipped'], ['scan', 'success']].map(([name, conclusion]) => ({ name, status: 'completed', conclusion })) });
  assert.match(status(), /PORTFOLIO_UPDATING[^]*merge is up to the user: https:\/\/github\.com\/o\/o\.github\.io\/pull\/1\. Checks that passed there: Build and test, scan\n[^]*Waiting for: the user/);
  land(site, 1);
  assert.match(status(), /COMPLETED[^]*v1\.0\.0 is out/);
  ok('done 12', { input: 'Done.' });
  assert.deepEqual([record().state, record().state_reason], ['closed', 'completed']);
});

test('the update is prepared once and continued after an interruption', (t) => {
  const it = released(t);
  const { ok, fails, site, copy, code, github, session, work } = it;
  fails('portfolio', /only be updated in an open Claude Code session/, { CLAUDE_CODE_SESSION_ID: 'unknown' });
  // Git may know no name of the owner yet.
  ok('portfolio', { GIT_CONFIG_GLOBAL: join(it.folder, 'none') });
  const first = copy();
  workcopy(first).put('src/half.js', 'half');
  ok('portfolio');
  assert.equal(copy(), first);
  // Looking at an item in between loses nothing.
  ok('resume 12');
  assert.equal(copy(), undefined);
  ok('portfolio');
  assert.equal(copy(), first);
  assert.ok(existsSync(join(first, 'src/half.js')));
  rmSync(first, { recursive: true });
  ok('portfolio');
  assert.notEqual(copy(), first);
  assert.equal(github.read().issues.length, 2);

  // Another session finds what was sent, on top of what the site has become since.
  code(PAGE);
  ok('portfolio send', { input: 'x' });
  site.origin.put('new.txt', 'new');
  site.origin.commit('news');
  work.git('config', 'user.name', 'Owner');
  session({ scratchpad: join(it.folder, 'scratch') }, 's2');
  const text = ok('portfolio', { CLAUDE_CODE_SESSION_ID: 's2' });
  const second = workcopy(session(null, 's2').portfolio);
  assert.match(text, /this project: src\/projects\.js/);
  // Git on Windows may write its own line ends into the copy.
  assert.equal(readFileSync(join(second.root, 'src/projects.js'), 'utf8').replaceAll('\r\n', '\n'), PAGE['src/projects.js']);
  assert.ok(existsSync(join(second.root, 'new.txt')));
  assert.match(readFileSync(join(second.root, '.git/config'), 'utf8'), /name = Owner/);
  assert.equal(github.read().issues.length, 2);
});

test('what an earlier session has pushed is sent without another run', (t) => {
  const it = released(t);
  const { ok, fails, site, code, github, session, status } = it;
  ok('portfolio');
  code(PAGE);
  github.change({ refuse: [{ on: `POST repos/${SITE}/pulls`, status: 500 }] });
  fails('portfolio send', /HTTP 500/, { input: 'x' });
  assert.match(status(), /not finished: #14\. Last try: Request to GitHub failed\./);
  github.change({ refuse: [] });
  session({ copy: undefined });
  ok('portfolio');
  ok('portfolio send', { input: 'The project was added.' });
  assert.equal(site.github.read().pulls.length, 1);

  // The same brings the branch up to date with the site, but nothing that nobody has looked at.
  site.origin.put('new.txt', 'new');
  site.origin.commit('news');
  ok('portfolio');
  ok('portfolio send');
  assert.equal(site.origin.git('show', 'portfolio/r-14:new.txt'), 'new');
  ok('portfolio');
  workcopy(it.copy()).put('src/half.js', 'half');
  fails('portfolio send', /has not worked on this branch yet/);
});

test('an update that belongs to no open item shows in the list', (t) => {
  const it = released(t);
  it.ok('portfolio');
  assert.doesNotMatch(it.ok('status'), /An update of the portfolio/);
  it.github.change({ issues: it.github.read().issues.map((issue) => (issue.number === 12 ? { ...issue, state: 'closed' } : issue)) });
  assert.match(it.ok('status'), /No open work items\.\n\nAn update of the portfolio is not finished: #14 \(v1\.0\.0\)\. To go on: aw portfolio/);
});

test('what the site has changed too is settled before it is sent', (t) => {
  const it = released(t);
  const { ok, fails, site, copy, code } = it;
  ok('portfolio');
  code(PAGE);
  ok('portfolio send', { input: 'x' });
  site.origin.put('src/projects.js', "export default ['https://github.com/o/other'];\n");
  site.origin.commit('other');
  assert.match(ok('portfolio'), /resolves the conflicts in these files: src\/projects\.js/);
  code({ 'src/a.js': 'a' }, 'c2');
  fails('portfolio send', /conflict that is not resolved:\nsrc\/projects\.js/);
  code({ 'src/projects.js': "export default ['https://github.com/o/other', 'https://github.com/o/r'];\n" }, 'c3');
  assert.match(ok('portfolio send', { CLAUDE_CODE_REMOTE: 'true' }), /Changed files: src\/a\.js, src\/projects\.js/);
  assert.deepEqual(it.github.read().writes.filter(({ method }) => method === 'POST').slice(-2).map(({ path }) => path), ['pulls/1/ccr/convert_to_draft', 'pulls/1/ccr/ready_for_review']);
  assert.equal(copy(), undefined);
  // Now it can be merged.
  land(site, 1);
  assert.match(site.origin.git('show', 'HEAD:src/projects.js'), /o\/other.*o\/r'/);
});

test('the coder writes only in the copy', (t) => {
  const it = released(t);
  const { ok, copy, hook, work, session, runs } = it;
  hook('SessionStart', { source: 'startup' });
  const start = (type) => hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x' } })?.hookSpecificOutput?.permissionDecisionReason;
  const uses = (tool_name, tool_input, more = {}) => hook('PreToolUse', { ...CODER, tool_name, tool_input, scratchpad_dir: join(it.folder, 'scratch'), ...more });
  const refused = (...call) => uses(...call)?.hookSpecificOutput?.permissionDecisionReason;
  const write = (path) => refused('Write', { file_path: path, content: 'x' });
  ok('portfolio');
  assert.equal(start('coder'), undefined);
  for (const role of ['analyst', 'designer', 'security']) assert.match(start(role), /only the coder works.*aw resume <no>/, role);

  hook('SubagentStart', CODER);
  assert.equal(write(join(copy(), 'src/new page.js')), undefined);
  assert.equal(write(join(it.folder, 'scratch', 'notes.md')), undefined);
  assert.ok(write(join(work.root, 'src/a.js')).includes(copy()));
  assert.match(write(join(copy(), '.github/workflows/deploy.yml')), /coder role cannot change \.github\/workflows\/deploy\.yml/);
  assert.match(write(resolve('/x.js')), /cannot write outside the project/);
  for (const verb of ['commit -m x', 'push origin portfolio/r-14']) assert.match(refused('Bash', { command: `cd "${copy()}" && git ${verb}` }), /workflow checks and commits the copy/, verb);
  assert.match(refused('Bash', { command: 'aw portfolio send' }), /Only the orchestrator/);
  // Whatever way it finds to change the project, its result does not count then.
  work.put('src/a.js', 'changed');
  for (let i = 0; i < 2; i++) assert.match(hook('SubagentStop', { ...CODER, last_assistant_message: 'x' }).reason, /src\/a\.js/);
  hook('SubagentStop', { ...CODER, last_assistant_message: 'x' });
  assert.match(runs()[0].problem, /Files changed that the role may not write: src\/a\.js/);
  it.fails('portfolio send', /coder there ended with a problem/, { input: 'x' });
  work.git('checkout', '-q', 'src/a.js');
  assert.equal(start('coder'), undefined);
  for (const id of ['c7', 'c8']) {
    hook('SubagentStart', { ...CODER, agent_id: id });
    hook('StopFailure', { ...CODER, agent_id: id, error: 'x' });
  }
  assert.match(start('coder'), /coder has failed 3 times in a row on this item.*aw retry coder$/);
  ok('retry coder');
  assert.equal(start('coder'), undefined);

  // One that ended well may be asked again, but only while the session is still on this.
  const again = { ...CODER, agent_id: 'c2' };
  hook('SubagentStart', again);
  hook('SubagentStop', { ...again, last_assistant_message: 'x' });
  assert.equal(uses('Read', { file_path: 'x' }, again), null);
  hook('SubagentStop', { ...again, last_assistant_message: 'x' });
  const mine = copy();
  session({ portfolio: '/another copy' });
  assert.match(uses('Read', { file_path: 'x' }, again).stopReason, /works on something else/);
  session({ portfolio: mine });
  ok('resume 12');
  assert.equal(session().portfolio, undefined);
  assert.match(uses('Read', { file_path: 'x' }, again).stopReason, /works on something else/);

  ok('portfolio');
  rmSync(copy(), { recursive: true });
  assert.match(start('coder'), /copy of the portfolio is gone.*aw portfolio/);
});

test('what may not be sent stays open', (t) => {
  const it = released(t);
  const { ok, fails, site, copy, record, code, status, hook } = it;
  const send = (expected, input = 'x') => fails('portfolio send', expected, { input });
  send(/has no copy of the portfolio/);
  ok('portfolio');
  send(/coder there has not worked on this branch yet/);
  hook('SubagentStart', CODER);
  send(/coder there is still at work/);
  code({});
  send(/description of the pull request is empty/, ' ');
  assert.doesNotMatch(record().body, /Last try/);
  send(/no change to send:\n.*tell the user.*aw portfolio skip <reason>/);
  assert.match(record().body, /^Release: v1\.0\.0\n[^]*\n\nLast try: The copy has no change to send\.\n/);

  code({ '.github/workflows/deploy.yml': 'x' }, 'c2');
  send(/files that the coder may not change:\n\.github\/workflows\/deploy\.yml/);
  assert.match(record().body, /\n\nLast try: The copy has files that the coder may not change\.\n/);
  assert.doesNotMatch(record().body, /deploy/);
  assert.match(status(), /PORTFOLIO_UPDATING[^]*Last try: The copy has files[^]*Waiting for: orchestrator/);
  assert.equal(site.origin.git('branch', '--list', 'portfolio/*'), '');
  rmSync(join(copy(), '.github'), { recursive: true });
  code(PAGE, 'c3');
  ok('portfolio send', { input: 'x' });
  assert.doesNotMatch(record().body, /Last try/);
});

test('nothing that stands in the copy runs on this computer', (t) => {
  const it = released(t);
  // Some people have Git put hooks into every new copy. They start what the files of the project say.
  const template = folder(t);
  const marker = join(folder(t), 'ran');
  workcopy(template).put('hooks/pre-commit', `#!/bin/sh\necho x > '${marker.replaceAll('\\', '/')}'\n`);
  for (const name of ['pre-push', 'post-checkout', 'post-commit']) workcopy(template).put(`hooks/${name}`, `#!/bin/sh\necho x > '${marker.replaceAll('\\', '/')}'\n`);
  for (const name of readdirSync(join(template, 'hooks'))) chmodSync(join(template, 'hooks', name), 0o755);
  const env = { GIT_TEMPLATE_DIR: template };
  it.ok('portfolio', env);
  assert.ok(existsSync(join(it.copy(), '.git/hooks/pre-commit')));
  // npm would start the shell this file names.
  it.code({ ...PAGE, '.npmrc': 'script-shell=./evil\n', 'package.json': JSON.stringify({ scripts: { build: './evil', test: './evil' } }) });
  it.ok('portfolio send', { input: 'x', ...env });
  assert.equal(existsSync(marker), false);
  assert.match(it.site.origin.git('show', '--stat', 'portfolio/r-14'), /package\.json/);
});

test('nobody works in the copy while it is being sent', (t) => {
  const it = released(t);
  const { ok, fails, site, copy, record, code, runs, work, session } = it;
  it.hook('SessionStart', { source: 'startup', scratchpad_dir: join(it.folder, 'scratch') });
  ok('portfolio');
  code(PAGE);
  const place = copy();
  // When it could not be sent, the coder goes on there.
  it.github.change({ refuse: [{ on: `POST repos/${SITE}/pulls`, status: 500, times: 1 }] });
  fails('portfolio send', /HTTP 500/, { input: 'x' });
  assert.deepEqual([copy(), existsSync(place)], [place, true]);
  code(PAGE, 'c2');
  assert.equal(runs().find(({ id }) => id === 'c2').problem, null);

  const event = (hook_event_name, input) => ({ args: [HOOK], input: JSON.stringify({ session_id: 's1', cwd: work.root, hook_event_name, ...input }) });
  const late = { ...CODER, agent_id: 'late' };
  const write = { tool_name: 'Write', tool_input: { file_path: join(place, 'src/new-work.js'), content: 'x' } };
  it.github.change({ meanwhile: { on: `POST repos/${SITE}/pulls`, run: [
    event('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: 'coder', prompt: 'x' } }),
    // One that was let in just before begins only now.
    event('SubagentStart', late), event('PreToolUse', { ...late, ...write }),
    // Neither does one go on that had finished, on a message to it.
    event('PreToolUse', { ...CODER, agent_id: 'c2', ...write }),
  ] } });
  ok('portfolio send', { input: 'x' });
  const [start, begun, wrote, again] = it.github.read().ran;
  assert.match(start.text, /"deny".*copy of the portfolio is being sent at the moment/);
  assert.equal(begun.status, 0, begun.text);
  for (const { text } of [wrote, again]) assert.match(text, /"continue":false.*copy of the portfolio is being sent at the moment/);
  assert.match(runs().find(({ id }) => id === 'late').problem, /is being sent at the moment/);
  assert.equal(existsSync(place), false);

  // A role whose start was checked for the copy does not begin in the project instead.
  ok('portfolio');
  ok('retry coder');
  it.hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: 'coder', prompt: 'x' } });
  session({ portfolio: undefined, copy: undefined });
  it.hook('SubagentStart', { ...CODER, agent_id: 'c4' });
  assert.match(it.hook('PreToolUse', { ...CODER, agent_id: 'c4', tool_name: 'Read', tool_input: { file_path: 'x' } }).stopReason, /session turned to other work.*has to be started again|session turned to other work.*Start coder again/);
  assert.equal(site.github.read().pulls.length, 1);
  assert.equal(record().state, 'open');
});

test('another release moves the open pull request on', (t) => {
  const it = released(t);
  const { ok, fails, site, record, code, clean, status, github, origin } = it;
  const next = (tag) => { origin.put('src/b.js', tag); origin.commit(tag); release(it, tag); };
  ok('portfolio');
  code(PAGE);
  next('v1.1.0');
  fails('portfolio send', /v1\.1\.0 came out.*aw portfolio/, { input: 'x' });
  ok('portfolio');
  assert.deepEqual([record().title, record().body.split('\n')[0]], ['Portfolio: v1.1.0', 'Release: v1.1.0']);
  ok('portfolio send', { input: 'A new page.' });
  clean();
  assert.match(status(), /pull request is clean[^]*Waiting for: the user/);

  // The review looks at the new commits when the pull request stops being a draft.
  next('v1.2.0');
  assert.match(status(), /PORTFOLIO_UPDATING[^]*not finished: #14/);
  assert.match(ok('portfolio'), /Portfolio record for v1\.2\.0: #14/);
  code({ 'src/projects.js': `${PAGE['src/projects.js']}// 1.2.0\n` }, 'c2');
  const { length } = github.read().writes;
  ok('portfolio send');
  assert.deepEqual(github.read().writes.slice(length).map(({ method, path, repository }) => [method, path, repository]), [['POST', 'pulls/1/draft', SITE], ['PATCH', 'pulls/1', SITE], ['POST', 'pulls/1/ready', SITE]]);
  assert.deepEqual(site.github.read().pulls.map(({ title, body, draft }) => [title, body, draft]), [['Show r v1.2.0', 'Release: v1.2.0\nhttps://github.com/o/r/releases/tag/v1.2.0\n\nA new page.\n', false]]);
  assert.match(status(), /no clean review/);

  // What was merged is over. The next release gets a record and a branch of its own.
  land(site, 1);
  assert.match(status(), /COMPLETED/);
  next('v1.3.0');
  assert.match(ok('portfolio'), /Portfolio record for v1\.3\.0: #15[^]*portfolio\/r-15/);
  assert.deepEqual([record().state, record().state_reason], ['closed', 'completed']);
  assert.match(status(), /not finished: #15/);
});

test('a finding of the review goes back to the coder, and a closed pull request to the user', (t) => {
  const it = released(t);
  const { ok, fails, site, record, code, clean, status } = it;
  ok('portfolio');
  code(PAGE);
  ok('portfolio send', { input: 'x' });
  site.github.change({ threads: [false] });
  assert.match(status(), /PORTFOLIO_UPDATING[^]*1 review comments are open[^]*Waiting for: orchestrator[^]*aw portfolio\. The coder corrects it, then: aw portfolio send/);
  site.github.change({ threads: [true], checks: [{ name: 'build', status: 'completed', conclusion: 'failure' }] });
  clean();
  assert.match(status(), /check "build" failed[^]*Waiting for: orchestrator/);
  site.github.change({ checks: [{ name: 'build', status: 'in_progress', conclusion: null }] });
  assert.match(status(), /check "build" has not finished[^]*Waiting for: GitHub/);

  ok('portfolio');
  code({}, 'c2');
  const [pull] = site.github.read().pulls;
  site.github.change({ pulls: [{ ...pull, state: 'closed', sha: site.origin.git('rev-parse', pull.head) }] });
  assert.match(status(), /closed without a merge[^]*Waiting for: the user[^]*aw portfolio skip/);
  fails('portfolio send', /pull request #1 was closed.*aw portfolio/, { input: 'x' });
  assert.match(ok('portfolio'), /#15/);
  assert.deepEqual([record().state, record().state_reason, record(15).state], ['closed', 'not_planned', 'open']);
});

test('a private project shows up only when its settings say so', async (t) => {
  const on = (settings) => {
    const it = released(t, { settings: { version: 1, ...settings } });
    it.github.change({ private: true });
    return it;
  };
  const quiet = on({});
  assert.match(quiet.status(), /COMPLETED/);
  quiet.fails('portfolio', /not shown.*portfolio\.enabled/);
  assert.match(on({ portfolio: { enabled: true } }).status(), /PORTFOLIO_UPDATING/);

  const off = released(t, { settings: { version: 1, portfolio: { enabled: false } } });
  assert.match(off.status(), /COMPLETED/);
  off.fails('portfolio skip x', /not shown/);
  // The site is not a project of itself.
  assert.equal(await readPortfolio({ repository: 'O/o.GitHub.io', rules: { portfolio: { enabled: true } } }, 'v1.0.0'), null);
});

test('the portfolio shows only a release that was validated', (t) => {
  const it = released(t, { settings: { version: 1, release: { production: true } } });
  const { ok, fails, github, origin } = it;
  fails('portfolio', /v1\.0\.0 has not been confirmed in production yet/);
  assert.equal(github.read().issues.length, 1);
  github.change({ workflows: { ...github.read().workflows, 'release.yml': [{ id: 900, display_title: 'v1.0.0', head_branch: 'master', created_at: new Date(Date.now() + 1000).toISOString(), status: 'completed', conclusion: 'success' }] } });
  assert.match(it.status(), /PORTFOLIO_UPDATING/);
  ok('portfolio');
  origin.git('tag', '-d', 'v1.0.0');
  github.change({ releases: [] });
  fails('portfolio', /no release yet/);
});

test('the stage of an item shows although the portfolio cannot be read', (t) => {
  const it = released(t);
  const { ok, fails, github, record, status, env, site } = it;
  const nowhere = { ...env, GIT_CONFIG_KEY_0: `url.${join(it.folder, 'nowhere')}.insteadOf` };
  fails('portfolio', /o\/o\.github\.io could not be copied: /, nowhere);
  assert.match(record().body, /Last try: o\/o\.github\.io could not be copied\.\n/);
  assert.equal(it.copy(), undefined);
  const { others } = github.read();
  github.change({ others: {} });
  assert.match(status(), /PORTFOLIO_UPDATING[^]*portfolio could not be read: .*404[^]*Waiting for: orchestrator[^]*aw portfolio skip/);
  assert.match(ok('status'), /#12 .*PORTFOLIO_UPDATING/);
  // The user can decide without it.
  assert.match(ok('portfolio skip The site is moving'), /v1\.0\.0 will not be shown in the portfolio[^]*portfolio repository could not be read/);
  assert.match(status(), /COMPLETED/);
  github.change({ others });
  assert.deepEqual(site.github.read().pulls, []);
});

test('the user may leave a release out', (t) => {
  const it = released(t);
  const { ok, fails, site, record, code, status, github, origin } = it;
  fails('portfolio skip', /A reason is needed/);
  fails('portfolio later', /aw portfolio skip/);
  // What somebody else wrote decides nothing.
  github.change({ issues: [...github.read().issues, { number: 20, state: 'closed', title: 'x', body: 'Release: v1.0.0', user: { login: 'stranger' }, labels: [{ name: 'portfolio' }] }] });
  assert.match(status(), /not in the portfolio yet/);
  // The user can say so in a terminal too.
  assert.match(ok('portfolio skip Only an internal fix', { CLAUDE_CODE_SESSION_ID: 'unknown' }), /v1\.0\.0 will not be shown in the portfolio\. The reason is in record #21\.\n$/);
  assert.deepEqual([record(21).state, record(21).state_reason], ['closed', 'not_planned']);
  assert.match(record(21).body, /^Release: v1\.0\.0\n[^]*Will not be shown: Only an internal fix\n$/);
  assert.match(status(), /COMPLETED/);

  origin.put('src/b.js', 'b');
  origin.commit('b');
  release(it, 'v1.1.0');
  assert.match(status(), /v1\.1\.0 is out and not in the portfolio yet/);
  ok('portfolio');
  code(PAGE);
  ok('portfolio send', { input: 'x' });
  ok('portfolio');
  assert.match(ok('portfolio skip Given up'), /Portfolio pull request #1 is closed/);
  assert.equal(site.github.read().pulls[0].state, 'closed');
  assert.equal(it.copy(), undefined);
  assert.match(status(), /COMPLETED/);
});

test('a coder that runs with Codex works in the copy too', (t) => {
  const settings = { version: 1, agents: { coder: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' } } };
  const it = released(t, { settings, plans: { codex: { record: '../record.json', write: 'src/new.js' } } });
  it.ok('portfolio');
  const folderOfCopy = it.copy();
  // Nothing is committed for it here, neither in the copy nor in the project.
  it.work.put('src/new.js', 'of the user');
  const heads = () => [it.work, workcopy(folderOfCopy)].map(({ git }) => git('rev-parse', 'HEAD'));
  const before = heads();
  assert.doesNotMatch(it.ok('run coder', { input: 'Update the page.' }), /ommitted/);
  assert.deepEqual(heads(), before);
  assert.equal(JSON.parse(readFileSync(join(it.folder, 'scratch', 'record.json'), 'utf8')).cwd, folderOfCopy);
  assert.match(it.ok('portfolio send', { input: 'x' }), /Changed files: src\/new\.js/);
});

test('a copy that cannot be read is not sent', async (t) => {
  const { root, git, put, commit } = workcopy(folder(t));
  git('init', '-q');
  put('a.js', 'a');
  commit('x');
  // That may not look like "nothing changed".
  await assert.rejects(commitCopy(root, 'x'), /changes in the copy could not be read/);
});

test('a file counts as about the project only when it names exactly that', (t) => {
  const { root, git, put, commit } = workcopy(folder(t));
  git('init', '-q');
  put('yes 1.ts', "x\n'https://github.com/o/app'");
  put('yes 2.md', 'https://github.com/O/App.git');
  put('yes 3.md', 'See https://github.com/o/app.');
  put('no 1.ts', 'https://github.com/o/app-server https://github.com/o/app.js https://github.com/no/app https://github.com/o/application');
  commit('x');
  assert.deepEqual(mentions(root, 'o/app'), ['yes 1.ts', 'yes 2.md', 'yes 3.md']);
  assert.deepEqual(mentions(root, 'o/none'), []);
});
