/** The project a hook or a command works in: which settings count, and what is remembered beside Git's own data. */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { writeAgents } from './agents.mjs';
import { parseSettings, resolve } from './config.mjs';
import { defaultBranch, fileAt, locate } from './git.mjs';
import { readFolder, readJson, withBriefLock, writeJson } from './store.mjs';

export const SETTINGS = '.agentic/config.json';
const stateFile = ({ common }) => join(common, 'agentic', 'state.json');
const environmentOf = (env) => (env.CLAUDE_CODE_REMOTE === 'true' ? 'cloud' : 'local');

/**
 * Reads the settings that count: those on the default branch, so that nobody loosens a rule in a working copy.
 * Only a project that never had an "origin" uses the file on disk.
 * @param old what was read last. A project that was known stays one until the default branch shows that its settings are gone
 */
function readSettings({ root }, { online, old }) {
  const onDisk = existsSync(join(root, SETTINGS));
  const main = defaultBranch(root, { online, known: old?.branch ?? undefined }) ?? (old?.branch ? { branch: old.branch, commit: null } : null);
  if (!main) return onDisk ? { source: 'the working copy', project: parseSettings(readFileSync(join(root, SETTINGS), 'utf8')) } : {};
  const text = main.commit ? fileAt(root, main.commit, SETTINGS) : null;
  const name = `origin/${main.branch ?? '?'}`;
  if (typeof text === 'string') return { branch: main.branch, commit: main.commit, source: `${name} (${main.commit.slice(0, 7)})`, project: parseSettings(text) };
  if (text === null ? !onDisk && !old?.source : !onDisk) return {};
  if (text === undefined) return { notice: `${SETTINGS} in this repository is not on ${name} yet. The agent system starts when the pull request that adds it is merged.` };
  return { branch: main.branch, source: name, project: null, problem: 'The default branch on GitHub could not be read, so the settings in force are unknown. Does `git fetch origin` work?' };
}

const sessionFile = ({ common }, id) => join(common, 'agentic', 'sessions', `${id.replace(/[^\w-]/g, '_')}.json`);
/** What is remembered of a session: where it was started and its temporary settings. */
export const readSession = (place, id) => (id ? readJson(sessionFile(place, id)) : null);
/**
 * Changes some of it, while no other process does. A value of undefined is forgotten.
 * @param change the new values, or what gives them for the values there are. With null everything stays as it is
 */
export const changeSession = (place, id, change) => withBriefLock(join(place.common, 'agentic'), basename(sessionFile(place, id)), () => {
  const known = readSession(place, id);
  const values = typeof change === 'function' ? change(known) : change;
  if (values) writeJson(sessionFile(place, id), { ...known, ...values });
});
/** What a session works on: an item, the copy of the portfolio or the branch of a refactoring. */
export function focusOf(place, id) {
  const { work = null, small = false, portfolio = null, refactor = null } = readSession(place, id) ?? {};
  return { work, small, portfolio, refactor };
}
/** Turns a session to something else. It is never on two things, and a card belongs to what was before. */
export const focus = (place, id, on) => changeSession(place, id, { work: undefined, small: undefined, portfolio: undefined, refactor: undefined, card: undefined, shown: undefined, ...on });
/** The temporary settings of the session that was started last in this working copy. */
export const lastOverrides = ({ common, root }) => readFolder(join(common, 'agentic', 'sessions')).filter((s) => s.root === root).sort((a, b) => b.startedAt - a.startedAt)[0]?.overrides ?? {};

/**
 * The project as it would be with other temporary settings.
 * `rules` are its settings without them: what the workflows on GitHub go by, which know nothing of a session.
 */
export function withOverrides(project, overrides) {
  const settings = { project: project.project, environment: project.environment };
  const { config, errors } = resolve({ ...settings, overrides });
  return { ...project, overrides, config, rules: resolve(settings).config, errors: project.unreadable ? [project.unreadable] : errors };
}

function assemble(place, { source, branch = null, commit = null, project, problem = null }, { env, session }) {
  const known = { ...place, folder: join(place.common, 'agentic'), defaultBranch: branch, commit, source, environment: environmentOf(env), project, unreadable: problem };
  // They belong to one session, so another one that is open in the same project neither gets nor ends them.
  return withOverrides(known, readSession(place, session)?.overrides ?? {});
}

/**
 * Reads the settings again.
 * @param online asks GitHub for the newest ones first
 * @returns null when the project does not use this workflow, `{ notice }` when it will do so later, otherwise the project
 */
export function readProject({ dir, session, env = process.env, online = false }) {
  const place = locate(dir);
  if (!place) return null;
  const old = readJson(stateFile(place));
  const { notice, ...state } = readSettings(place, { online, old });
  if (state.source) {
    if (JSON.stringify(old) !== JSON.stringify(state)) writeJson(stateFile(place), state);
    return assemble(place, state, { env, session });
  }
  if (old) {
    writeAgents(place.root, null, null);
    rmSync(stateFile(place), { force: true });
  }
  return notice ? { notice } : null;
}

/** The project as it was read last. A lost or damaged record is made anew, so the rules never vanish silently. */
export function openProject({ dir, session, env = process.env }) {
  const place = locate(dir);
  if (!place) return null;
  const state = readJson(stateFile(place));
  if (state?.source) return assemble(place, state, { env, session });
  if (!existsSync(stateFile(place)) && !existsSync(join(place.root, SETTINGS))) return null;
  const project = readProject({ dir, session, env });
  return project?.config ? project : null;
}

/** Brings the role files in a working copy in line with the settings. */
export const writeRoles = (project, root = project.root) => writeAgents(root, join(project.common, 'info', 'exclude'), project.errors.length ? null : project.config);
