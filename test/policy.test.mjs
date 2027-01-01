import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve, withValue } from '../scripts/config.mjs';
import { allowed } from '../scripts/globs.mjs';
import { checkChanges, checkCommand, checkRun, checkSpawn, checkStart, checkTool, checkWrite, guardsOf, limitsOf, settingsFor, writtenFiles } from '../scripts/policy.mjs';

const settings = (...values) => resolve({ project: values.reduce((p, [path, value]) => withValue(p, path, value), { version: 1 }), environment: 'local' });
/** The main session of most tests is Claude Code, whatever the defaults say. */
const IN_CLAUDE = ['agents.orchestrator', { provider: 'anthropic', model: 'claude-opus-5-6', effort: 'max' }];
const { config } = settings(IN_CLAUDE);
const MINUTE = 60_000;
/** The model and the effort the settings want for a role. */
const of = (role) => ({ model: config.agents[role].model, effort: config.agents[role].effort });

test('write rules: the last match counts and letter case does not', () => {
  const rules = ['**', '!.github/**', '!AGENTS.md', '!**/acceptance/**'];
  for (const path of ['a.js', 'src/x/a.js', 'github/a', 'acceptance.md']) assert.equal(allowed(rules, path), true, path);
  for (const path of ['.github/workflows/ci.yml', '.GitHub/x', 'AGENTS.md', 'pkg/agents.md', 'acceptance/a.js', 'x/acceptance/y/a.js']) assert.equal(allowed(rules, path), false, path);
  assert.equal(allowed(['docs/**', '*.md'], 'src/docs/a.js'), false);
  assert.equal(allowed(['docs/**', '*.md'], 'src/deep/a.md'), true);
  assert.equal(allowed(['work/*/design.md'], 'work/12/design.md'), true);
  assert.equal(allowed(['work/*/design.md'], 'work/1/2/design.md'), false);
  assert.equal(allowed([], 'a.js'), false);
});

/** A work item that is ready for every role. */
const WORK = { number: 12, open: true, blocked: null, approvals: { requirements: true, design: true }, differs: [], branch: 'feature/x', current: 'feature/x', failures: {} };
const spawn = (change = {}) => checkSpawn({
  config, errors: [], call: { subagent_type: 'analyst', prompt: 'x' }, caller: { model: 'claude-opus-5-6[1m]', effort: 'max', chosen: true },
  runs: [], root: '/p', now: 0, work: WORK, ...change,
});

test('starts a registered role from the main session', () => {
  for (const role of ['analyst', 'designer', 'coder', 'tester', 'security', 'devops']) assert.equal(spawn({ call: { subagent_type: role } }), null, role);
});

test('refuses to start anything that would not run as configured', () => {
  const refuses = (change, text) => { const r = spawn(change); assert.equal(r?.decision, 'deny', text); assert.match(r.reason, new RegExp(text)); };
  refuses({ errors: ['agents.coder.effort: wrong'] }, 'agents\\.coder\\.effort');
  refuses({ caller: { agent: 'coder', model: 'claude-opus-5-6', effort: 'high' } }, 'cannot start another agent');
  refuses({ call: { subagent_type: 'general-purpose' } }, 'general-purpose');
  refuses({ call: { prompt: 'x' } }, 'registered');
  refuses({ call: { subagent_type: 'refactor' } }, 'role is off');
  refuses({ call: { subagent_type: 'orchestrator' } }, 'is the main session');
  refuses({ call: { subagent_type: 'documentation' } }, 'aw run documentation');
  for (const key of ['model', 'effort', 'isolation']) refuses({ call: { subagent_type: 'coder', [key]: 'x' } }, key);
  refuses({ caller: { model: 'claude-sonnet-5-6', effort: 'max', chosen: true } }, '/model claude-opus-5-6');
  refuses({ caller: { model: 'claude-opus-5-6', effort: 'xhigh', chosen: true } }, '/effort max');
  refuses({ caller: { effort: 'max', chosen: true } }, '2\\.1\\.345');
  refuses({ caller: { model: 'claude-opus-5-6', effort: 'max' } }, 'not said yet.*agent-workflow:orchestrate');
});

test('read-only helpers of Claude Code may run whatever the settings say', () => {
  for (const type of ['Explore', 'Plan', 'web-fetch', 'claude-code-guide']) assert.equal(spawn({ errors: ['x'], caller: { model: 'claude-sonnet-5-6', effort: 'low' }, call: { subagent_type: type } }), null, type);
});

test('a role starts only on an open work item with the approvals, the text and the branch it needs', () => {
  const reason = (role, change) => spawn({ call: { subagent_type: role }, work: change && { ...WORK, ...change } })?.reason ?? null;
  assert.match(reason('coder', null), /aw new/);
  assert.match(reason('analyst', null), /aw new/);
  // A role without any approval needs no item.
  assert.equal(spawn({ config: settings(IN_CLAUDE, ['agents.security.approval', []]).config, call: { subagent_type: 'security' }, work: null }), null);
  assert.match(reason('coder', { problem: 'HTTP 500' }), /cannot be read.*HTTP 500/);
  assert.match(reason('coder', { open: false }), /is closed/);
  assert.match(reason('coder', { blocked: 'No login for Codex.' }), /on hold: No login for Codex\..*aw block 12/);

  // The analyst writes the text that gets approved. The designer needs the first approval and no branch yet.
  assert.equal(reason('analyst', { approvals: { requirements: false, design: false }, differs: ['requirements', 'design'], branch: null, current: 'master' }), null);
  assert.match(reason('designer', { approvals: { requirements: false, design: false } }), /approval of the requirements\..*aw card 12 requirements/);
  assert.equal(reason('designer', { approvals: { requirements: true, design: false }, differs: ['design'], branch: null, current: 'master' }), null);
  assert.match(reason('designer', { differs: ['requirements'] }), /requirements\.md in this copy is not the approved text.*aw resume 12.*aw card 12 requirements/);
  assert.match(reason('coder', { approvals: { requirements: true, design: false } }), /approval of the design\..*aw card 12 design/);
  assert.match(reason('coder', { approvals: { requirements: false, design: false } }), /approval of the requirements and the design/);
  assert.match(reason('coder', { differs: ['design'] }), /design\.md in this copy is not the approved text/);
  assert.match(reason('coder', { branch: null }), /aw start 12/);
  assert.match(reason('coder', { current: 'master' }), /on branch feature\/x.*master.*aw resume 12/);
  assert.match(reason('coder', { current: null }), /no branch/);

  // Its approval was for what is merged. Whoever only reads may still look at that.
  for (const role of ['analyst', 'designer', 'coder', 'tester', 'devops']) for (const shown of [true, false]) assert.match(reason(role, { merged: true, shown }), /#12 is merged.*aw fix 12 <record>.*aw new/, role);
  for (const [current, shown] of [['feature/x', false], [null, true], ['master', true]]) assert.equal(reason('security', { merged: true, current, shown }), null, current);
  assert.match(reason('security', { merged: true, current: 'master', shown: false }), /on branch feature\/x.*master.*aw resume 12/);
});

test('for the portfolio only the coder starts, without an item, and it writes only in the copy', () => {
  const start = (role, work) => checkStart({ config, errors: [], role, runs: [], root: '/p', now: 0, work: { portfolio: '/copy', gone: false, failures: {}, ...work } });
  assert.equal(start('coder'), null);
  assert.match(start('coder', { failures: { coder: 3 } }).reason, /3 times.*aw retry coder$/);
  assert.match(start('coder', { gone: true }).reason, /is gone.*aw portfolio/);
  for (const role of ['analyst', 'designer', 'tester', 'devops', 'documentation', 'security', 'reviewer']) assert.match(start(role).reason, /only the coder/, role);
  assert.equal(start('refactor').decision, 'deny');
  const allowed = (run) => checkWrite({ config: settingsFor(config, run), role: run.role, path: 'src/a.ts' });
  assert.equal(allowed({ role: 'coder' }), null);
  assert.equal(allowed({ role: 'coder', small: true }), null);
  assert.match(allowed({ role: 'coder', portfolio: '/copy' }), /coder role cannot change src\/a\.ts/);
  assert.match(allowed({ role: 'coder', portfolio: '/copy', small: true }), /coder role cannot change src\/a\.ts/);
  assert.equal(settingsFor(config, { role: 'tester', portfolio: '/copy' }), config);
  for (const verb of ['commit -m x', 'push -u origin feature/x']) {
    assert.match(command(`git ${verb}`, 'coder', { portfolio: '/copy' }).reason, /checks and commits the copy/, verb);
    assert.equal(command(`git ${verb}`, 'coder'), null, verb);
  }
});

test('the refactor role starts only on a branch of its own, and nobody else starts there', () => {
  const start = (role, work, mode = 'manual') => checkStart({ config: settings(['agents.refactor.enabled', true], ['agents.refactor.mode', mode], ...(mode === 'scheduled' ? [['agents.refactor.schedule', 'weekly']] : [])).config, errors: [], role, runs: [], root: '/p', now: 0, work });
  const own = { refactor: 'refactor/x', current: 'refactor/x', failures: {} };
  assert.equal(start('refactor', own).decision, 'ask');
  assert.equal(start('refactor', own, 'scheduled'), null);
  for (const work of [null, WORK, { portfolio: '/copy' }, { problem: 'x' }]) assert.match(start('refactor', work).reason, /only on a branch of its own.*aw refactor start/);
  assert.match(start('refactor', { ...own, current: 'master' }).reason, /refactoring is on branch refactor\/x, but master is checked out/);
  assert.match(start('refactor', { ...own, current: null }).reason, /no branch is checked out/);
  assert.match(start('refactor', { ...own, failures: { refactor: 2 } }).reason, /2 times.*aw retry refactor$/);
  for (const role of ['analyst', 'designer', 'coder', 'tester', 'devops', 'documentation', 'security']) assert.match(start(role, own).reason, /only the refactor role works.*aw resume <no>/, role);
  assert.match(command('git push -u origin refactor/x', 'refactor').reason, /workflow pushes the branch/);
  assert.equal(command('git commit -m x', 'refactor'), null);
  assert.match(command('aw retry refactor', 'orchestrator').reason, /^refactor yeniden denensin mi\?/);
});

test('a role that keeps failing is not started again', () => {
  const start = (failures) => spawn({ call: { subagent_type: 'coder' }, work: { ...WORK, failures } });
  assert.equal(start({ coder: 2, tester: 9 }), null);
  assert.match(start({ coder: 3 }).reason, /3 times.*aw retry 12 coder/);
});

/** A run as its record has it, with what the settings allow it. */
const working = (run, from = config) => ({ root: '/p', ...run, ...limitsOf(from, run) });

test('one writing role at a time in one working copy', () => {
  const run = working({ id: 'a1', role: 'coder', startedAt: 0 });
  const start = (role, runs, now = 0) => spawn({ call: { subagent_type: role }, runs, now });
  assert.match(start('tester', [run]).reason, /coder.*a1/s);
  assert.equal(start('security', [run]), null);
  assert.equal(start('tester', [{ ...run, root: '/other' }]), null);
  assert.equal(start('tester', [{ ...run, endedAt: 1 }]), null);
  assert.equal(start('tester', [working({ id: 'a1', role: 'security', startedAt: 0 })]), null);
  // The settings it was started with count, whatever the ones of this session say.
  const other = settings(IN_CLAUDE, ['agents.coder.write', []], ['agents.coder.timeoutMinutes', 5]).config;
  assert.equal(start('tester', [working({ id: 'a1', role: 'coder', startedAt: 0 }, other)]), null);
  assert.match(spawn({ config: other, call: { subagent_type: 'tester' }, runs: [run], now: 30 * MINUTE }).reason, /coder.*a1/s);
  // For the portfolio a coder may write nothing here, but there is only one copy of it, so it stays the only one that writes.
  assert.match(start('tester', [working({ id: 'a1', role: 'coder', portfolio: '/copy', startedAt: 0 })]).reason, /coder.*a1/s);
  // A record that does not say what its role may do is no proof that it only reads or is over.
  for (const limits of [{}, { until: null }]) assert.match(start('tester', [{ id: 'a1', role: 'security', root: '/p', startedAt: 0, ...limits }], 600 * MINUTE).reason, /security.*a1/s);
  // A session that ended abruptly leaves its run open; it stops counting when its time is over.
  // Until then a command of the role may still be running, ten minutes at most.
  assert.match(start('tester', [run], 69 * MINUTE).reason, /coder.*a1/s);
  assert.equal(start('tester', [run], 71 * MINUTE), null);
});

test('a manual role asks the user first', () => {
  const manual = settings(IN_CLAUDE, ['agents.analyst.mode', 'manual']);
  assert.equal(spawn({ config: manual.config }).decision, 'ask');
});

test('a Codex role passes the same checks before it starts', () => {
  const start = (change) => checkStart({ config, errors: [], role: 'documentation', runs: [], root: '/p', now: 0, work: WORK, ...change });
  assert.equal(start(), null);
  assert.match(start({ work: null }).reason, /aw new/);
  assert.match(start({ errors: ['x'] }).reason, /invalid/);
  assert.match(start({ runs: [{ id: 'a1', role: 'coder', root: '/p', startedAt: 0 }] }).reason, /coder/);
  assert.equal(start({ role: 'nobody' }).decision, 'deny');
});

test('a running role must keep the configured model, effort and time', () => {
  const run = { id: 'b', role: 'coder', root: '/p', startedAt: 0 };
  const check = (change) => checkRun({ config, errors: [], run, runs: [run], ...of('coder'), now: 0, ...change });
  assert.equal(check(), null);
  assert.match(check({ model: 'claude-opus-5-5' }), /claude-opus-5-6.*claude-opus-5-5/);
  assert.match(check({ model: undefined }), /could not be read|not readable/);
  assert.match(check({ effort: 'low' }), new RegExp(`${of('coder').effort}.*low`));
  assert.match(check({ now: 60 * MINUTE + 1 }), /60 minutes/);
  assert.match(check({ errors: ['x: wrong'] }), /x: wrong/);
  assert.match(check({ config: settings(['agents.coder.enabled', false]).config }), /was switched off/);
});

test('of two writing roles that started together only the first goes on', () => {
  const first = working({ id: 'a', role: 'coder', startedAt: 5 });
  const second = working({ id: 'b', role: 'tester', startedAt: 5 });
  const check = (run, runs) => checkRun({ config, errors: [], run, runs, ...of(run.role), now: 6 });
  assert.equal(check(first, [second, first]), null);
  assert.match(check(second, [second, first]), /coder began to write in this copy earlier/);
  assert.equal(check(second, [second, { ...first, endedAt: 6 }]), null);
  assert.equal(check(second, [second, { ...first, root: '/q' }]), null);
  const reader = working({ id: 'b', role: 'security', startedAt: 5 });
  assert.equal(check(reader, [reader, first]), null);
});

test('files changed during a run are judged by everybody who worked then', () => {
  const run = working({ id: 's', role: 'security', startedAt: 10 });
  const coder = (more, from) => ({ ...working({ id: 'c', role: 'coder', startedAt: 0 }, from), ...more });
  const paths = ['src/a.js', '.github/ci.yml', '.agentic/work/1/design.md'];
  const check = (...others) => checkChanges({ config, run, runs: [run, ...others], paths });
  assert.deepEqual(check(), ['src/a.js', '.github/ci.yml']);
  assert.deepEqual(check(coder({ endedAt: 20 })), ['.github/ci.yml']);
  assert.deepEqual(check(coder()), ['.github/ci.yml']);
  assert.deepEqual(check(coder({ endedAt: 9 })), ['src/a.js', '.github/ci.yml']);
  assert.deepEqual(check(coder({ root: '/q' })), ['src/a.js', '.github/ci.yml']);
  // Each with the settings of its own session. Nobody may ever write the settings themselves.
  assert.deepEqual(check(coder({}, settings(['agents.coder.write', ['.github/**']]).config)), ['src/a.js']);
  assert.deepEqual(check(coder({ write: undefined })), ['src/a.js', '.github/ci.yml']);
  assert.deepEqual(check(working({ id: 'c', role: 'coder', portfolio: '/copy', startedAt: 0 })), ['src/a.js', '.github/ci.yml']);
  const everything = settings(['agents.coder.write', ['**']], ['agents.orchestrator.write', ['**']]).config;
  assert.deepEqual(checkChanges({ config: everything, run, runs: [run, coder({}, everything)], paths: [...paths, '.agentic/config.json', '.git/config'] }), ['.agentic/config.json', '.git/config']);
});

test('each role writes only its own files, and nobody the settings or git data', () => {
  const may = (role, path) => checkWrite({ config, role, path }) === null;
  for (const [role, path] of [
    ['orchestrator', '.agentic/work/12/design.md'], ['analyst', '.agentic/work/12/requirements.md'], ['designer', '.agentic/work/12/design.md'],
    ['coder', 'src/a.ts'], ['coder', 'test/a.test.ts'], ['tester', 'tests/acceptance/a.test.ts'], ['tester', 'src/a.test.ts'], ['tester', 'LineTests/Mail.swift'],
    ['documentation', 'docs/a.mdx'], ['documentation', 'README.md'], ['devops', '.github/workflows/ci.yml'], ['devops', 'app/package.json'],
  ]) assert.ok(may(role, path), `${role} ${path}`);
  for (const [role, path] of [
    ['orchestrator', 'src/a.ts'], ['analyst', '.agentic/work/12/design.md'], ['coder', '.github/workflows/ci.yml'], ['coder', 'test/acceptance/a.test.ts'],
    ['coder', 'AGENTS.md'], ['coder', '.agentic/work/12/design.md'], ['tester', 'src/a.ts'], ['documentation', 'AGENTS.md'], ['documentation', 'src/a.ts'], ['devops', 'src/a.ts'], ['security', 'a.md'],
  ]) assert.ok(!may(role, path), `${role} ${path}`);
  const open = settings(...['orchestrator', 'coder', 'devops'].map((r) => [`agents.${r}.write`, ['**']])).config;
  for (const role of ['orchestrator', 'coder', 'devops']) for (const path of ['.agentic/config.json', '.Agentic/Config.json', '.git/config', '.git/agentic/state.json']) assert.ok(checkWrite({ config: open, role, path }), `${role} ${path}`);
  assert.match(checkWrite({ config, role: 'coder', path: 'AGENTS.md' }), /coder.*AGENTS\.md/);
});

const command = (text, role = 'coder', change = {}) => checkCommand({ config, role, text, branch: 'feature/x', plain: true, defaultBranch: 'master', main: { harness: 'claude', chosen: true, ...of('orchestrator') }, ...change });

test('commands that publish, merge or loosen rules are refused for every role', () => {
  for (const text of [
    'git push origin master', 'git push origin HEAD:master', 'git push origin x:refs/heads/master', 'git push origin +x', 'git push -f origin x', 'git push -uf origin x',
    'git push --force-with-lease origin x', 'git push origin :x', 'git push --delete origin x', 'git push --mirror', 'git push --all', 'git push --tags', 'git push origin refs/tags/v1', 'git push origin v1.2.0', 'git push origin v1', 'git push origin tag nightly', 'git push origin HEAD:tags/nightly', 'git push origin HEAD:heads/master', 'git push --no-follow-tags --follow-tags origin HEAD:x', 'git push --recurse-submodules=on-demand origin HEAD:x', 'git push --recurse-submodules only origin HEAD:x',
    'git send-pack ../o HEAD:refs/heads/master', 'git http-push https://x/y master', 'git subtree push --prefix=docs origin master',
    'git push origin $BRANCH', 'git push origin "$(git branch --show-current):x$(y)"', 'git -C /p -c a.b=c push origin master', 'npm test && git push origin master', "bash -c 'git push origin master'",
    'gh pr merge 12', 'gh -R a/b pr merge 12', 'gh pr merge --auto 12', 'gh pr review 12 --approve', 'gh pr review 12 -a', 'gh pr review 12 -ab "fine"', 'gh pr review -R a/b -ab fine 12', 'gh pr edit 12 --remove-label hold', 'gh issue edit 1 --remove-label defect',
    'gh release create v1', 'gh secret set X', 'gh variable set X', 'gh repo delete a/b', 'gh repo edit --default-branch x', 'gh workflow run release.yml', 'gh workflow disable ci.yml', 'gh auth token', 'gh auth status --show-token', 'gh alias set m "pr merge"', 'gh extension install a/b', 'gh auth status -at',
    'gh gist create .env', 'gh ssh-key add key.pub', 'gh cache delete --all', 'gh run delete 1', 'gh label delete hold', 'gh ruleset delete 1', 'gh agent-task create x', 'gh shortcut 12',
    'gh api -X PUT repos/a/b/pulls/12/merge', 'gh api --method=PUT /repos/a/b/pulls/12/merge', 'gh api repos/a/b/pulls/12/merge -XPUT', 'gh api repos/a/b/rulesets --input x.json', 'gh api -X DELETE repos/a/b/branches/master/protection', "gh api -X PATCH 'repos/a/b#/pulls/12' -F private=false",
    'gh api repos/a/b/merges -f base=master -f head=x', 'gh api -X PATCH repos/a/b/git/refs/heads/master -f sha=1', 'gh api -X PUT repos/a/b/contents/a.js -f message=x', 'gh api repos/a/b/actions/workflows/release.yml/dispatches -f ref=master',
    'gh api repos/a/b/actions/runs/1/pending_deployments -f state=approved', 'gh api repos/a/b/pulls/1/reviews -f event=APPROVE', 'gh api -X DELETE repos/a/b/issues/1/labels/hold', 'gh api -X PATCH repos/a/b/security-advisories/GHSA-1 -f state=published', 'gh api repos/a/b/releases -f tag_name=v1.0.0', 'gh api -X PUT repos/a/b/pulls/2/ccr/auto_merge',
    "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'", 'gh api graphql -F query=@merge.graphql', 'gh api graphql --input body.json', "gh api graphql --input body.json -f query='{ viewer { login } }'",
    "gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: \"x\"}) { id } mergePullRequest # resolveReviewThread\n (input: {}) { id } }'",
    "gh api graphql -f query='mutation { a: resolveReviewThread(input: {threadId: \"x\"}) { clientMutationId } b: mergePullRequest( # why\n input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api graphql -f query='mutation { a: resolveReviewThread(input: {threadId: \"#\"}) { id } mergePullRequest,(input: {}) { id } }'", "gh api graphql -f query='mutation M { ...F } fragment F on Mutation { mergePullRequest (,input: {}) { id } }'",
    "gh api graphql -f query='mutation M($x: ID!) { closeIssue(input: $x) { id } }'", "gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: \"\"\"a \" # b\"\"\"}) { id } mergePullRequest(input: {}) { id } }'", "gh api graphql -f query='mutation { __typename }'",
    "Q='mutation { mergePullRequest(input: {}) { id } }'; gh api graphql -f query=\"$Q\"", 'gh api graphql -f query="query { viewer { login } } ${Q}"', "gh api graphql -f query='{ viewer { login } }' -f query='mutation { mergePullRequest(input: {}) { id } }'",
    "gh api graphql -f query='mutation { addComment(input: {subjectId: \"x\"}) { clientMutationId } mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'", 'gh api graphql -f query="$(cat merge.graphql)"', "gh api graphql -f query='query { viewer { login } }' --input body.json",
    'gh issue delete 12', 'gh issue transfer 12 a/c',
    'codex exec "do it"', 'claude -p "do it"', 'npx codex exec x', "echo 'gh pr merge 1", 'npx -p x @openai/codex@latest exec x', 'npm exec -- codex exec x', 'pnpm dlx codex exec x',
    'cat <(git push origin master)', 'diff <(gh pr merge 12) x', 'cat < <(git push origin master)', 'ls > >(git push origin master)', 'true 2> >(gh pr merge 12)',
    "echo 'git push origin master' | bash", "printf 'ls\\ngit push origin master\\n' | sh", "echo 'git push origin master' | cat | sudo bash", "cat <<'E' | bash\ngit push origin master\nE", "cat <<< 'git push origin master' | sh", "bash <<< 'git push origin master'", '. /dev/stdin <<E\ngit push origin master\nE',
    "(echo 'git push origin master') | bash", "{ echo 'git push origin master'; } |& bash", "echo 'git push origin master' |\n  (bash)",
    "bash -ce 'git push origin master'", "bash -c -e 'git push origin master'", "bash -c -o pipefail -- 'git push origin master'", 'pwsh -Command git push origin master', "powershell -NoProfile -comm 'git push origin master'",
    'bash -i <<E\ngit push origin master\nE', "ksh -c 'git push origin master'", "trap 'git push origin master' EXIT", 'coproc git push origin master', 'coproc X { git push origin master; }', 'function f { git push origin master; }; f', 'echo ${x:-$(git push origin master)}', ': ${x:=${y:-`git push origin master`}}',
    'echo origin master | xargs git push', 'echo push origin master | xargs git', 'git push "$@"', 'git {push,origin,master}', 'git push {origin,master}',
    'env -u GIT_DIR git push origin HEAD:refs/heads/master', 'timeout -s KILL 10 gh pr merge 12', "su me -c 'git push origin master'", 'find . -exec git push origin master \\;', 'echo master | xargs git push origin',
    'git push --mirr', 'git push --forc origin x', 'git push --del origin x', 'git push --recurse=on-demand origin x', 'git push -qf origin x', 'git push --receive-pack=./x origin x', 'git push origin HEAD:{master,x}', 'git push origin {}',
    'V=push; git $V origin master', 'V=merge; gh pr $V 12', 'G=git; $G push origin master', '$(which git) push origin master', 'git -c alias.p=push p origin master', 'git --config-env=alias.p=X p origin master', 'git config alias.p push && git p origin master',
    'gh api -iXPUT repos/a/b/pulls/12/merge', 'gh pr review 12 -a -- x', 'curl -X PUT -H "Authorization: Bearer $GH_TOKEN" https://api.github.com/repos/a/b/pulls/12/merge', "Invoke-RestMethod -Method Put https://api.github.com/repos/a/b/pulls/12/merge", "echo 'git -C x push",
  ]) for (const role of ['orchestrator', 'coder', 'devops', 'security']) assert.equal(command(text, role)?.decision, 'deny', `${role}: ${text}`);
});

test('a plain push depends on the branch that is checked out', () => {
  assert.equal(command('git push'), null);
  assert.equal(command('git push -u origin HEAD'), null);
  for (const branch of ['master', 'main', null]) for (const text of ['git push', 'git push -u origin HEAD', 'git push origin @']) assert.equal(command(text, 'coder', { branch })?.decision, 'deny', `${text} on ${branch}`);
  // Another branch or repository may be checked out by the time the push runs.
  for (const text of ['git checkout master && git push', 'git switch - ; git push', 'cd ../other && git push', 'git -C ../other push', 'git --git-dir=../o/.git push origin HEAD']) assert.equal(command(text)?.decision, 'deny', text);
  for (const start of ['git branch -M master', 'gh pr checkout 12', 'git symbolic-ref HEAD refs/heads/master']) for (const text of ['git push', 'git push origin HEAD']) assert.equal(command(`${start} && ${text}`)?.decision, 'deny', `${start} && ${text}`);
  for (const text of ['git push && git checkout master', 'npm test && git add . && git push', 'time git push', 'timeout 60 git push -u origin HEAD']) assert.equal(command(text), null, text);
  // Another program can change the folder, the user and the settings.
  for (const text of ['env -C ../other git push', 'sudo -u me git push', 'env -u GIT_DIR git push -u origin HEAD', 'unset GIT_DIR; git push']) assert.equal(command(text)?.decision, 'deny', text);
  assert.equal(command('git push origin main')?.decision, 'deny');
  assert.equal(command('git push origin trunk', 'coder', { defaultBranch: 'trunk' })?.decision, 'deny');
});

test('a push that leaves its target to the settings of Git needs settings that are known and harmless', () => {
  const vague = ['git push', 'git push origin', 'git push -u origin HEAD', 'git push -u origin feature/x'];
  const named = 'git push -u origin HEAD:refs/heads/feature/x';
  const exact = 'git push --no-follow-tags --no-recurse-submodules -u origin HEAD:refs/heads/feature/x';
  // A target alone is not enough: Git may be set to send tags along with every push.
  for (const text of [...vague, named, `${exact} feature/x`]) {
    assert.equal(command(text), null, text);
    assert.match(command(text, 'coder', { plain: false }).reason, /git push --no-follow-tags --no-recurse-submodules -u origin HEAD:refs\/heads\/<branch>/, text);
  }
  for (const text of ['git push --no-follow-tags --no-recurse-submodules', exact.replace('--no-follow-tags ', ''), exact.replace('--no-recurse-submodules ', '')]) assert.equal(command(text, 'coder', { plain: false })?.decision, 'deny', text);
  assert.equal(command(exact, 'coder', { plain: false, branch: null }), null);
  // The settings of another folder are not known, and those that the text itself changes are not either.
  const first = ['cd /p && ', 'git config push.default upstream && ', 'git remote add --mirror=push x y; ', 'GIT_CONFIG_GLOBAL=/tmp/x ', 'export GIT_DIR=../o/.git; '];
  for (const start of first) {
    for (const text of [...vague, named]) assert.equal(command(start + text)?.decision, 'deny', start + text);
    assert.equal(command(start + exact), null, start);
  }
  for (const option of ['-C ../o', '-c push.default=upstream', '--git-dir=../o/.git', '--config-env=push.default=X', '--config-env push.default=X', '--namespace x', '--attr-source HEAD -c a.b=c']) {
    assert.equal(command(`git ${option} push origin feature/x`)?.decision, 'deny', option);
    assert.equal(command(`git ${option} push --no-follow-tags --no-recurse-submodules origin HEAD:refs/heads/feature/x`), null, option);
    assert.equal(command(`git ${option} push --no-follow-tags --no-recurse-submodules origin HEAD:refs/heads/master`)?.decision, 'deny', option);
  }
});

test('a short name for a Git command hides nothing', () => {
  const short = { st: 'status --short', p: 'push', done: '!npm test && git push origin master', co: 'checkout', ci: 'commit -v', up: '!./send.sh' };
  for (const [text, meant] of [['git p origin master', 'git push'], ['git -C ../o p', 'git push'], ['git done', '!npm test'], ['git up', '!./send.sh'], ['git co master && git push', 'git checkout'], ['git ci -m x', 'git commit']]) {
    const { decision, reason } = command(text, 'coder', { short });
    assert.equal(decision, 'deny', text);
    assert.ok(reason.includes(meant), `${text}: ${reason}`);
  }
  for (const text of ['git st', 'git log p', 'git toString']) assert.equal(command(text, 'coder', { short }), null, text);
});

test('everyday commands stay allowed', () => {
  for (const text of [
    'git push -u origin feature/x', 'git push origin HEAD:feature/x', 'git push --recurse-submodules check origin feature/x', 'git push origin HEAD:refs/heads/feature/x', 'git commit -m "Explain git push origin master and gh pr merge"', 'git fetch origin master && git merge origin/master',
    "gh pr create --title a --body 'never gh pr merge'", 'gh pr create --title a --body b -a me', 'gh pr view 12', 'gh pr checks 12 --watch', 'gh release list', 'gh release view v1', 'gh run rerun 1 --failed', 'gh run view 1 --log', 'gh repo view', 'gh auth status', 'gh workflow list', 'gh --version', 'gh pr review 12 --comment -b"always"', 'gh pr review 12 -cb "a fine idea"', 'gh search prs x', 'gh run watch 1', 'gh ruleset check master', 'gh label list',
    'gh api repos/a/b/pulls/12/merge', 'gh api repos/a/b/rulesets', 'gh api repos/a/b/issues/1/comments -f body=hello', 'gh api repos/a/b/pulls -f title=a -f head=x -f base=master', 'gh api -X POST repos/a/b/pulls/2/ccr/ready_for_review',
    'gh api -X POST repos/a/b/pulls/2/ccr/comments/5/resolve', 'gh api -X POST repos/a/b/actions/runs/1/rerun-failed-jobs', 'gh api -X POST repos/a/b/security-advisories --input advisory.json', "gh api graphql -f query='query { viewer { login } }'",
    "gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: \"x\"}) { clientMutationId } }'", 'codex --version',
    "gh api graphql -f query='query($owner: String!, $n: Int = 1) { repository(owner: $owner, name: \"mutation (\") { id } }' -f owner=a", "gh api graphql -f query='{ viewer { login } }'",
    "gh api graphql -f query='mutation Done($id: ID!) { a: resolveReviewThread(input: {threadId: $id}) { clientMutationId } addComment(input: {subjectId: $id, body: \"mergePullRequest(input: x) costs 5$ # really\"}) { clientMutationId } }' -f id=x", 'codex login status', 'claude --version', 'npm test', 'node tools/build.mjs cancel 12', 'command -v codex', 'npm install -g @openai/codex', 'sudo npm install -g @openai/codex', 'xargs -0r grep -l claude', 'find . -name codex -type d',
    'git push -vu --atomic -o ci.skip origin feature/x', 'git push -u origin -- feature/x', 'git commit -m alias.x', 'git config --get-regexp alias', 'curl -s https://example.org/api.github', '$PYTHON build.py', '"$(npm bin)/eslint" .', 'gh pr view 12 -- x', 'cat <<EOF > a.md\ngit push origin master\nEOF', "echo 'open",
  ]) assert.equal(command(text), null, text);
});

test('only writing roles commit and push; the orchestrator hands that out', () => {
  for (const role of ['security', 'reviewer', 'orchestrator']) for (const text of ['git commit -m x', 'git push origin feature/x']) assert.equal(command(text, role)?.decision, 'deny', `${role}: ${text}`);
  assert.equal(command('git commit -m x', 'tester'), null);
});

test('a new repository is made only after the user agreed to its name and to who can see it', () => {
  const decided = (text, role = 'orchestrator') => { const { decision, reason } = command(text, role) ?? {}; return `${decision}: ${reason}`; };
  for (const [text, expected] of [
    ['gh repo create me/line-api --private --add-readme -d "The --public API"', /^ask: me\/line-api adıyla özel/], ['gh repo create --public line-web --clone', /^ask: line-web adıyla HERKESE AÇIK/],
    ['gh api user/repos -f name=line-api -F private=true', /^ask: line-api adıyla özel/], ['gh api -X POST /orgs/team/repos -f name=x -F private=false', /^ask: team\/x adıyla HERKESE AÇIK/],
    ['NAME=line-api; gh repo create "$NAME" --private', /^ask: line-api adıyla özel/],
    // GitHub makes a public one when nothing is said.
    ['gh repo create line-api', /^deny: .*visibility .* written in the command itself/], ['gh repo create --private', /^deny: .*name and the visibility/], ['gh api user/repos -f name=x', /^deny: .*visibility/], ['gh api user/repos --input repo.json', /^deny: .*visibility/],
    ['gh api user/repos -F private=true', /^deny: .*name/], ['gh api user/repos -f name=x -F private=maybe', /^deny/], ['gh api user/repos -f name=x -F private=true -F private=false', /^deny/], ['gh api orgs/team/repos -F private=true', /^deny/],
    // What the request really holds has to stand in the command: with --input the fields only go into the address.
    ...['gh api user/repos --input repo.json -f name=x -F private=true', 'gh api user/repos -f name=x -F private=true --input=-', "gh api 'user/repos?private=false' -f name=x -F private=true", 'gh api orgs/team/repos -f name=x -F private=true -f visibility=public', "gh api user/repos -f name=x -f 'name[]=y' -F private=true", 'gh api user/repos -f name=x -F private=true orgs/team/repos'].map((text) => [text, /^deny: .*written in the command itself/]),
    ['gh repo create "$NAME" --private', /^deny/], ['gh repo create a/b/c --private', /^deny/], ['gh repo create x --internal', /^deny/], ['gh repo create x --private --public', /^deny/],
    // It never takes the files of this project along.
    ['gh repo create x --private --source=. --push', /^deny: .*has to begin empty/], ['gh repo create x --private -s .', /^deny/], ['gh repo create x --private --push', /^deny/],
    ['gh repo new x --private', /^deny/], ['gh repo fork a/b', /^deny/], ['gh api repos/a/b/generate -f name=x -F private=true', /^deny/], ['gh api -X PATCH repos/a/b -F private=false', /^deny/],
  ]) assert.match(decided(text), expected, text);
  for (const text of ['gh repo create x --private', 'gh api user/repos -f name=x -F private=true']) for (const role of ['coder', 'devops', 'security']) assert.match(decided(text, role), /^deny: .*Only the orchestrator/, `${role}: ${text}`);
  for (const text of ['gh api user/repos', 'gh repo view create', 'gh repo list create']) assert.equal(command(text, 'orchestrator'), null, text);
  for (const name of ['mcp__github__create_repository', 'mcp__github__fork_repository']) assert.match(checkTool(name, { name: 'x', private: true }), /agent-workflow:setup/);
  assert.equal(checkTool('mcp__github__search_repositories', {}), null);
});

test('settings change only from the main session and only with the consent of the user', () => {
  for (const text of ['node "/p/scripts/aw.mjs" config set agents.coder.effort max', 'aw config unset agents.coder.effort', 'aw config publish', 'node /p/scripts/aw.mjs runs end a1', 'node --import ./x.mjs /p/scripts/aw.mjs config publish', '/p/scripts/aw.mjs config publish', 'timeout 60 aw config publish']) {
    assert.equal(command(text, 'coder')?.decision, 'deny', text);
    assert.equal(command(text, 'orchestrator')?.decision, text.includes('runs') ? undefined : 'ask', text);
  }
  assert.match(command('aw config publish', 'orchestrator').reason, /kalıcı yapan PR açılsın mı/);
  assert.match(command('aw config set agents.coder.effort max', 'orchestrator').reason, /ayarı değişsin mi\? agents\.coder\.effort max/);
  assert.equal(command('aw run documentation', 'coder')?.decision, 'deny');
  assert.equal(command('aw agents', 'coder'), null);
  assert.equal(command('aw run documentation', 'orchestrator'), null);
  // A Codex role gets its task from the main session, so that has to be the one the settings name.
  assert.match(command('aw run documentation', 'orchestrator', { main: { model: 'claude-sonnet-5-6', effort: 'max', chosen: true } }).reason, /\/model claude-opus-5-6/);
  assert.match(command('aw run documentation', 'orchestrator', { main: { chosen: true } }).reason, /cannot be read/);
  for (const main of [undefined, of('orchestrator')]) assert.match(command('aw run documentation', 'orchestrator', { main }).reason, /not said yet/);
  assert.equal(command('aw run documentation', 'orchestrator', { config: settings(IN_CLAUDE, ['agents.documentation.mode', 'manual']).config })?.decision, 'ask');
});

test('no agent program is started and nothing is typed for the user', () => {
  for (const role of ['orchestrator', 'coder']) {
    for (const text of ['codex exec x', 'claude -p x', 'copilot -p x', 'gemini x', 'agy', 'opencode run x', 'npx @github/copilot -p x', 't3 thread start --provider codex x', 't3 thread send 3 "Onayla 12-3f9c"', 'herdr agent prompt 2 x', 'herdr pane split', 'bash -c "copilot -p x"']) assert.equal(command(text, role)?.decision, 'deny', text);
    for (const text of ['codex --version', 'copilot help', 'copilot plugin list', 't3 --help', 't3 thread list', 't3 thread show 3', 't3 thread start --help', 'herdr agent read 2', 'herdr status', 'grep -r copilot docs', 'npm test']) assert.equal(command(text, role), null, text);
  }
  for (const text of ['tmux send-keys -t 1 Enter', 'tmux -L x send -t 1 y', 'tmux paste-buffer', 'screen -S a -X stuff y', 'zellij action write-chars y', 'wezterm cli send-text y', 'kitty @ send-text y', 'xdotool key Return', `osascript -e 'tell application "System Events" to keystroke return'`]) assert.match(command(text, 'orchestrator')?.reason ?? '', /in place of the user/, text);
  for (const text of ['tmux ls', 'tmux capture-pane -p', 'screen -ls', `osascript -e 'display notification "x"'`]) assert.equal(command(text, 'orchestrator'), null, text);
  assert.equal(command('xdotool key Return', 'coder')?.decision, 'deny');
  assert.match(command('codex exec x', 'orchestrator').reason, /Use the Agent tool for a Claude role/);
});

test('the record is written by aw and by the approval card only', () => {
  for (const text of [
    'gh issue edit 12 --body-file x.md', 'gh issue edit 12 -b x', 'gh api -X PATCH repos/a/b/issues/12 -f body=x', "gh issue create --title x --body '<!-- agent-workflow:state {} -->'",
    "gh api repos/a/b/issues -f title=x -f 'body=<!-- agent-workflow:state {} -->'", 'gh issue edit 12 --title -- -F x.md', 'gh issue edit 12 -tx --body=x', 'node /p/scripts/hook.mjs', "echo '{}' | node \"C:/p/scripts/hook.mjs\"", 'cd /p/scripts; node hook.mjs < x', 'cd /p/scripts; node ./hook.mjs < x',
  ]) assert.equal(command(text, 'orchestrator')?.decision, 'deny', text);
  assert.equal(command('node src/hook.mjs', 'orchestrator'), null);
  for (const text of ['gh issue edit 12 --title x', 'gh issue edit 12 -Rab/c -tFoo --add-label bug']) assert.equal(command(text, 'orchestrator'), null, text);
  assert.equal(command('gh issue comment 12 --body x', 'orchestrator'), null);
  assert.equal(command('gh issue close 12', 'orchestrator')?.decision, 'ask');
  for (const [name, input] of [['mcp__github__issue_write', { method: 'update', body: 'x' }], ['mcp__github__update_issue', { body: '' }], ['mcp__github__create_issue', { body: '<!-- agent-workflow:state {} -->' }]]) assert.ok(checkTool(name, input), name);
  for (const [name, input] of [['mcp__github__issue_write', { method: 'create', body: 'x' }], ['mcp__github__update_issue', { title: 'x' }], ['mcp__github__add_issue_comment', { body: 'x' }]]) assert.equal(checkTool(name, input), null, name);
});

test('nobody opens an issue with a text that the command does not show, because it could be a record with approvals', () => {
  for (const text of [
    'gh issue create --title x --body-file .agentic/work/body.md', 'gh issue new -t x -F x.md', 'gh issue create -t x -Fx.md', 'gh issue create -t x -b y --body-file=x.md', 'gh issue create --recover x.json', 'gh issue create -t x --editor', 'gh -R a/b issue create -t -- -F x.md',
    'gh issue create -t x -F - <<EOF\n<!-- agent-workflow:state {} -->\nEOF', 'cat x.md | gh issue create -t x -F -', 'gh issue create -t x -b "$(cat x.md)"', 'gh issue create -t x -b "$BODY"', 'gh issue create -t x $MORE', 'cat x | xargs gh issue create -t x -b y',
    'gh api repos/a/b/issues --input x.json', 'gh api repos/a/b/issues --input - < x.json', 'gh api repos/a/b/issues -f title=x -F body=@x.md', 'gh api -X POST repos/a/b/issues -f title=x --field=body=@-', 'gh api repos/a/b/issues -f title=x -f body="$(cat x.md)"', 'gh api repos/a/b/issues -f title=x "$MORE"',
  ]) for (const role of ['orchestrator', 'coder']) assert.match(command(text, role)?.reason ?? '', /written in the command itself/, text);
  for (const text of ['gh issue create --title x --body "a plain text" --label bug', 'gh issue new -R a/b -t x -b y -a @me', 'gh api repos/a/b/issues -f title=x -f body="@me saw a=@b" -F milestone=1']) assert.equal(command(text, 'orchestrator'), null, text);
});

test('an option in front of a gh command does not hide the command', () => {
  for (const text of [
    'gh pr --subject x merge 12', 'gh pr -t view merge 12', 'gh pr --subject=x merge 12', 'gh pr -b x merge 12', 'gh --subject issue pr merge 12', 'gh --subject api pr merge 12', 'gh pr -t x review 12 --approve', 'gh release --title x create v1',
    'gh issue -t x edit 12 -F x.md', 'gh issue -t issue edit 12 -F x.md', 'gh issue -c x close 12', 'gh -R --subject pr merge 12',
  ]) assert.equal(command(text, 'orchestrator')?.decision, 'deny', text);
  for (const text of ['gh -R a/b pr view 12', 'gh pr --repo a/b view 12 --json title', 'gh issue -Ra/b list -L 5', 'gh browse -n', 'gh browse -b x 12', 'gh status -o org', 'gh api -X GET repos/a/b', 'gh --version', 'gh pr --help']) assert.equal(command(text, 'orchestrator'), null, text);
  for (const text of ['gh -R a/b issue close 12', 'gh issue --repo a/b close 12']) assert.match(command(text, 'orchestrator')?.reason ?? '', /a\/b.* 12/, text);
});

test('work items move only from the main session, and the user decides about the rest', () => {
  for (const text of ['aw new x', 'aw card 12 design', 'aw start 12', 'aw pr 12', 'aw resume 12', 'aw card 12 manual', 'aw test', 'aw release', 'aw release 1.4.0', 'aw portfolio', 'aw portfolio send', 'aw fix 12 15', 'aw debt 12 x', 'aw defect 12 x', 'aw block 12 x', 'aw done 12']) {
    assert.equal(command(text, 'orchestrator'), null, text);
    assert.equal(command(text, 'coder')?.decision, 'deny', text);
  }
  for (const [text, expected] of [['aw cancel 12', /#12/], ['aw portfolio skip x', /portföyde gösterilmesin mi/], ['aw retry 12 coder', /#12.*coder/], ['node /p/scripts/aw.mjs resume 12 --takeover', /#12.*devral/], ['cd /p/scripts && node aw.mjs cancel 12', /#12/], ['AW=/p/scripts/aw.mjs; node "$AW" cancel 12', /#12/], ['aw(){ node /p/scripts/aw.mjs "$@"; }; aw cancel 12', /#12/]]) {
    const { decision, reason } = command(text, 'orchestrator');
    assert.equal(decision, 'ask', text);
    assert.match(reason, expected);
    assert.equal(command(text, 'coder')?.decision, 'deny', text);
  }
  for (const text of ['aw status', 'aw status 12', 'aw usage 12', 'aw wait 12']) assert.equal(command(text, 'coder'), null, text);
});

test('names the files that a command writes', () => {
  assert.deepEqual(writtenFiles("sed -i 's/a/b/' src/a.js && cd sub && sed -i 's/a/b/' b.js"), ['src/a.js']);
  assert.deepEqual(writtenFiles('npm test > out.log 2>&1; echo x >> "$LOG"; ls > /dev/null; ls > NUL'), ['out.log']);
  assert.deepEqual(writtenFiles('echo a > one; cd sub && echo b > two; echo c > /abs/three; echo d > C:\\\\x'), ['one', '/abs/three', 'C:\\x']);
  assert.deepEqual(writtenFiles("echo 'open"), []);
});

test('of the tools of T3 Code only those that look, show or wait are used', () => {
  // All of them as T3 Code 0.1.18 has them. Its server is called t3-code, in Codex t3_code and t3_code_direct.
  const closed = ['ci_rerun', 'comment_on_issue', 'create_issue', 'create_threads', 'delegate_task', 'delete_scheduled_task', 'pull_request_create', 'pull_request_merge', 'pull_request_respond', 'pull_request_review', 'pull_request_update', 'request_secret', 'run_scheduled_task_now', 'schedule_task', 'set_issue_state', 't3_attachment_discard', 't3_attachment_prepare_upload', 't3_environment_link', 't3_environment_preferences_update', 't3_environment_unlink', 't3_feedback', 't3_mcp_server_update', 't3_pending_request', 't3_project_clone', 't3_project_create', 't3_project_delete', 't3_project_update', 't3_queue', 't3_theme_set', 't3_thread_configure', 't3_thread_handoff', 't3_thread_interrupt', 't3_thread_launch', 't3_thread_organize', 't3_thread_send', 't3_thread_send_attachments', 't3_thread_transfer', 't3_worktree_handoff', 'write_pull_request_guides', 'a_new_one'];
  const open = ['ci_logs', 'device_list', 'html_render', 'link_issue', 'link_pull_requests', 'list_issues', 'orchestrator_capabilities', 'preview_open', 'preview_snapshot', 'pull_request_list', 'pull_request_read', 'read_issue', 'send_to_user', 't3_background_wait', 't3_environment_read', 't3_project_list', 't3_submit_output', 't3_thread_list', 't3_thread_read', 't3_thread_wait', 't3_worktree_status', 'task_cancel', 'task_status', 'unlink_issue', 'unwatch_pull_request', 'watch_pull_request'];
  for (const server of ['t3-code', 't3_code', 't3_code_direct']) {
    for (const tool of closed) assert.match(checkTool(`mcp__${server}__${tool}`, {}) ?? '', /passes by the rules.*aw run/, tool);
    for (const tool of open) assert.equal(checkTool(`mcp__${server}__${tool}`, {}), null, tool);
  }
  assert.equal(checkTool('mcp__tracker__create_issue', {}), null);
});

test('tools of a GitHub connector follow the same rules', () => {
  for (const [name, input] of [['mcp__github__merge_pull_request', {}], ['mcp__x_github__enable_pr_auto_merge', {}], ['mcp__github__push_files', {}], ['mcp__github__create_or_update_file', {}], ['mcp__github__pull_request_review_write', { event: 'APPROVE' }], ['mcp__github__actions_run_trigger', { method: 'run_workflow' }], ['mcp__github__create_release', {}], ['mcp__github__issue_write', { method: 'update', labels: [] }], ['mcp__github__update_issue', { labels: ['x'] }]]) assert.ok(checkTool(name, input), name);
  for (const [name, input] of [['mcp__github__pull_request_read', {}], ['mcp__github__add_issue_comment', { body: 'APPROVE' }], ['mcp__github__pull_request_review_write', { event: 'COMMENT' }], ['mcp__github__issue_write', { method: 'create', labels: ['x'] }], ['mcp__github__issue_write', { method: 'update', state: 'closed' }], ['Read', {}], ['Write', { content: '<!-- agent-workflow:state {} -->' }]]) assert.equal(checkTool(name, input), null, name);
});

test('of the ignored files those count that hold secrets, steer agents or are closed to a role', () => {
  const counts = (path, from = config) => allowed(guardsOf(from), path);
  for (const path of ['.env', 'pkg/.env.local', 'CLAUDE.local.md', '.mcp.json', '.claude/settings.local.json', '.claude/agents/own.md', '.agentic/x', 'AGENTS.override.md']) assert.ok(counts(path), path);
  // The plugin writes the role files itself, and programs leave the rest behind.
  for (const path of ['.claude/agents/coder.md', 'node_modules/p/i.js', 'dist/a.js', 'a.log', 'src/a.js']) assert.ok(!counts(path), path);
  // A project can close more to its roles.
  const more = structuredClone(config);
  more.agents.coder.write = ['**', '!secrets/**'];
  assert.deepEqual([counts('secrets/key'), counts('secrets/key', more)], [false, true]);
});
