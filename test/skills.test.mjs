import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { instructions } from '../scripts/agents.mjs';
import { defaults, resolve } from '../scripts/config.mjs';
import { checkCommand } from '../scripts/policy.mjs';
import { installCommands, isReviewed, skillProblem, SKILLS } from '../scripts/skills.mjs';
import { contextOf, hooked, installed } from './support.mjs';

const settings = (project = {}) => resolve({ project: { version: 1, ...project }, environment: 'local' });
const { config } = settings();
const COMMIT = Object.fromEntries(Object.entries(SKILLS).map(([name, { commit }]) => [name, commit]));

test('every skill that can be switched on is pinned to the commit that was reviewed', () => {
  for (const [name, { source, commit, path, enabled, when, review }] of Object.entries(SKILLS)) {
    assert.match(source, /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/, name);
    assert.match(commit, /^[0-9a-f]{40}$/, name);
    assert.match(review.date, /^\d{4}-\d\d-\d\d$/, name);
    assert.ok(['passed', 'limited', 'open', 'rejected'].includes(review.result) && review.notes, name);
    if (!isReviewed(name)) assert.deepEqual([enabled, when], [false, {}], name);
    else {
      assert.ok(path && Object.keys(when).length, name);
      // Codex knows no skills, so giving one to a role it runs would promise something that never happens.
      for (const role of Object.keys(when)) assert.ok(role === 'orchestrator' || config.agents[role].tools.includes('Skill'), `${name} ${role}`);
    }
  }
  assert.deepEqual(defaults.skills, Object.fromEntries(Object.entries(SKILLS).map(([name, { enabled }]) => [name, enabled])));
});

test('the marketplace installs exactly the reviewed folders', () => {
  const [own, ...plugins] = JSON.parse(readFileSync(new URL('../.claude-plugin/marketplace.json', import.meta.url), 'utf8')).plugins;
  assert.deepEqual([own.name, own.source], ['agent-workflow', './']);
  const offered = Object.keys(SKILLS).filter((name) => isReviewed(name) && !SKILLS[name].marketplace);
  assert.deepEqual(plugins.map(({ name, source }) => [name, source]), offered.map((name) => [name, { source: 'git-subdir', url: `${SKILLS[name].source}.git`, path: SKILLS[name].path, sha: COMMIT[name] }]));
  // Skills and nothing else: what a third party puts into hooks, agents or servers never gets installed.
  for (const { name, source, description, strict, ...rest } of plugins) assert.deepEqual([strict, Object.keys(rest), typeof description], [false, ['skills'], 'string'], `${name} ${source.sha}`);
});

test('an unreviewed skill cannot be switched on', () => {
  assert.deepEqual(settings({ skills: { ponytail: false, 'database-skills': true } }).errors, []);
  assert.deepEqual(settings({ cloud: { skills: { archify: true } } }).errors, []);
  const wrong = (skills, expected) => { const { errors } = settings({ skills }); assert.equal(errors.length, 1, errors.join()); assert.match(errors[0], expected); };
  wrong({ 'taste-skill': true }, /^skills\.taste-skill: true is not possible; .*review/i);
  wrong({ gsd: true }, /^skills\.gsd: true is not possible; .*workflow/);
  wrong({ gsd: 'yes' }, /^skills\.gsd: "yes" is not possible; must be true or false/);
  wrong({ unheard: true }, /^skills\.unheard: there is no such setting/);
  wrong([], /^skills: must be an object/);
});

test('a role learns only of the skills that are on for it', () => {
  const told = (role, project) => [...instructions(role, settings(project).config).split('## Skills')[1].matchAll(/^- `([\w-]+)`: /gm)].map(([, name]) => name);
  assert.deepEqual(told('coder'), ['superpowers', 'ponytail', 'impeccable']);
  assert.deepEqual(told('designer'), ['codebase-design']);
  assert.deepEqual(told('designer', { skills: { 'codebase-design': false, 'database-skills': true } }), ['database-skills']);
  assert.match(instructions('security', config), /`security-audit`: .*DIFF-REVIEW\.md/);
  // A role without skills, one that cannot load any and one that Codex runs hear nothing about them.
  for (const [role, project] of [['devops'], ['coder', { agents: { coder: { tools: ['Read', 'Edit'] } } }], ['coder', { agents: { coder: { provider: 'openai', model: 'gpt-6.3-astra' } } }]]) assert.doesNotMatch(instructions(role, settings(project).config), /## Skills/, role);
});

test('a skill is refused for a role it was not given to', (t) => {
  assert.equal(skillProblem(config, 'coder', 'ponytail:ponytail'), null);
  assert.equal(skillProblem(config, 'coder', 'superpowers:test-driven-development'), null);
  assert.match(skillProblem(config, 'tester', 'ponytail:ponytail'), /ponytail.*tester/);
  // The same skill counts as such whichever plugin brings it.
  assert.match(skillProblem(config, 'orchestrator', 'mattpocock-skills:codebase-design'), /codebase-design.*orchestrator/);
  assert.match(skillProblem(config, 'coder', 'database-skills:postgres'), /database-skills.*is off.*aw config set skills\.database-skills true/);
  assert.match(skillProblem(config, 'coder', 'gsd'), /gsd.*is not used/);
  assert.equal(skillProblem(settings({ skills: { 'database-skills': true } }).config, 'coder', 'database-skills:postgres'), null);
  // Everything else is up to the usual permissions.
  for (const name of ['agent-workflow:pr-loop', 'my-own', undefined]) assert.equal(skillProblem(config, 'coder', name), null);

  const { hook, uses } = hooked(t);
  const text = contextOf(hook('SessionStart', { source: 'startup' }));
  assert.match(text, /- `superpowers`: .*brainstorming/);
  assert.equal(uses('coder', 'Skill', { skill: 'ponytail:ponytail' }), undefined);
  assert.match(uses('security', 'Skill', { skill: 'ponytail:ponytail' }).permissionDecisionReason, /not meant for the security role/);
  assert.equal(uses(null, 'Skill', { skill: 'agent-workflow:release' }), undefined);
  assert.equal(uses(null, 'Skill', { skill: 'impeccable' }).permissionDecision, 'deny');
});

test('a program that nobody could review does not run', () => {
  const run = (text) => checkCommand({ config, role: 'coder', text, branch: 'feature/x', defaultBranch: 'master' });
  for (const text of [
    'impeccable context', '~/.claude/plugins/cache/x/scripts/impeccable context', 'sh "/a b/scripts/impeccable" context', 'bash -x scripts/impeccable shot index.html', 'cd web && ./scripts/impeccable context',
    'npx impeccable detect', 'npx --yes impeccable@latest detect', 'npm exec -- impeccable detect', 'pnpm dlx impeccable', 'bunx impeccable', 'yarn dlx impeccable',
    '& "C:\\Users\\x\\scripts\\impeccable.cmd" context',
  ]) assert.match(run(text)?.reason ?? 'allowed', /impeccable.*has not been reviewed/, text);
  for (const text of ['ls ~/.claude/skills/impeccable', 'cat skills/impeccable/SKILL.md', 'npm install', 'npm run build', 'npx vite build', 'sh scripts/build.sh impeccable']) assert.equal(run(text), null, text);
});

/** Claude Code with these plugins, in the form of `claude plugin list --json`. */
const plugins = (...list) => ({ claude: { plugins: list.map(([id, version, enabled = true]) => ({ id, version, scope: 'user', enabled })) } });
const REVIEWED = [['superpowers@synced', '7.1.0'], ...['ponytail', 'domain-modeling', 'codebase-design', 'security-audit', 'impeccable'].map((name) => [`${name}@agent-workflow`, `${COMMIT[name].slice(0, 12)}-0123abcd`])];

test('aw skills shows what is on, for whom and whether it is installed', (t) => {
  const row = (text, name) => text.split('\n').find((line) => line.startsWith(`| ${name} |`));
  const some = installed(t, undefined, plugins(...REVIEWED.slice(0, 2), ['impeccable@elsewhere', '4.0.0'], ['security-audit@agent-workflow', REVIEWED[4][1], false]));
  const { status, text } = some.aw('skills');
  assert.equal(status, 0, text);
  assert.match(row(text, 'ponytail'), /\| on \| coder, refactor \| passed \| installed \|/);
  assert.match(row(text, 'superpowers'), /\| orchestrator, coder, tester \| limited \| installed \|/);
  assert.match(row(text, 'impeccable'), /\| installed, but not the reviewed version: impeccable@elsewhere 4\.0\.0 \|/);
  assert.match(row(text, 'security-audit'), /\| installed, but switched off in Claude Code \|/);
  assert.match(row(text, 'archify'), /\| off \| designer \| limited \| not installed \|/);
  assert.match(row(text, 'gsd'), /\| off \| — \| not used \|/);
  assert.match(row(text, 'taste-skill'), /\| not done \|/);
  // Only what is on is worth installing.
  const added = ['claude plugin marketplace add ErgunKargun/agent-workflow', 'claude plugin marketplace update agent-workflow'];
  assert.deepEqual(text.match(/^claude plugin .*$/gm), [...added, 'claude plugin install domain-modeling@agent-workflow', 'claude plugin install codebase-design@agent-workflow', 'claude plugin enable security-audit@agent-workflow', 'claude plugin install impeccable@agent-workflow']);
  assert.deepEqual(installCommands(['superpowers', 'ponytail'], [{ id: 'ponytail@agent-workflow', enabled: true }]), [...added, 'claude plugin install superpowers@claude-plugins-official', 'claude plugin update ponytail@agent-workflow']);
  assert.deepEqual(installCommands(['superpowers'], [{ id: 'ponytail@agent-workflow' }]), ['claude plugin install superpowers@claude-plugins-official']);
  assert.match(text, /claude\.ai\/customize\/plugins/);

  const one = some.aw('skills impeccable').text;
  for (const expected of [/github\.com\/pbakaus\/impeccable/, new RegExp(COMMIT.impeccable), /- coder: /, /limited/, /Program that is not run: impeccable/]) assert.match(one, expected);
  assert.match(one, /folder \.claude\/skills\/impeccable/);
  assert.doesNotMatch(some.aw('skills superpowers').text, /folder|not run/);
  assert.match(some.aw('skills unheard').text, /unheard.*is not in the registry/);

  const all = installed(t, undefined, plugins(...REVIEWED)).aw('skills').text;
  assert.doesNotMatch(all, /claude plugin/);
  // Two copies of the same skill would both stand in the list of every role.
  assert.match(row(installed(t, undefined, plugins(...REVIEWED, ['superpowers@claude-plugins-official', '7.1.0'])).aw('skills').text, 'superpowers'), /installed \(2 times: superpowers@synced, superpowers@claude-plugins-official\)/);
  assert.match(row(installed(t, undefined, { claude: { pluginsFail: true } }).aw('skills').text, 'ponytail'), /\| not readable \|/);
});

test('doctor names missing skills without calling that a fault', (t) => {
  const line = (more) => installed(t, undefined, plugins(...more)).aw('doctor').text.split('\n').find((text) => text.includes('Skills'));
  assert.equal(line(REVIEWED), '✓ Skills');
  assert.match(line(REVIEWED.slice(0, -1)), /^– Skills: impeccable .*aw skills/);
  assert.match(line([]), /^– Skills: superpowers, ponytail, /);
});

test('a skill is switched on for a session like any other setting', (t) => {
  const it = installed(t);
  it.session({});
  const { status, text } = it.aw('config set agents.coder.effort max skills.database-skills true');
  assert.equal(status, 0, text);
  assert.match(text, /skills\.database-skills = true[^]*aw skills/);
  // The workflows on GitHub do not care about skills.
  assert.doesNotMatch(text, /gate and the checks/);
  assert.match(readFileSync(join(it.work.root, '.claude', 'agents', 'coder.md'), 'utf8'), /- `database-skills`: /);
  assert.match(it.aw('config set skills.taste-skill true').text, /settings did not change/);
});
