/** Connects the decisions of policy.mjs with the events of the program a session runs in. One process runs for each event; harness.mjs brings the events into one form. */
import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRecords } from './after.mjs';
import { instructions, overview } from './agents.mjs';
import { ANSWERS, answers } from './answers.mjs';
import { readStart } from './approval.mjs';
import { isGranted, prepareCard, showCard, SHOW, takeAnswer, takePhrase, turnEnded } from './cards.mjs';
import { defaults, ROLES, values } from './config.mjs';
import { currentBranch, locate, pushSettings } from './git.mjs';
import { hubOf, isPublic, together } from './github.mjs';
import { takeOver } from './handover.mjs';
import { fromHarness, HARNESSES, mainOf, toHarness } from './harness.mjs';
import { checkCommand, checkModel, checkRun, checkSpawn, checkStart, checkTool, checkWrite, limitsOf, mayWrite, settingsFor, writtenFiles } from './policy.mjs';
import { changeSession, focusOf, lastOverrides, openProject, readProject, readSession, SETTINGS, writeRoles } from './project.mjs';
import { quit } from './run.mjs';
import { begin, claim, goOn, inspect, keepWatching, news, openTasks, readRun, readRuns, saveCommand, saveRun, saveTask, settle, tokensOf, watch } from './runs.mjs';
import { leavesRunning } from './shell.mjs';
import { skillProblem, skillsOf } from './skills.mjs';
import { PERMISSION, settingsWarning } from './spoken.mjs';
import { listWork, recordRun } from './work.mjs';

const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const FILE_TOOLS = { Edit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' };
const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
/** The program that started this hook, and after how many seconds the hook gives up. Claude Code is not named, because its file is the older one. */
const [harness, limit] = Object.hasOwn(HARNESSES, process.argv[2] ?? '') ? process.argv.slice(2) : ['claude', process.argv[2]];
const inClaude = harness === 'claude';
const isRole = (name) => name !== 'orchestrator' && ROLES.includes(name);

const say = (event, text) => (text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : null);
const decide = ({ decision, reason }) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
const deny = (reason) => decide({ decision: 'deny', reason });
/** Ends the turn of the subagent the hook runs in. The main session goes on. */
const stop = (reason) => ({ continue: false, stopReason: reason, ...deny(reason) });

/** The folder a path really leads to, also when the file or some folders do not exist yet. */
function reach(path) {
  const rest = [];
  for (let at = path, links = 0; ; ) {
    const entry = lstatSync(at, { throwIfNoEntry: false });
    if (entry?.isSymbolicLink() && !existsSync(at) && links++ < 40) at = resolve(dirname(at), readlinkSync(at));
    else if (entry || dirname(at) === at) {
      const real = existsSync(at) ? realpathSync.native(at) : at;
      return { folder: entry?.isDirectory() || rest.length ? real : dirname(real), path: join(real, ...rest) };
    } else {
      rest.unshift(basename(at));
      at = dirname(at);
    }
  }
}

const within = (folder, path) => {
  const way = relative(folder, path);
  return !isAbsolute(way) && way !== '..' && !way.startsWith(`..${sep}`);
};

/**
 * Why a role may not write this file, or null. The file is judged inside the working copy it is part of.
 * @param portfolio the copy of the portfolio the role works in, if it does. The settings of this project say nothing about the files there
 */
function checkFile(project, input, role, name, portfolio) {
  const { folder, path } = reach(resolve(input.cwd, name));
  const place = locate(folder);
  const judge = (config) => checkWrite({ config, role, path: relative(place.root, path).split(sep).join('/') });
  if (portfolio && place?.root === portfolio) return judge(defaults);
  if (place?.common === project.common) return portfolio ? `This run writes only into the copy of the portfolio: ${portfolio}` : judge(project.config);
  // Outside of the project the usual permissions of Claude Code apply to the main session. A role only needs room for drafts.
  if (role === 'orchestrator' || [input.scratchpad_dir, tmpdir()].some((free) => free && within(reach(free).path, path))) return null;
  return `The ${role} role cannot write outside the project: ${name}. For temporary files use this folder: ${input.scratchpad_dir ?? tmpdir()}`;
}

/** The working copy a tool is used in. */
function workplace(project, input) {
  const place = locate(input.cwd);
  return place?.common === project.common ? place : project;
}

/**
 * A role that starts now.
 * @param start what its start was checked on, just now or when the main session called it: the branch and what the session was on
 */
const newRun = (project, input, start = readSession(project, input.session_id)?.start ?? focusOf(project, input.session_id)) => begin({ id: input.agent_id, role: input.agent_type, session: input.session_id, root: workplace(project, input).root, ...start, config: project.config });

/**
 * Sends a role back to put its files and commands in order, at most twice; after that its result is unusable.
 * @param open its commands that still run and could change files after this look
 */
function review(project, run, open = []) {
  const { problem, files } = inspect(project, run);
  const again = [
    ...(files ? [`While you worked, files changed that you may not write: ${files}. Undo the change if it was yours. If not, leave it and say so in your report.`] : []),
    ...(open.length ? [`A command you started in the background still runs: ${open.join(', ')}. Wait for it or stop it with TaskStop, then give your report again.`] : []),
  ];
  if (again.length && run.corrections < 2) return { again: again.join('\n') };
  return { problem: [problem, ...(open.length ? [`The role ended while its command still ran in the background: ${open.join(', ')}. Files may have changed after the check.`] : [])].filter(Boolean).join(' ') || null };
}

/** Who can read the work items, and the open ones in one line each, so that work an earlier session left is not forgotten. */
async function onGitHub(project) {
  const quick = { ...project, within: 8_000 };
  try {
    const hub = hubOf(quick);
    const [open, items, records] = await together([isPublic(quick), listWork(quick), listRecords(hub)]);
    // Claude Code takes at most 10,000 characters from a hook, and most of them belong to the instructions.
    const list = (entries) => [...entries.slice(0, 5).map(({ number, title }) => `  - #${number} ${title.slice(0, 80)}`), ...(entries.length > 5 ? [`  - and ${entries.length - 5} more`] : [])];
    return [
      `- This repository is ${open ? 'public, everybody can read the work items and their documents' : 'private'}.`,
      ...(items.length ? ['- Open work items (`aw status` shows their stages, `aw resume <no>` goes on with one):', ...list(items)] : ['- No open work items.']),
      ...(records.length ? ['- Open records that hold up a release (`aw status` says which item waits):', ...list(records)] : []),
    ];
  } catch (error) {
    return [`- The open work items could not be read: ${error.message}`];
  }
}

/** What the main session needs to know at its start. */
function briefing({ config, errors, overrides, source, environment }, { ended, hub, chosen, on: { work, portfolio, refactor } }) {
  const list = (settings) => values(settings).map(([path, value]) => `${path} = ${JSON.stringify(value)}`).join(', ');
  return [
    instructions('orchestrator', config, { harness }),
    '## This session\n',
    `- The command \`aw\`: \`node "${join(PLUGIN, 'scripts', 'aw.mjs').replaceAll('\\', '/')}"\``,
    `- Settings: ${source}. Environment: ${environment === 'cloud' ? 'cloud' : 'computer'}.`,
    ...(chosen ? [] : ['- The user has not chosen programs and models yet. Before any work on an item use the skill `agent-workflow:orchestrate`.']),
    ...(list(overrides) ? [`- Temporary settings of this session: ${list(overrides)}`] : []),
    ...[work && `#${work}`, portfolio && `the update of the portfolio, copy ${portfolio}`, refactor && `a refactoring, branch ${refactor}`].filter(Boolean).map((on) => `- This session works on: ${on}`),
    ...skillsOf(config, 'orchestrator').map(({ name, when }) => `- \`${name}\`${inClaude ? '' : ` (\`aw skills ${name}\` says where its files are)`}: ${when}`),
    ...hub,
    ...(list(ended) ? [`- The temporary settings of the last session do not count in this one: ${list(ended)}. Tell the user.`] : []),
    ...(errors.length ? [`\n**The settings are wrong, so no role starts.** Show the user exactly this:\n${errors.map((e) => `- ${e}`).join('\n')}`] : [`\n${overview(config)}`]),
  ].join('\n');
}

/** What was allowed for good since the last look. A program can have done that as well as the user, so the user hears of it. */
function allowances(project, id) {
  if (!inClaude) return '';
  const [session, { allowed }] = [readSession(project, id), answers(project.root)];
  if (!session || JSON.stringify(session.allowed) === JSON.stringify(allowed)) return '';
  changeSession(project, id, { allowed });
  const added = allowed.filter((rule) => !session.allowed?.includes(rule)).slice(0, 10).map((rule) => `\`${String(rule).slice(0, 80)}\``);
  return session.allowed && added.length ? `Permanent permissions were added to ${ANSWERS}: ${added.join(', ')}. If the user chose "don't ask again" at a question, this is expected. Tell them in one sentence; if they did not choose it, they should remove the permission themselves.` : '';
}

const home = (input) => ({ dir: input.home, session: input.session_id });
/** The project of an event. A hook has a minute, so its requests to GitHub get only a part of that. */
function open(input) {
  const project = openProject(home(input));
  return project && { ...project, within: 20_000 };
}

/** Lets the user decide about a command. Claude Code asks them itself; anywhere else they answer with a message, and the command runs when it comes again. */
async function askAbout(project, input, { reason }, command) {
  if (inClaude) return decide({ decision: 'ask', reason });
  const id = input.session_id;
  if (!readSession(project, id)) return deny('The workflow does not know this session yet, so it cannot ask the user. It gets to know it with the next message of the user.');
  const wanted = { command, cwd: input.cwd };
  if (isGranted(project, id, wanted)) return null;
  const { text } = await prepareCard(project, id, 'command', { ...wanted, reason, uses: harness === 'codex' ? 2 : 1 });
  return deny(`The user has to agree to this first. ${SHOW}\n\n${text}`);
}

/** Why a role that has a session to itself may do nothing there, or null. */
function strayRole(project, { agent_id: id, agent_type: role }) {
  const run = project && readRun(project.folder, id);
  return run?.role === role ? null : `There is no record of this run of the ${role} role, so nothing it does can be checked. aw run has to start it.`;
}

/** Reads the settings for a session and prepares the role files, which only Claude Code reads. */
function prepare(input, online = false) {
  const project = readProject({ ...home(input), online });
  return project?.config && inClaude ? { ...project, errors: [...project.errors, ...writeRoles(project).errors] } : project;
}

/** Introduces the workflow to a session. */
async function introduce(event, input, online) {
  const { dir } = home(input);
  const project = prepare(input, online);
  if (project?.notice) return say(event, project.notice);
  if (!project) {
    // A cloud session with several repositories starts in the folder above them.
    const managed = event === 'SessionStart' && !locate(dir) && existsSync(dir) && readdirSync(dir).filter((name) => existsSync(join(dir, name, SETTINGS)));
    return managed && managed.length ? say(event, `The agent system is off in this session: it did not start inside a repository but in the folder above (${managed.join(', ')}). If the user wants the system, the session has to be started with a single repository; tell them.`) : null;
  }
  const id = input.session_id;
  const ended = readSession(project, id) ? {} : lastOverrides(project);
  // A command of the session does not get to know this folder in another way.
  changeSession(project, id, (known) => ({ ...((!known || online) && { openedAt: Date.now() }), ...(!known && { id, root: project.root, startedAt: Date.now(), overrides: {}, ...(inClaude && { allowed: answers(project.root).allowed }) }), harness, scratchpad: input.scratchpad_dir }));
  // After a summary the session goes on with what it knows.
  const hub = input.source === 'compact' ? [] : await onGitHub(project);
  return { ...say(event, briefing(project, { ended, hub, chosen: readSession(project, id)?.chosen, on: focusOf(project, id) })), ...(project.errors.length && { systemMessage: settingsWarning(project.errors) }) };
}

const handlers = {
  SessionStart: (input) => (input.alone ? null : introduce('SessionStart', input, ['startup', 'resume'].includes(input.source))),

  async UserPromptSubmit(input) {
    if (input.alone) return null;
    const project = open(input);
    // The plugin may have been loaded after the session had started; then this is the first chance.
    const first = project && readSession(project, input.session_id) ? null : await introduce('UserPromptSubmit', input);
    const handed = project && takeOver(project, input.session_id, harness, input.prompt ?? '');
    if (first) return handed ? { ...first, ...say('UserPromptSubmit', `${first.hookSpecificOutput.additionalContext}\n\n${handed}`) } : first;
    if (!project) return null;
    prepare(input);
    const typed = inClaude ? null : await takePhrase(project, input.session_id, input.prompt ?? '');
    // A command of the last turn that never reported back was broken off. One in the background or of a helper can go on, and Codex reports any command only when it has ended.
    const files = settle(project, ({ session }) => session === input.session_id, ({ open, agent }) => !open && !agent && harness !== 'codex');
    return say('UserPromptSubmit', [handed, typed, news(project, input.session_id), files, allowances(project, input.session_id)].filter(Boolean).join('\n'));
  },

  async PreToolUse(input) {
    const project = open(input);
    const stray = input.alone && strayRole(project, input);
    if (stray) return stop(stray);
    if (!project) return null;
    const { tool_name: tool, tool_input: call = {}, agent_id: agent } = input;
    const { config, errors, folder } = project;
    const role = agent ? input.agent_type : 'orchestrator';
    const place = workplace(project, input);
    /** Reading it can take a look into a long file, so only a role and what hands out work ask for it. */
    const main = () => ({ harness, chosen: readSession(project, input.session_id)?.chosen, ...mainOf(harness, input) });
    const { model, effort } = inClaude || input.alone ? main() : {};
    const used = { model, effort };

    if (tool === 'Agent') {
      if (!inClaude || input.alone) return decide(checkSpawn({ call, caller: { agent: agent && role, harness } }));
      const start = await readStart(project, input.session_id, place, call.subagent_type);
      const decision = checkSpawn({ ...start, call, caller: { agent: agent && role, ...used, chosen: readSession(project, input.session_id)?.chosen } });
      if (decision?.decision === 'deny') return decide(decision);
      if (isRole(call.subagent_type)) {
        const written = writeRoles(project);
        if (written.errors.length) return deny(written.errors.join('\n'));
        if (written.changed.includes(call.subagent_type)) return deny(`The file of the ${call.subagent_type} role was not as the settings want it and was written again. Claude Code reads it with the next message of the user; start the role then.`);
        // The role begins a moment later. Until then a command can turn the session or the branch to something else, so claim in runs.mjs compares both with these.
        if (readSession(project, input.session_id)) changeSession(project, input.session_id, { start: { ...start.on, branch: start.branch } });
      }
      return decision && decide(decision);
    }

    if (tool === 'AskUserQuestion' && !agent) {
      const card = await showCard(project, input.session_id, input.tool_use_id, call.questions ?? []);
      if (card?.refused) return deny(card.refused);
      if (card) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: PERMISSION.card, updatedInput: { questions: card.questions } } };
    }

    let run = null;
    let start;
    if (agent && isRole(role)) {
      const last = readRun(folder, agent);
      if (last?.endedAt) {
        // A message or another hook makes a role go on that had finished. The rules of a start count for that too.
        if (last.problem) return stop(`This run ended with a problem and cannot go on: ${last.problem} The ${role} role has to be started again.`);
        start = await readStart(project, input.session_id, place, role);
        if (['work', 'portfolio', 'refactor'].some((key) => last[key] !== start.on[key])) return stop(`The session now works on something else, so this run cannot go on. The ${role} role has to be started again.`);
        const refused = checkStart(start);
        // Nobody can be asked about a message to a role, only about its start.
        if (refused) return stop(refused.decision === 'ask' ? `${role} runs only when the user asks for it, and a run that has ended cannot go on. If the user wants it, start the role again; the permission is asked for then.` : refused.reason);
      }
      const begins = !last || Boolean(last.endedAt);
      const known = begins ? await claim(folder, last ? goOn(last, newRun(project, input, { ...start.on, branch: start.branch })) : newRun(project, input)) : last;
      run = { ...known, ...used, ...limitsOf(config, known) };
      saveRun(folder, run);
      if (tool === 'SubagentHandback') {
        const wrong = checkModel({ config, role, ...used });
        const { again, problem } = wrong ? { problem: wrong } : review(project, run);
        saveRun(folder, { ...run, corrections: run.corrections + (again ? 1 : 0), problem: problem ?? null });
        return again ? deny(again) : wrong ? stop(wrong) : null;
      }
      const reason = (begins ? known.problem : null) ?? checkRun({ config, errors, run, runs: readRuns(folder), ...used, now: Date.now() });
      if (reason) {
        await recordRun(project, { ...run, endedAt: Date.now(), problem: reason });
        return stop(reason);
      }
      // Other copies ask before they take over an item somebody works on.
      if (begins) await recordRun(project, run);
    }

    const mine = { ...project, config: settingsFor(config, { role, small: run?.small }) };
    if (call.files === null) return deny('Which files this would change could not be read. Name each one, in a patch with a line such as *** Update File: <path>.');
    const files = call.files ?? (FILE_TOOLS[tool] && call[FILE_TOOLS[tool]] ? [call[FILE_TOOLS[tool]]] : SHELL_TOOLS.includes(tool) ? writtenFiles(call.command ?? '') : []);
    for (const file of files) {
      const reason = checkFile(mine, input, role, file, run?.portfolio);
      if (reason) return deny(reason);
    }
    const text = SHELL_TOOLS.includes(tool) ? call.command ?? '' : '';
    const real = inClaude || /\b(run|choose)\b/.test(text) ? main() : { harness };
    const decision = text && checkCommand({ config, role, text, branch: currentBranch(place), ...(/\bgit\b/.test(text) && pushSettings(place.root)), defaultBranch: project.defaultBranch, portfolio: run?.portfolio, main: real });
    if (decision?.decision === 'deny') return decide(decision);
    // Only a hook gets to know it, and the command tells the user.
    if (!agent && /\bchoose\b/.test(text)) changeSession(project, input.session_id, (known) => known && { runs: { model: real.model, effort: real.effort } });
    const refused = tool === 'Skill' ? skillProblem(config, role, call.skill) : checkTool(tool, call);
    if (refused) return deny(refused);
    // The files of a role are looked at when it ends. Everybody else is looked at command by command.
    if (decision && input.alone) return deny(`The user has to agree to this, and nobody can ask them while the role works. Say in your report that you need it. The question would be: ${decision.reason}`);
    const question = decision ? await askAbout(project, input, decision, text) : null;
    if (question && !inClaude) return question;
    if (text && !(agent && isRole(role)) && mayWrite(text)) watch(project, { id: input.tool_use_id ?? String(Date.now()), session: input.session_id, agent, root: place.root, text });
    if (question) return question;
    return agent ? null : say('PreToolUse', news(project, input.session_id));
  },

  async SubagentStart(input) {
    const project = isRole(input.agent_type) ? open(input) : null;
    // One that is known goes on; its next tool call checks whether it may.
    if (project && !readRun(project.folder, input.agent_id)) await recordRun(project, await claim(project.folder, newRun(project, input)));
    return null;
  },

  async SubagentStop(input) {
    const project = isRole(input.agent_type) && input.agent_id ? open(input) : null;
    const run = project && readRun(project.folder, input.agent_id);
    if (!run) return null;
    const real = input.alone ? mainOf(harness, input) : { model: input.model, effort: input.effort?.level };
    const used = { model: real.model ?? run.model, effort: real.effort ?? run.effort };
    const wrong = run.problem ?? checkModel({ config: project.config, role: run.role, ...used });
    // What a role of its own leaves running ends with its program, and aw looks at the files once more after that.
    const { again, problem } = wrong ? { problem: wrong } : review(project, run, input.alone ? [] : openTasks(project.folder, run.id, input.background_tasks));
    if (again) {
      saveRun(project.folder, { ...run, ...used, corrections: run.corrections + 1 });
      return { decision: 'block', reason: again };
    }
    if (input.alone) saveRun(project.folder, { ...run, ...used, problem: problem ?? null, checked: true });
    if (input.alone) return null;
    await recordRun(project, { ...run, ...used, endedAt: run.endedAt ?? Date.now(), problem: problem ?? null, tokens: tokensOf(input.agent_transcript_path) ?? run.tokens });
    return null;
  },

  /** A role that ends with an API error, such as a model that does not exist, never reaches SubagentStop. */
  async StopFailure(input) {
    const project = isRole(input.agent_type) && input.agent_id ? open(input) : null;
    const run = project && readRun(project.folder, input.agent_id);
    if (run) await recordRun(project, { ...run, model: input.model ?? run.model, effort: input.effort?.level ?? run.effort, endedAt: Date.now(), problem: `Stopped by an API error (${input.error}): ${input.last_assistant_message ?? 'no details'}` });
    return null;
  },

  async PostToolUse(input) {
    const project = input.alone ? null : open(input);
    if (!project) return null;
    if (input.tool_name === 'AskUserQuestion') return say('PostToolUse', await takeAnswer(project, input.session_id, input.tool_use_id, input.tool_response));
    const { status, agentId, backgroundTaskId, taskId = backgroundTaskId } = input.tool_response ?? {};
    if (SHELL_TOOLS.includes(input.tool_name)) {
      const { command = '', run_in_background: aside } = input.tool_input ?? {};
      const listed = Boolean(taskId || aside || input.tool_name === 'Monitor');
      if (input.agent_id && isRole(input.agent_type)) {
        if (listed) saveTask(project.folder, { id: input.tool_use_id, agent: input.agent_id, task: taskId });
        return null;
      }
      const open = listed || leavesRunning(command);
      if (open) keepWatching(project, input.tool_use_id, taskId);
      const files = settle(project, ({ id }) => id === input.tool_use_id, () => !open);
      // A helper only reads. The main session has to know as well when it did not.
      if (files && input.agent_id) saveCommand(project.folder, { id: `${input.tool_use_id}-told`, session: input.session_id, problem: files });
      return say(input.hook_event_name, files);
    }
    const run = agentId && readRun(project.folder, agentId);
    // A role that was stopped by a hook or by an error may never have reached its own end.
    if (run && status === 'completed' && !run.endedAt) await recordRun(project, { ...run, endedAt: Date.now(), problem: run.problem ?? inspect(project, run).problem });
    const files = settle(project, ({ session, problem }) => session === input.session_id && problem);
    return say('PostToolUse', [news(project, input.session_id), files, allowances(project, input.session_id)].filter(Boolean).join('\n'));
  },

  /** A command that failed can have changed files before. */
  PostToolUseFailure: (input) => handlers.PostToolUse(input),

  /** The end of a turn of the main session. Only here Claude Code says which tasks still run. */
  Stop(input) {
    if (!inClaude) {
      const project = open(input);
      if (project) turnEnded(project, input.session_id);
      return null;
    }
    const tasks = input.background_tasks;
    const project = Array.isArray(tasks) ? open(input) : null;
    if (!project) return null;
    const ended = ({ open, task, agent }) => !(open && !task) && !tasks.some(({ id, type }) => id === task || (agent && type !== 'shell'));
    return say('Stop', settle(project, (command) => command.session === input.session_id && ended(command)));
  },
};

let text = '';
for await (const chunk of process.stdin) text += chunk;
let input = JSON.parse(text);
let isRead = false;
let answer;
let late = false;
/** Claude Code and Copilot let a call through when its hook takes too long. So the hook gives up before that, after the seconds the file in hooks/ gives it. */
const giveUp = (seconds) => new Promise((_, reject) => {
  setTimeout(() => { late = true; reject(new Error('The check did not finish in time. If GitHub is slow, try again a little later.')); }, seconds * 1000).unref();
});
try {
  input = fromHarness(harness, input);
  isRead = true;
  const work = handlers[input.hook_event_name]?.(input);
  answer = await (limit ? Promise.race([work, giveUp(Number(limit))]) : work);
} catch (error) {
  // Reading and talking go on when a hook breaks, but nothing starts, changes or leaves this computer unchecked.
  const risky = input.hook_event_name === 'PreToolUse' && (!isRead || ['Agent', 'AskUserQuestion'].includes(input.tool_name) || input.tool_name in FILE_TOOLS || SHELL_TOOLS.includes(input.tool_name) || input.tool_name.startsWith('mcp__'));
  if (risky) answer = deny(`The hook of agent-workflow could not run, so this was stopped: ${error.message}`);
  else {
    console.error(`agent-workflow: ${error.stack}`);
    // Codex and Copilot would take it as a refusal.
    process.exitCode = inClaude || input.hook_event_name !== 'PreToolUse' ? 1 : 0;
  }
}
// A request that is still on its way would keep this program running until its time is over.
const end = () => late && quit(process.exitCode ?? 0);
const told = toHarness(harness, answer);
if (told) process.stdout.write(JSON.stringify(told), end);
else end();
