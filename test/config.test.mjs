import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve, sameModel, withValue } from '../scripts/config.mjs';

const settings = (project = {}, environment = 'local', overrides) => resolve({ project: { version: 1, ...project }, environment, overrides });
const errors = (project, ...rest) => settings(project, ...rest).errors;

test('the defaults hold the ten roles with the models and efforts the owner asked for', () => {
  const { config, errors } = settings();
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.entries(config.agents).map(([role, a]) => [role, a.provider, a.model, a.effort, a.enabled]), [
    ['orchestrator', 'openai', 'gpt-6.3-astra', 'max', true],
    ['analyst', 'anthropic', 'claude-opus-5-6', 'max', true],
    ['designer', 'anthropic', 'claude-opus-5-6', 'max', true],
    ['coder', 'anthropic', 'claude-opus-5-6', 'xhigh', true],
    ['reviewer', 'openai', 'gpt-6.3-astra', 'max', true],
    ['tester', 'anthropic', 'claude-opus-5-6', 'max', true],
    ['security', 'anthropic', 'claude-opus-5-6', 'max', true],
    ['documentation', 'openai', 'gpt-6.3-astra', 'xhigh', true],
    ['devops', 'anthropic', 'claude-opus-5-6', 'xhigh', true],
    ['refactor', 'github', 'gemini-4-neon', 'high', false],
  ]);
});

test('later layers win and lists are replaced', () => {
  const project = { agents: { coder: { effort: 'low', timeoutMinutes: 20, write: ['src/**'] } }, local: { agents: { coder: { effort: 'medium' } } } };
  const { config, errors } = settings(project, 'local', { agents: { coder: { timeoutMinutes: 5 } } });
  assert.deepEqual(errors, []);
  const { effort, timeoutMinutes, write, model } = config.agents.coder;
  assert.deepEqual({ effort, timeoutMinutes, write, model }, { effort: 'medium', timeoutMinutes: 5, write: ['src/**'], model: 'claude-opus-5-6' });
});

test('the environment section applies only there, but its mistakes show everywhere', () => {
  const project = { cloud: { agents: { documentation: { timeoutMinutes: 40 } } } };
  assert.equal(settings(project, 'cloud').config.agents.documentation.timeoutMinutes, 40);
  assert.equal(settings(project, 'local').config.agents.documentation.timeoutMinutes, 30);
  assert.equal(errors({ cloud: { agents: { coder: { effort: 'huge' } } } }, 'local').length, 1);
});

test('in the cloud the orchestrator is Claude, unless the project names a program or a model', () => {
  const main = (environment, orchestrator = {}, more = {}) => {
    const { config, errors } = resolve({ project: { version: 1, agents: { orchestrator }, ...more }, environment });
    assert.deepEqual(errors, []);
    const { provider, model, effort } = config.agents.orchestrator;
    return [provider, model, effort];
  };
  assert.deepEqual(main('local'), ['openai', 'gpt-6.3-astra', 'max']);
  assert.deepEqual(main('cloud'), ['anthropic', 'claude-opus-5-6', 'max']);
  assert.deepEqual(main('cloud', { effort: 'high' }), ['anthropic', 'claude-opus-5-6', 'high']);
  assert.deepEqual(main('cloud', { model: 'gpt-6-sol' }), ['openai', 'gpt-6-sol', 'max']);
  assert.deepEqual(main('cloud', { provider: 'anthropic', model: 'claude-sonnet-5-6' }), ['anthropic', 'claude-sonnet-5-6', 'max']);
  assert.deepEqual(main('cloud', {}, { cloud: { agents: { orchestrator: { model: 'claude-sonnet-5-6' } } } }), ['anthropic', 'claude-sonnet-5-6', 'max']);
});

test('the settings of the workflows on GitHub cannot differ by environment', () => {
  const { checks, security, release } = settings().config;
  assert.deepEqual({ checks, security, release }, { checks: ['check', 'security', 'acceptance'], security: { blockAt: 'high' }, release: { enabled: true, production: false, rollback: 'docs/rollback.md' } });
  assert.deepEqual(settings({ security: { blockAt: 'low' }, release: { enabled: false } }).config.release, { enabled: false, production: false, rollback: 'docs/rollback.md' });
  for (const section of ['local', 'cloud']) {
    for (const [key, value] of Object.entries({ checks: ['check'], security: { blockAt: 'low' }, release: { enabled: false } })) {
      const found = errors({ [section]: { [key]: value } });
      assert.equal(found.length, 1, `${section}.${key}`);
      assert.match(found[0], new RegExp(`^${section}\\.${key}: `));
    }
  }
});

test('names every wrong field instead of guessing', () => {
  const wrong = (project, ...expected) => {
    const found = errors(project);
    assert.equal(found.length, expected.length, found.join('\n'));
    expected.forEach((text, i) => assert.ok(found[i].includes(text), `${found[i]} should mention ${text}`));
  };
  wrong({ version: 2 }, 'version');
  wrong({ version: undefined }, 'version');
  wrong({ agents: { coder: { efort: 'low' } } }, 'agents.coder.efort');
  wrong({ agents: { coder: { efort: 'low' } } }, 'no such setting');
  wrong({ agents: { sre: { model: 'claude-opus-5-6' } } }, 'agents.sre');
  wrong({ colour: 'red' }, 'colour');
  for (const checks of [[], 'check', [''], null]) wrong({ checks }, 'checks');
  wrong(JSON.parse('{ "__proto__": { "checks": [] } }'), '__proto__');
  wrong({ security: { blockAt: 'severe' } }, 'security.blockAt');
  wrong({ security: 'high' }, 'security');
  wrong({ security: { block: 'high' } }, 'security.block');
  wrong({ release: { enabled: 'yes', production: 1 } }, 'release.enabled', 'release.production');
  for (const rollback of ['', '/etc/x.md', '../x.md', 'docs/../../x.md', 5]) wrong({ release: { rollback } }, 'release.rollback');
  wrong({ release: { enabled: false, production: true } }, 'release.production');
  // An alias moves to a newer model on its own, which would be a silent change.
  wrong({ agents: { coder: { model: 'opus' } } }, 'agents.coder.model');
  wrong({ agents: { coder: { model: 'gpt-6.3-astra' } } }, 'agents.coder.model');
  wrong({ agents: { reviewer: { model: 'claude-opus-5-6' } } }, 'agents.reviewer.model');
  wrong({ agents: { analyst: { approval: ['requirement'] } } }, 'agents.analyst.approval');
  wrong({ agents: { coder: { effort: 'hgih' } } }, 'agents.coder.effort');
  wrong({ agents: { coder: { provider: 'mistral' } } }, 'agents.coder.provider');
  wrong({ agents: { coder: { timeoutMinutes: 0, retries: 1.5, enabled: 'yes' } } }, 'enabled', 'timeoutMinutes', 'retries');
  // Without a list a role would get every tool, and no role may start another agent.
  for (const tools of [[], ['Read', 'Agent'], ['Read\nmodel: opus'], 'Read']) wrong({ agents: { coder: { tools } } }, 'agents.coder.tools');
  wrong({ agents: { coder: null } }, 'agents.coder');
  wrong({ agents: [] }, 'agents');
  wrong({ local: 'x' }, 'local');
  wrong({ agents: { orchestrator: { enabled: false } } }, 'agents.orchestrator.enabled');
  wrong({ agents: { orchestrator: { provider: 'mistral' } } }, 'agents.orchestrator.provider');
  // With "auto" GitHub Copilot would choose a model itself.
  for (const model of ['auto', 'Gemini 4', 'gemini']) wrong({ agents: { orchestrator: { provider: 'github', model } } }, 'agents.orchestrator.model');
  for (const maxCredits of [0, 29, 30.5, '300']) wrong({ agents: { coder: { maxCredits } } }, 'agents.coder.maxCredits');
  wrong({ agents: { orchestrator: { timeoutMinutes: 5 } } }, 'agents.orchestrator.timeoutMinutes');
});

test('the main session and every role can run in each of the three programs', () => {
  for (const [provider, model] of [['anthropic', 'claude-opus-5-6'], ['openai', 'gpt-6.3-astra'], ['github', 'gemini-4-neon'], ['github', 'claude-opus-5.5']]) for (const role of ['orchestrator', 'coder']) assert.deepEqual(resolve({ project: { version: 1, agents: { [role]: { provider, model } } }, environment: 'local' }).errors, [], `${role} ${model}`);
});

test('a file that holds no object is an error, not an empty setting', () => {
  for (const project of [null, [], 'x', 1]) assert.equal(resolve({ project, environment: 'local' }).errors.length, 1);
});

test('only the refactor role can be scheduled, and only with a schedule', () => {
  assert.deepEqual(errors({ agents: { refactor: { enabled: true, mode: 'scheduled', schedule: 'weekly' } } }), []);
  assert.match(errors({ agents: { refactor: { mode: 'scheduled' } } })[0], /agents\.refactor\.schedule/);
  assert.match(errors({ agents: { coder: { mode: 'scheduled', schedule: 'weekly' } } })[0], /agents\.coder\.mode/);
});

test('approvals can be added but not removed', () => {
  assert.deepEqual(errors({ agents: { security: { approval: [] }, analyst: { approval: ['design'] }, refactor: { approval: [] } } }), []);
  for (const role of ['designer', 'coder', 'tester']) assert.match(errors({ agents: { [role]: { approval: [] } } })[0], new RegExp(`agents\\.${role}\\.approval`));
  // No approved item stands behind a refactoring, so there is nothing it could wait for.
  assert.match(errors({ agents: { refactor: { approval: ['design'] } } })[0], /agents\.refactor\.approval.*must stay empty/);
});

test('sets one value without touching the original', () => {
  const before = { agents: { coder: { effort: 'high' } } };
  assert.deepEqual(withValue(before, 'agents.coder.model', 'claude-opus-5-6'), { agents: { coder: { effort: 'high', model: 'claude-opus-5-6' } } });
  assert.deepEqual(before, { agents: { coder: { effort: 'high' } } });
  assert.deepEqual(withValue({}, 'agents.refactor.enabled', true), { agents: { refactor: { enabled: true } } });
});

test('compares models by version, not by spelling', () => {
  assert.ok(sameModel('claude-opus-5-6[1m]', 'claude-opus-5-6'));
  assert.ok(sameModel('claude-haiku-4-5-20251001', 'claude-haiku-4-5'));
  assert.ok(!sameModel('claude-opus-5-5', 'claude-opus-5-6'));
  assert.ok(!sameModel(undefined, 'claude-opus-5-6'));
});
