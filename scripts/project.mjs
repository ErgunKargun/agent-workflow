/** The project a hook or a command works in: which settings count and what is remembered beside Git's own data. */
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeAgents } from './agents.mjs';
import { resolve } from './config.mjs';
import { defaultBranch, fileAt, locate } from './git.mjs';
import { readFolder, readJson, writeJson } from './store.mjs';

export const SETTINGS = '.agentic/config.json';
const defaults = JSON.parse(readFileSync(new URL('../defaults.json', import.meta.url), 'utf8'));
const stateFile = ({ common }) => join(common, 'agentic', 'state.json');
const environmentOf = (env) => (env.CLAUDE_CODE_REMOTE === 'true' ? 'cloud' : 'local');

function parse(text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null; // Reported as "not a JSON object", which it is not.
  }
}

/**
 * Reads the settings that count: those on the default branch, so that nobody loosens a rule in a working copy.
 * Only a project without "origin" uses the file on disk.
 */
function readSettings({ root }, { online, known }) {
  const onDisk = existsSync(join(root, SETTINGS));
  const main = defaultBranch(root, { online, known });
  if (!main) return onDisk ? { source: 'çalışma kopyası', project: parse(readFileSync(join(root, SETTINGS), 'utf8')) } : {};
  const text = main.commit ? fileAt(root, main.commit, SETTINGS) : null;
  const name = `origin/${main.branch ?? '?'}`;
  if (typeof text === 'string') return { branch: main.branch, source: `${name} (${main.commit.slice(0, 7)})`, project: parse(text) };
  if (!onDisk) return {};
  if (text === undefined) return { notice: `Bu depodaki ${SETTINGS} henüz ${name} dalında değil. Ajan sistemi, onu ekleyen PR birleşince açılır.` };
  return { branch: main.branch, source: name, project: null, problem: 'GitHub\'daki varsayılan dal okunamadı, bu yüzden geçerli ayar bilinmiyor. `git fetch origin` çalışıyor mu?' };
}

function assemble(place, state, env) {
  const environment = environmentOf(env);
  const { config, errors } = resolve({ defaults, project: state.project, environment, overrides: state.overrides });
  return {
    ...place, folder: join(place.common, 'agentic'), projectRoot: state.projectRoot, defaultBranch: state.branch ?? null, source: state.source, environment,
    project: state.project, overrides: state.overrides, config, errors: state.problem ? [state.problem] : errors,
  };
}

/**
 * Reads the settings again and brings the role files in line with them.
 * @param online asks GitHub for the newest settings first
 * @param fresh a new session, which ends the temporary settings of the one before
 * @returns null when the project does not use this workflow, `{ notice }` when it will do so later, otherwise the project
 */
export function syncProject({ dir, env = process.env, online = false, fresh = false }) {
  const place = locate(dir);
  if (!place) return null;
  const old = readJson(stateFile(place));
  const { source, notice, ...found } = readSettings(place, { online, known: old?.branch ?? undefined });
  if (!source) {
    if (old) {
      writeAgents(old.projectRoot ?? place.root, null, null);
      rmSync(stateFile(place), { force: true });
    }
    return notice ? { notice } : null;
  }
  const kept = old?.overrides ?? {};
  const state = { projectRoot: place.root, source, ...found, overrides: fresh ? {} : kept };
  const project = assemble(place, state, env);
  if (JSON.stringify(old) !== JSON.stringify(state)) writeJson(stateFile(place), state);
  const written = writeAgents(place.root, join(place.common, 'info', 'exclude'), project.errors.length ? null : project.config);
  return { ...project, errors: [...project.errors, ...written.errors], ended: fresh && Object.keys(kept).length ? kept : null };
}

/** The project as it was read last. A lost or damaged record is made anew, so the rules never vanish silently. */
export function openProject({ dir, env = process.env }) {
  const place = locate(dir);
  if (!place) return null;
  const state = readJson(stateFile(place));
  if (state?.source && state.projectRoot) return assemble(place, state, env);
  if (!existsSync(stateFile(place)) && !existsSync(join(place.root, SETTINGS))) return null;
  const project = syncProject({ dir, env });
  return project?.config ? project : null;
}

/** Replaces the temporary settings of the open session. */
export function saveOverrides(place, overrides) {
  writeJson(stateFile(place), { ...readJson(stateFile(place)), overrides });
}

const runFile = (folder, id) => join(folder, 'runs', `${id.replace(/[^\w-]/g, '_')}.json`);
export const readRun = (folder, id) => readJson(runFile(folder, id));
export const saveRun = (folder, run) => writeJson(runFile(folder, run.id), run);
export const readRuns = (folder) => readFolder(join(folder, 'runs'));

const sessionFile = (folder, id) => join(folder, 'sessions', `${id.replace(/[^\w-]/g, '_')}.json`);
/** Whether this session already got the instructions of the orchestrator. */
export const isKnown = (folder, session) => readJson(sessionFile(folder, session)) !== null;
export function remember(folder, session) {
  readFolder(join(folder, 'sessions'));
  writeJson(sessionFile(folder, session), { id: session });
}
