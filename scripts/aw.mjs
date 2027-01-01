#!/usr/bin/env node
/** The command of the workflow. The orchestrator runs it for the user, who can run it as well. */
import { fileURLToPath } from 'node:url';
import { overview } from './agents.mjs';
import { installedPlugins } from './claude.mjs';
import { bullets, current, input, needHooks, refuse, say, session, table } from './cli.mjs';
import { isCommon, ROLES, values, withValue } from './config.mjs';
import { examine, modelProblems } from './doctor.mjs';
import * as extras from './extras.mjs';
import { locate } from './git.mjs';
import { init } from './init.mjs';
import * as items from './items.mjs';
import { isTyped } from './harness.mjs';
import { changesSomething, howToSwitch } from './policy.mjs';
import { changeSession, readProject, readSession, withOverrides, writeRoles } from './project.mjs';
import { publish } from './publish.mjs';
import { runRole } from './role.mjs';
import { readRun, readRuns } from './runs.mjs';
import { bringSkills } from './skill-files.mjs';
import { BROUGHT, describe, installCommands, missingSkills, skillRows, SKILLS, skillsOf } from './skills.mjs';
import { recordRun } from './work.mjs';
import { rulesetFor } from './workflows.mjs';

const USAGE = `Usage:
  aw init                        adds the missing files of the system to this project and touches none that is there
  aw doctor                      checks the installation, the settings on GitHub and the models
  aw ruleset                     prints the rules that protect the default branch; the user imports them on GitHub
  aw agents                      shows the roles with their models and efforts
  aw skills [name]               shows the skills: whether they are on, who uses them when, whether they are installed
  aw config                      shows the settings in force
  aw config set <path> <value>   changes a setting for this session, for example agents.coder.effort max
                                 (settings that depend on each other can be given together)
  aw config publish              opens the pull request that keeps the settings of the session
  aw run <role>                  runs a role in the program its settings name; reads its task from standard input
  aw runs                        shows the last runs of the roles
  aw runs end <id>               closes the record of a run that was broken off

Work items:
${items.USAGE}

Portfolio and refactoring:
${extras.USAGE}`;

const listed = (settings) => values(settings).map(([path, value]) => `${path} = ${JSON.stringify(value)}`);

/** What the user should know about the settings before looking at them. */
const remarks = ({ errors, overrides }) => [
  ...(errors.length ? [`The settings are wrong, so no role starts:\n${bullets(errors)}`, ''] : []),
  ...(listed(overrides).length ? [`Only for this session:\n${bullets(listed(overrides))}`, ''] : []),
];

/** `max` stays a text, `true`, `60` and `["Read"]` become what they look like. */
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function set(args) {
  if (args.length === 0 || args.length % 2) refuse(USAGE);
  const project = current();
  const known = readSession(project, session) ?? refuse('A temporary setting belongs to an open session; the orchestrator runs this command there.');
  let overrides = project.overrides;
  for (let i = 0; i < args.length; i += 2) overrides = withValue(overrides, args[i], parse(args[i + 1]));
  const next = withOverrides(project, overrides);
  const wrong = next.errors.filter((error) => !project.errors.includes(error));
  if (wrong.length) refuse(`The settings did not change:\n${bullets(wrong)}`);
  const changed = ROLES.filter((role) => next.config.agents[role].enabled && ['enabled', 'provider', 'model', 'effort'].some((key) => next.config.agents[role][key] !== project.config.agents[role][key]));
  const problems = await modelProblems(changed.map((role) => next.config.agents[role]));
  if (problems.length) refuse(`The settings did not change, because the role cannot work with this:\n${bullets(problems)}\nThe user decides which model and effort to use.`);

  changeSession(project, session, { overrides });
  // The files belong where the session looks for them. This command may run in another worktree.
  const { errors } = isTyped(known) ? { errors: [] } : writeRoles(next, known.root);
  say(...remarks({ ...next, errors: [...next.errors, ...errors] }), 'In force from the next message of the user until this session ends. To keep it: aw config publish');
  const paths = args.filter((_, i) => i % 2 === 0);
  const shared = paths.filter(isCommon);
  if (shared.length) say(`The gate and the checks on GitHub do not know the settings of a session. ${shared.join(', ')} changes there only when this pull request is merged.`);
  if (paths.some((path) => path.startsWith('skills.'))) say('aw skills shows whether the skill is installed.');
  if (changed.includes('orchestrator')) say(`The user changes the main session: ${[...new Set(Object.values(howToSwitch(next.config, known.harness)))].join(', then ')}`);
}

async function work(role) {
  const { text, committed, missing, denied, run, credits } = await runRole(current(), session, role, input);
  const { model, effort, tokens } = run;
  say(text, '', '---',
    ...(committed.length ? [`${role === 'documentation' ? 'Checked and committed' : 'Committed'}: ${committed.join(', ')}`] : []),
    ...(denied.length ? [`Refused, because nobody could be asked: ${denied.map(({ name, input: call }) => `${name} ${call?.command ?? call?.file_path ?? ''}`.trim().slice(0, 120)).join('; ')}`] : []),
    ...(missing.length ? [`It worked without these skills: ${missing.join(', ')}`] : []),
    [`${role}: ${model}`, effort, minutes(run), tokens ? `${tokens.in} tokens in, ${tokens.cached} from the cache, ${tokens.out} out` : 'number of tokens unknown', ...(credits === null ? [] : [`${credits} AI credits`])].join(', '));
}

const minutes = (run, end = run.endedAt ?? Date.now()) => `${Math.max(1, Math.round((end - run.startedAt) / 60_000))} min`;

const commands = {
  init() {
    const { root } = locate(process.cwd()) ?? refuse('This folder is not a Git repository.');
    const { done, left } = init(root);
    say(done, ...(left.length ? ['', `Still to do:\n${bullets(left)}`, `Examples of the jobs: ${fileURLToPath(new URL('../templates', import.meta.url))}`] : []), '', 'Once the files are on the default branch, new sessions start with the system. aw doctor shows what is missing on GitHub.');
  },

  ruleset() {
    const { rules, errors } = current();
    if (errors.length) refuse(`The settings are invalid:\n${bullets(errors)}`);
    say(JSON.stringify(rulesetFor(rules.checks), null, 2));
  },

  async doctor() {
    const found = readProject({ dir: process.cwd(), session, online: true });
    const results = await examine({ root: locate(process.cwd())?.root, found });
    for (const { name, problems, note } of results) say(problems.length ? `✗ ${name}\n${bullets(problems).replace(/^/gm, '  ')}` : note ? `– ${name}: ${note}` : `✓ ${name}`);
    if (results.some(({ problems }) => problems.length)) process.exitCode = 1;
  },

  agents() {
    const project = current();
    say(...remarks(project), overview(project.config));
  },

  async skills([name]) {
    const project = current();
    const { config, folder } = project;
    if (name && !Object.hasOwn(SKILLS, name)) refuse(`${name} is not in the registry. The skills there: ${Object.keys(SKILLS).join(', ')}`);
    const typed = isTyped(readSession(project, session));
    const plugins = typed ? BROUGHT : await installedPlugins();
    if (name) say(describe(name, config, plugins));
    if (name && typed && skillsOf(config, 'orchestrator').some((skill) => skill.name === name)) {
      const { files: { [name]: place }, missing: [failed] } = await bringSkills(folder, [name]);
      say('', place ? `To use it, read ${place.file ?? `the SKILL.md of the part you need, in ${place.folder}`}` : `Its files could not be brought: ${failed}`);
    }
    if (name) return null;
    const missing = missingSkills(config, plugins);
    return say(table(['Skill', 'State', 'Roles', 'Review', 'Installed'], skillRows(config, plugins)), '', ...(missing.length ? [
      'The user installs those that are on but not installed. On the computer:', '', ...installCommands(missing, plugins), '',
      'Cloud sessions use the plugins added to the account: add the marketplace ErgunKargun/agent-workflow under claude.ai/customize/plugins. A plugin added there also shows up on the computer.', '',
    ] : []), 'More about one skill: aw skills <name>');
  },

  async config([action, ...args]) {
    if (action === 'set') return set(args);
    if (action === 'publish') {
      const { url, others } = await publish(current(true));
      return say(`The pull request is ready: ${url}`, 'Once the user has merged it, it stays in force for new sessions.', ...(others.length ? [`Older pull requests that change the settings are open as well; close them once the new one is merged:\n${bullets(others)}`] : []));
    }
    if (action) refuse(USAGE);
    const project = current();
    return say(`Source: ${project.source}. Environment: ${project.environment === 'cloud' ? 'cloud' : 'computer'}.`, '', ...remarks(project), JSON.stringify(project.config, null, 2));
  },

  run: ([role]) => (role ? work(role) : refuse(USAGE)),

  async runs([action, id]) {
    const project = current();
    const { folder } = project;
    if (action === 'end') {
      const run = (id && readRun(folder, id)) ?? refuse(`There is no such run: ${id ?? 'no id given'}`);
      if (run.endedAt) return say(`${run.role} (${id}) has already ended.`);
      await recordRun(project, { ...run, endedAt: Date.now(), problem: 'Its record was closed by hand.', told: true });
      return say(`The record of ${run.role} (${id}) is closed.`);
    }
    if (action) refuse(USAGE);
    const last = readRuns(folder).sort((a, b) => b.startedAt - a.startedAt).slice(0, 10);
    const state = (run) => (!run.endedAt ? 'running' : run.problem ? `problem: ${run.problem.split('\n')[0]}` : 'done');
    return say(last.length ? table(['Role', 'Id', 'Model', 'Effort', 'Time', 'State'], last.map((run) => [run.role, run.id, run.model ?? '?', run.effort ?? '?', minutes(run), state(run)])) : 'No role has worked yet.');
  },
};

Object.assign(commands, items.commands, extras.commands);
const [name, ...args] = process.argv.slice(2);
try {
  if (Object.hasOwn(commands, name ?? '')) {
    if (name !== 'init' && (changesSomething([name, ...args]) || (name === 'skills' && args.length))) needHooks();
    await commands[name](args);
  } else {
    say(USAGE);
    process.exitCode = name === undefined || /^(help|-h|--help)$/.test(name) ? 0 : 1;
  }
} catch (error) {
  // An error of our own explains itself; any other is a defect, so the place matters.
  console.error(error.constructor === Error ? error.message : error.stack);
  process.exitCode = 1;
}
