import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { instructions, overview, render, writeAgents } from '../scripts/agents.mjs';
import { resolve, ROLES, withValue } from '../scripts/config.mjs';

const configured = (path, value) => resolve({ project: path ? withValue({ version: 1 }, path, value) : { version: 1 }, environment: 'local' }).config;
const config = configured();

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'aw-agents-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q', root]);
  const file = (role) => join(root, '.claude', 'agents', `${role}.md`);
  return { root, file, read: (role) => readFileSync(file(role), 'utf8'), write: (config) => writeAgents(root, join(root, '.git', 'info', 'exclude'), config) };
}

test('every role has instructions and the orchestrator text fits into a hook', () => {
  for (const role of ROLES) assert.ok(instructions(role, config).length > 900, role);
  // A hook may add 10,000 characters. The state of a busy session takes about 2,000 of them, see hook.test.mjs.
  assert.ok(instructions('orchestrator', config).length <= 7_700);
});

test('the roles share the common rules and learn where they may write', () => {
  assert.match(instructions('coder', config), /Never push to the default branch[\s\S]*You may change files that match[\s\S]*!\.github\/\*\*/);
  assert.match(instructions('security', config), /You may not change any file/);
  assert.doesNotMatch(instructions('orchestrator', config), /You are one role/);
});

test('a writing role that Codex runs learns that the workflow commits for it', () => {
  const told = (role, provider) => /cannot write to Git[^]*`Commit: `/.test(instructions(role, configured(`agents.${role}.provider`, provider)));
  // The text of the documentation role says it already.
  assert.deepEqual(ROLES.slice(1).filter((role) => !told(role, 'openai')), ['reviewer', 'security', 'documentation']);
  assert.deepEqual(ROLES.slice(1).filter((role) => told(role, 'anthropic')), []);
});

test('the agent file carries the configured model, effort, tools and turns', () => {
  const text = render('coder', withValue(config, 'agents.coder', { ...config.agents.coder, model: 'claude-opus-5-6[1m]', effort: 'xhigh', maxTurns: 7, tools: ['Read', 'Bash'] }));
  const [, header, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  const fields = Object.fromEntries(header.split('\n').map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 2)]));
  // Windows without Git Bash offers PowerShell instead of Bash. Who can start a program has to be able to stop it.
  assert.deepEqual({ ...fields, description: undefined }, { name: 'coder', description: undefined, model: '"claude-opus-5-6[1m]"', effort: 'xhigh', maxTurns: '7', tools: 'Read, Bash, PowerShell, TaskStop' });
  assert.match(JSON.parse(fields.description), /unit tests/);
  assert.match(body, /# Coder/);
});

test('writes the enabled Claude roles, and git does not see them', (t) => {
  const { root, file, write } = repository(t);
  assert.deepEqual(write(configured()).errors, []);
  assert.deepEqual(ROLES.filter((role) => existsSync(file(role))), ['analyst', 'designer', 'coder', 'tester', 'security', 'devops']);
  assert.equal(execFileSync('git', ['-C', root, 'status', '--porcelain', '-uall'], { encoding: 'utf8' }), '');
  const exclude = readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8');
  assert.deepEqual(write(configured()).changed, []);
  assert.equal(readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8'), exclude);
});

test('a changed setting rewrites the file and a disabled role loses it', (t) => {
  const { file, read, write } = repository(t);
  write(configured());
  write(configured('agents.coder.effort', 'max'));
  assert.match(read('coder'), /\neffort: max\n/);
  assert.deepEqual(write(configured('agents.coder.enabled', false)).changed, ['coder']);
  assert.equal(existsSync(file('coder')), false);
  write(null);
  assert.equal(existsSync(file('analyst')), false);
});

test('a file that was tampered with is written again and named', (t) => {
  const { file, read, write } = repository(t);
  write(configured());
  const original = read('coder');
  writeFileSync(file('coder'), original.replace('Never push', 'Always push'));
  assert.deepEqual(write(configured()), { errors: [], changed: ['coder'] });
  assert.equal(read('coder'), original);
});

test('the overview shows who runs each role and in which state', () => {
  const text = overview(configured('agents.analyst.mode', 'manual'));
  assert.match(text, /\| coder \| Claude \| claude-opus-5-6 \| xhigh \| açık \|/);
  assert.match(text, /\| documentation \| Codex \| gpt-6\.3-astra \| xhigh \| açık \|/);
  assert.match(text, /\| analyst .* yalnızca istenince \|/);
  assert.match(text, /\| refactor .* kapalı \|/);
});

test('a file written by hand is kept and reported', (t) => {
  const { root, file, read, write } = repository(t);
  mkdirSync(join(root, '.claude', 'agents'), { recursive: true });
  writeFileSync(file('coder'), '---\nname: coder\ndescription: mine\n---\nMine.\n');
  writeFileSync(file('refactor'), '---\nname: refactor\ndescription: mine\n---\nMine.\n');
  const { errors } = write(configured());
  write(null);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\.claude\/agents\/coder\.md/);
  assert.match(read('coder'), /Mine/);
  assert.match(read('refactor'), /Mine/);
});
