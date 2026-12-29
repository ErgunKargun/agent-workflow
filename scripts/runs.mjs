/** The record of every role that worked in this repository, whichever program ran it. */
import { readFileSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { changedCopies, changedSince, snapshot } from './changes.mjs';
import { readDocument } from './documents.mjs';
import { currentBranch, locate } from './git.mjs';
import { checkChanges, checkWrite, guardsOf, limitsOf, settingsFor } from './policy.mjs';
import { focusOf } from './project.mjs';
import { versionOf } from './record.mjs';
import { isLocked, readFolder, readJson, withLock, writeJson } from './store.mjs';

const file = (folder, id) => join(folder, 'runs', `${id.replace(/[^\w-]/g, '_')}.json`);
export const readRun = (folder, id) => readJson(file(folder, id));
export const readRuns = (folder) => readFolder(join(folder, 'runs'));
export const saveRun = (folder, run) => writeJson(file(folder, run.id), run);

/**
 * A role that starts now, together with what the settings allow it.
 * @param work the number of the work item it belongs to
 * @param small whether that item is a small job
 * @param portfolio the copy of the portfolio it works in instead of an item
 * @param refactor the branch of the refactoring it works on instead of an item
 * @param branch what the working copy showed when the start was checked
 */
export function begin({ id, role, session, root, work = null, small = false, portfolio = null, refactor = null, branch, config }) {
  const startedAt = Date.now();
  return {
    id, role, session, root, work, small, portfolio, refactor, branch, startedAt, endedAt: null, ...limitsOf(config, { role, small, portfolio, startedAt }), guards: guardsOf(config),
    earlier: 0, model: null, effort: null, tokens: null, corrections: 0, problem: null, told: false,
  };
}

/** Why what a run has left may not be sent yet, or null. */
export const unfinished = (run) => (!run ? 'has not worked on this branch yet' : !run.endedAt ? 'is still at work' : run.problem ? `ended with a problem: ${run.problem}` : null);

/** The run that was started last among those that `belongs` picks. */
export const lastRun = (folder, belongs) => readRuns(folder).filter(belongs).sort((a, b) => a.startedAt - b.startedAt).at(-1);

/**
 * A role that had finished and goes on. Its time, its files and its limits are judged from here; `earlier` keeps the time it already used.
 * @param now the run as it would be if the role started now, because its item can have been approved anew since
 */
export const goOn = ({ earlier, startedAt, endedAt, tokens }, now) => ({ ...now, earlier: earlier + endedAt - startedAt, tokens });

/** Lets only one process at a time change the branch of a working copy or start a role there. */
const inCopy = (root, action) => withLock(join(locate(root).gitDir, 'agentic'), 'copy', action);
/** A step for a project that changes the branch of its working copy or needs it to stay as it is. */
export const alone = (step) => (project, ...more) => inCopy(project.root, () => step(project, ...more));

/** Held while the copy of the portfolio is built, sent and removed. What a role wrote there meanwhile would be lost. */
const SENDING = 'portfolio-copy';
export const isSending = (folder) => isLocked(folder, SENDING);
export const whileSending = (folder, action) => withLock(folder, SENDING, action);
/** The run that was started last, once none can be on its way there any more. With the lock above no later one begins. */
export const settledRun = (folder, belongs) => withLock(folder, 'runs', () => lastRun(folder, belongs));

/** Why a run may not begin although its start was allowed a moment ago, or null. */
function overtaken(folder, run) {
  const place = locate(run.root);
  if (run.branch !== undefined && run.branch !== currentBranch(place)) return 'While the role started, another branch was checked out in this copy.';
  const now = focusOf(place, run.session);
  if (['work', 'portfolio', 'refactor'].some((key) => run[key] !== now[key])) return 'While the role started, the session turned to other work.';
  return run.portfolio && isSending(folder) ? 'The copy of the portfolio is being sent at the moment.' : null;
}

/**
 * Gives a run that starts its place behind all the others and saves it. Whoever looks afterwards sees every run whose place is before their own.
 * @returns the run with that time, with the files it finds and with the version of the documents among them. It has ended with a problem when what its start was checked on is no longer so
 */
export async function claim(folder, run) {
  const placed = await inCopy(run.root, () => withLock(folder, 'runs', () => {
    const startedAt = Math.max(Date.now(), ...readRuns(folder).map((other) => other.startedAt + 1));
    const problem = overtaken(folder, run);
    const version = run.work ? versionOf(Object.fromEntries(['requirements', 'design'].map((name) => [name, readDocument(run.root, run.work, name)]))) : null;
    const it = { ...run, version, startedAt, until: run.until + startedAt - run.startedAt, ...(problem && { endedAt: startedAt, problem }) };
    saveRun(folder, it);
    return it;
  }));
  // What somebody else wrote until now does not belong to this run.
  const ready = { ...placed, before: snapshot(run.root, run.guards) };
  saveRun(folder, ready);
  return ready;
}

/** What a role used, added up from its transcript, or null when that cannot be read. A message can stand on several lines; the last one counts. */
export function tokensOf(transcript) {
  const messages = new Map();
  try {
    for (const line of readFileSync(transcript, 'utf8').split('\n').filter(Boolean)) {
      const { type, message } = JSON.parse(line);
      if (type === 'assistant' && message?.usage) messages.set(message.id, message.usage);
    }
  } catch {
    return null;
  }
  const sum = (name) => [...messages.values()].reduce((all, usage) => all + (usage[name] ?? 0), 0);
  return messages.size ? { in: sum('input_tokens') + sum('cache_creation_input_tokens'), cached: sum('cache_read_input_tokens'), out: sum('output_tokens') } : null;
}

/** Notes a command that a role has running in the background. Each has its own file, because a role can use several tools at once. */
export const saveTask = (folder, { id, agent, task = null }) => writeJson(join(folder, 'tasks', `${id.replace(/[^\w-]/g, '_')}.json`), { id, agent, task });

/**
 * The commands of a role that may still run.
 * @param tasks all running tasks of the session as Claude Code names them, if it does. A command that nobody can look up there counts as running
 */
export function openTasks(folder, agent, tasks) {
  const listed = Array.isArray(tasks) ? tasks : null;
  return readFolder(join(folder, 'tasks')).filter((own) => own.agent === agent).flatMap(({ task }) => {
    const found = listed?.find(({ id }) => id === task);
    return found ? [`\`${found.command ?? found.description}\` (${task})`] : listed && task ? [] : [task ?? 'name unknown'];
  });
}

const KIND = { new: 'new', deleted: 'deleted', changed: 'changed' };

/**
 * Looks at the files that changed while a role or a command worked, also in other copies of the project inside of its own. Each copy is judged by who works there.
 * @param made see changedSince
 * @returns {{ problem: string | null, files?: string }} `files` lists those that nobody who worked then may change
 */
export function inspect(project, run, made) {
  const own = changedSince(run.root, run.before, project.defaultBranch, made);
  const copies = own && changedCopies(run.root, run.before, project.defaultBranch, run.startedAt);
  const places = Object.entries(copies ? { [run.root]: own, ...copies } : {});
  if (!places.length || places.some(([, changes]) => !changes)) return { problem: 'Which files changed could not be read. Look at the working copy together with the user before you use the result.' };
  const runs = readRuns(project.folder);
  const foreign = places.flatMap(([root, changes]) => {
    const folder = relative(run.root, root).split(sep).join('/');
    return checkChanges({ config: project.config, run: { ...run, root }, runs, paths: Object.keys(changes) }).map((path) => `${folder && `${folder}/`}${path} (${KIND[changes[path]]})`);
  });
  if (foreign.length === 0) return { problem: null };
  const files = foreign.slice(0, 20).join(', ') + (foreign.length > 20 ? ` and ${foreign.length - 20} more files` : '');
  return { files, problem: `Files changed that the role may not write: ${files}. The user may have made the change; do not undo or commit it without asking them.` };
}

/**
 * The files a role has written that may be committed for it. What its failed tries just before this run have left is part of them.
 * @param paths files that nobody has committed yet
 */
export function writtenBy(project, run, paths) {
  const earlier = readRuns(project.folder).filter((other) => other.startedAt < run.startedAt && ['role', 'root', 'work', 'refactor'].every((key) => other[key] === run[key])).sort((a, b) => b.startedAt - a.startedAt);
  const good = earlier.findIndex((other) => !unfinished(other));
  const tries = [run, ...earlier.slice(0, good < 0 ? undefined : good)];
  const changes = changedSince(run.root, tries.findLast(({ before }) => before)?.before, project.defaultBranch) ?? {};
  const config = settingsFor(project.config, run);
  return paths.filter((path) => Object.hasOwn(changes, path) && checkWrite({ config, role: run.role, path }) === null);
}

const commandFile = (folder, id) => join(folder, 'commands', `${id.replace(/[^\w-]/g, '_')}.json`);
export const saveCommand = (folder, command) => writeJson(commandFile(folder, command.id), command);

/**
 * Remembers the files a command finds that no role runs. Which files a program writes cannot be read from its command.
 * @param agent the helper that runs it, or null for the main session
 */
export function watch(project, { id, session, agent, root, text }) {
  const startedAt = Date.now();
  saveCommand(project.folder, { id, session, agent, root, startedAt, text: text.replace(/\s+/g, ' ').slice(0, 80), before: snapshot(root, guardsOf(project.config)) });
}

/** Notes that a command goes on after its call. Without the name of its task nobody will hear when it ends. */
export function keepWatching(project, id, task = null) {
  const command = readJson(commandFile(project.folder, id));
  if (command) saveCommand(project.folder, { ...command, open: true, task });
}

/**
 * What the main session needs to know about the files that watched commands changed. Each change is told once.
 * @param ended whether a command can change nothing more. Any other is looked at again from here on
 */
export function settle(project, wanted, ended = () => true) {
  return readFolder(join(project.folder, 'commands')).filter(wanted).flatMap((command) => {
    if (ended(command)) rmSync(commandFile(project.folder, command.id), { force: true });
    else saveCommand(project.folder, { ...command, startedAt: Date.now(), before: snapshot(command.root, guardsOf(project.config)) });
    if (command.problem) return [command.problem];
    const { problem } = inspect(project, command, command.startedAt);
    return problem ? [`After the command \`${command.text}\`: ${problem}`] : [];
  }).join('\n');
}

/** Problems of finished roles that the main session has not heard of yet. */
export function news(project, session) {
  const open = readRuns(project.folder).filter((run) => run.session === session && run.endedAt && run.problem && !run.told);
  for (const run of open) saveRun(project.folder, { ...run, told: true });
  return open.map((run) => `The result of the ${run.role} role cannot be used as it is (${run.id}): ${run.problem}`).join('\n');
}
