#!/usr/bin/env node
/** The command of the workflow. The orchestrator runs it for the user, who can run it as well. */
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { commitMessage, instructions, overview } from './agents.mjs';
import { readStart } from './approval.mjs';
import { commitFiles, openChanges } from './branches.mjs';
import { installedPlugins } from './claude.mjs';
import { bullets, current, input, needHooks, refuse, say, session, table } from './cli.mjs';
import { runCodex } from './codex.mjs';
import { isCommon, ROLES, values, withValue } from './config.mjs';
import { examine, modelProblems } from './doctor.mjs';
import * as extras from './extras.mjs';
import { commitDocs } from './flow.mjs';
import { currentBranch, locate } from './git.mjs';
import { init } from './init.mjs';
import * as items from './items.mjs';
import { isTyped } from './harness.mjs';
import { changesSomething, checkRun, checkStart, howToSwitch } from './policy.mjs';
import { changeSession, readProject, readSession, withOverrides, writeRoles } from './project.mjs';
import { publish } from './publish.mjs';
import { unlessDone } from './run.mjs';
import { begin, claim, inspect, readRun, readRuns, saveRun, writtenBy } from './runs.mjs';
import { describe, installCommands, missingSkills, skillRows, SKILLS } from './skills.mjs';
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
  aw run <role>                  runs a Codex role; reads its task from standard input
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

async function runRole(role) {
  const project = current();
  const { config, errors, folder, root } = project;
  if (role !== 'orchestrator' && config.agents[role]?.provider === 'anthropic') refuse(`The ${role} role runs with Claude; the Agent tool of Claude Code starts it.`);
  // Whether the user wants a role that only runs on request was asked by the hook.
  const ready = await readStart(project, session, project, role);
  const refused = checkStart(ready);
  if (refused?.decision === 'deny') refuse(refused.reason);
  const task = await input() || refuse('The task is empty. Give it on standard input.');

  const settings = config.agents[role];
  const { model, effort } = settings;
  const { work, portfolio } = ready.on;
  let run = { ...begin({ id: `codex-${randomUUID().slice(0, 8)}`, role, session: session ?? 'terminal', root, ...ready.on, branch: ready.branch, config }), model, effort };
  const done = unlessDone(() => saveRun(folder, { ...run, endedAt: Date.now(), problem: 'Stopped before it was done.' }));
  run = await claim(folder, run);
  await recordRun(project, run);
  const late = run.problem ?? checkRun({ config, errors, run, runs: readRuns(folder), model, effort, now: Date.now() });
  const answer = late ? { problem: late } : await runCodex({ prompt: `${instructions(role, config)}\n## Your task\n\n${task}`, model, effort, writes: settings.write.length > 0, cwd: portfolio ?? root, deadline: run.startedAt + settings.timeoutMinutes * 60_000 });
  let problem = [answer.problem, inspect(project, run).problem].filter(Boolean).join('\n') || null;
  /** Its sandbox keeps the role from committing. Pages that are not in order would only come back from the review. */
  const commit = async () => {
    if (role === 'documentation') return work ? commitDocs(project, work) : { files: [], problems: [] };
    const files = writtenBy(project, run, openChanges(root));
    const branch = currentBranch(locate(root));
    if (files.length === 0) return { files, problems: [] };
    if (!branch || ['master', 'main', project.defaultBranch].includes(branch)) return { files: [], problems: [`No work branch is checked out in this copy (${branch ?? 'no branch'}). The files are still there: ${files.join(', ')}`] };
    await commitFiles(root, files, commitMessage(answer.text) ?? `chore: ${role}${work ? ` for #${work}` : ''}`);
    return { files, problems: [] };
  };
  const { files, problems } = problem || portfolio || settings.write.length === 0 ? { files: [], problems: [] } : await commit().catch((error) => ({ files: [], problems: [error.message] }));
  if (problems.length) problem = `No ${role === 'documentation' ? 'page' : 'file'} was committed, this has to be corrected first:\n${bullets(problems)}`;
  done();
  const endedAt = Date.now();
  const { tokens = null } = answer;
  await recordRun(project, { ...run, endedAt, problem, tokens, told: true });
  if (problem) refuse(`The result of the ${role} role cannot be used: ${problem}`);
  say(answer.text, '', '---', ...(files.length ? [`${role === 'documentation' ? 'Checked and committed' : 'Committed'}: ${files.join(', ')}`] : []), `${role}: ${model}, ${effort}, ${minutes(run, endedAt)}, ${tokens ? `${tokens.in} tokens in, ${tokens.cached} from the cache, ${tokens.out} out` : 'number of tokens unknown'}`);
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
    const { config } = current();
    if (name && !Object.hasOwn(SKILLS, name)) refuse(`${name} is not in the registry. The skills there: ${Object.keys(SKILLS).join(', ')}`);
    const plugins = await installedPlugins();
    if (name) return say(describe(name, config, plugins));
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

  run: ([role]) => (role ? runRole(role) : refuse(USAGE)),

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
    if (name !== 'init' && changesSomething([name, ...args])) needHooks();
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
