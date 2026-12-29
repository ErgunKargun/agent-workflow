/** Adds the files of the workflow to a project and keeps everything that is already there. */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RELEASE, TESTS } from './after.mjs';
import { defaults, parseSettings, resolve, valueAt, values, withValue } from './config.mjs';
import { currentBranch, defaultBranch, locate } from './git.mjs';
import { SETTINGS } from './project.mjs';
import { FOLDER, readWorkflows, survey, template, workflowProblems } from './workflows.mjs';

const CLAUDE = '.claude/settings.json';
/** The names Dependabot has for package managers, with the files in the root of a project that show one. */
const MANAGERS = {
  npm: ['package.json'], gradle: ['build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts'], maven: ['pom.xml'], pip: ['requirements.txt', 'pyproject.toml'], gomod: ['go.mod'],
  cargo: ['Cargo.toml'], bundler: ['Gemfile'], composer: ['composer.json'], pub: ['pubspec.yaml'], swift: ['Package.swift'], docker: ['Dockerfile'],
};
const updates = (manager) => `  - package-ecosystem: ${manager}
    directory: /
    schedule:
      interval: weekly
    cooldown:
      default-days: 7
    groups:
      ${manager}:
        update-types: [minor, patch]
`;

/**
 * Compares the project's settings for Claude Code with those the workflow needs.
 * @returns {{ settings: object, missing: [string, unknown][], other: [string, unknown][] }} `other` are values the project sets differently
 */
export function compareClaude(root) {
  const path = join(root, CLAUDE);
  let settings = {};
  try {
    if (existsSync(path)) settings = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${CLAUDE} is not valid JSON. Correct it first.`);
  }
  const wanted = values(JSON.parse(template('settings.json')));
  return { settings, missing: wanted.filter(([key]) => valueAt(settings, key) === undefined), other: wanted.filter(([key, value]) => ![undefined, value].includes(valueAt(settings, key))) };
}

/** @returns {{ done: string[], left: string[] }} what was done and what somebody still has to do, one sentence each */
export function init(root) {
  const { settings, missing, other } = compareClaude(root);
  const [added, kept] = [[], []];
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); added.push(path); };
  const add = (path, text) => (existsSync(join(root, path)) ? kept.push(path) : put(path, text));

  add(SETTINGS, template('config.json'));
  if (missing.length) put(CLAUDE, `${JSON.stringify(missing.reduce((all, [key, value]) => withValue(all, key, value), settings), null, 2)}\n`);
  else kept.push(CLAUDE);

  const rules = template('AGENTS.review.md');
  const agents = join(root, 'AGENTS.md');
  if (!existsSync(agents)) put('AGENTS.md', rules);
  else if (readFileSync(agents, 'utf8').includes(rules.split('\n')[0])) kept.push('AGENTS.md');
  else {
    appendFileSync(agents, `\n${rules}`);
    added.push('AGENTS.md (the review rules were added at its end)');
  }
  add('CLAUDE.md', '@AGENTS.md\n');

  const branch = defaultBranch(root, { online: true })?.branch ?? currentBranch(locate(root)) ?? 'master';
  const { config: wanted, errors } = resolve({ project: parseSettings(readFileSync(join(root, SETTINGS), 'utf8')) });
  const config = errors.length ? defaults : wanted;
  // A project has one gate and one job that builds and tests it, whatever their files are called.
  const { gate, forPulls } = survey(readWorkflows(root));
  const ci = forPulls.find(({ jobs }) => jobs.includes('check'));
  const workflow = (name) => add(`${FOLDER}/${name}`, template(name).replace('branches: [master]', () => `branches: [${branch}]`).replace('workflows: [CI, Label]', () => `workflows: [${ci ? JSON.stringify(ci.name) : 'CI'}, Label]`));
  if (!ci) workflow('ci.yml');
  if (!gate) workflow('review-gate.yml');
  workflow('label.yml');
  workflow(TESTS);
  if (config.release.enabled) workflow(RELEASE);

  const has = (folder, pattern) => existsSync(join(root, folder)) && readdirSync(join(root, folder)).some((name) => pattern.test(name));
  if (!has('.github', /^dependabot\.ya?ml$/)) {
    const managers = Object.keys(MANAGERS).filter((name) => MANAGERS[name].some((file) => existsSync(join(root, file))));
    put('.github/dependabot.yml', template('dependabot.yml') + managers.map(updates).join(''));
  }
  // GitHub looks for it in these three places, in any case.
  if (!['.github', '.', 'docs'].some((folder) => has(folder, /^pull_request_template(\.\w+)?$/i))) put('.github/pull_request_template.md', template('pull_request_template.md'));

  return {
    done: [...(added.length ? [`Added: ${added.join(', ')}`] : []), ...(kept.length ? [`Was there already and stays as it is: ${kept.join(', ')}`] : [])],
    left: [
      ...errors.map((error) => `${SETTINGS} is invalid: ${error}`),
      ...other.map(([key, value]) => `${CLAUDE} has ${key} = ${JSON.stringify(valueAt(settings, key))}. The system expects ${JSON.stringify(value)}; the value was not changed.`),
      ...workflowProblems(readWorkflows(root), config),
      ...(readFileSync(agents, 'utf8').includes('.agentic/work/') ? [] : ['AGENTS.md does not mention the approved documents, so Codex does not review a pull request against them. The missing line is in AGENTS.review.md among the templates.']),
    ],
  };
}
