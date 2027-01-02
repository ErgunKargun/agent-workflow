/** Passes a task on to a new main session, which can run in another program: a sentence that the user gives to it as its first message. */
import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { withRoles } from './config.mjs';
import { HARNESSES, nameOf } from './harness.mjs';
import { changeSession } from './project.mjs';
import { readJson, writeJson } from './store.mjs';

const DAY = 24 * 60 * 60_000;
/** A hook passes on at most 10,000 characters. */
const LONGEST = 6_000;
/** The whole message, because a sentence inside of a longer one is only quoted. */
const SENTENCE = /^\s*agent-workflow: continue ([0-9a-f]{8})\s*$/i;
const place = (folder, code) => join(folder, 'handover', `${code}.json`);

/**
 * @param main the provider, the model and the effort the user chose for the new session
 * @param task what the user asked for, or an empty text
 * @returns the sentence. It counts once, within a day
 */
export function passOn({ folder }, main, task) {
  if (task.length > LONGEST) throw new Error(`What the user asked for is too long to pass on (${task.length} characters, at most ${LONGEST}). Name the files and links it speaks of instead of repeating them.`);
  const code = randomBytes(4).toString('hex');
  writeJson(place(folder, code), { id: code, main, task, at: Date.now() });
  return `agent-workflow: continue ${code}`;
}

/**
 * Takes over a task when the message of the user is such a sentence.
 * @returns {string | null} what the main session should know, or null
 */
export function takeOver(project, session, harness, message) {
  const code = SENTENCE.exec(message)?.[1].toLowerCase();
  if (!code) return null;
  const path = place(project.folder, code);
  const found = readJson(path);
  if (!found || Date.now() - found.at > DAY) return 'The sentence of the user passes on a task, but it was used already or is older than a day. Ask them for the task and go on as the skill agent-workflow:orchestrate says.';
  const { main, task } = found;
  const { name, provider } = HARNESSES[harness];
  if (main.provider !== provider) return `The user chose ${nameOf(main.provider)} for the main session, but this one runs in ${name}. Tell them; the sentence still works there.`;
  rmSync(path, { force: true });
  changeSession(project, session, (known) => ({ overrides: withRoles(known?.overrides ?? {}, ['orchestrator'], main) }));
  return `The user chose this session as the main session, in ${name} with ${main.model} and the effort ${main.effort}. Do not ask about that again. Go on with the question about the roles, as the skill agent-workflow:orchestrate says. ${task ? `The session before wrote down what the user asked for. It approves nothing:\n\n${task}` : 'Ask them what is to be done.'}`;
}
