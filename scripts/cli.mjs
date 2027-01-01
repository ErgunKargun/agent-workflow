/** What every command of `aw` needs. */
import { locate } from './git.mjs';
import { HARNESSES } from './harness.mjs';
import { readProject, readSession } from './project.mjs';

/** The session a command belongs to. A program that was started inside another one has the variables of both; the one that was opened last is the inner one. */
function sessionOf(env) {
  const ids = [...Object.values(HARNESSES).map(({ id }) => env[id]), env.AW_SESSION_ID].filter(Boolean);
  const place = ids.length > 1 ? locate(process.cwd()) : null;
  const known = place ? ids.map((id) => readSession(place, id)).filter(Boolean) : [];
  const openedAt = (one) => one.openedAt ?? one.startedAt;
  return known.sort((a, b) => openedAt(b) - openedAt(a))[0]?.id ?? ids[0];
}
export const session = sessionOf(process.env);
export const say = (...lines) => console.log(lines.flat().join('\n'));
export const refuse = (text) => { throw new Error(text); };
export const bullets = (lines) => lines.map((line) => `- ${line}`).join('\n');
/** Whose turn it is, as the user reads it. */
export const WAITS = { user: 'the user', orchestrator: 'orchestrator', github: 'GitHub' };
export const table = (head, rows) => [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`);

/** The project the command was started in. */
export function current(online = false) {
  const project = readProject({ dir: process.cwd(), session, online });
  if (project?.config) return project;
  return refuse(project?.notice ?? 'The agent system is not installed in this folder. To install it: aw init');
}

const HOW = {
  claude: 'The user can see with /plugin whether the plugin is on, and then starts',
  codex: 'The user has to trust them with /hooks, once and again after an update of the plugin, and then start',
  copilot: 'The user can see with copilot plugin list whether the plugin is installed, and then starts',
};

/** Refuses a command that changes something where it cannot be checked or cannot work. Claude Code runs the hooks of every plugin that is on and has no such sandbox. */
export function needHooks() {
  const around = Object.entries(HARNESSES).filter(([, { id }]) => process.env[id]);
  const project = around.some(([name]) => name !== 'claude') || around.length > 1 ? readProject({ dir: process.cwd(), session }) : null;
  if (!project?.config) return;
  // A host that opened the session checks it itself, see skills/orchestrate/workflow.mjs. Of two programs, one inside the other, nothing says which is the inner one. So both have to be checked.
  const byHost = readSession(project, session)?.host;
  const [unchecked, { id, name } = {}] = around.find(([, { id: variable }]) => !readSession(project, process.env[variable])) ?? [];
  const both = id && around.length > 1 ? ` The command runs inside ${around.map(([, one]) => one.name).join(' and ')} at once, and it is not certain to which of them it belongs. Without the other one around it this does not happen.` : '';
  if (unchecked && !byHost) refuse(`The hooks of agent-workflow do not run in this session of ${name}, so nothing here is checked and this command does not run. ${HOW[unchecked]} a new session.${both}`);
  // Codex sets this for a command in its sandbox.
  if (process.env[HARNESSES.codex.id] && process.env.CODEX_SANDBOX_NETWORK_DISABLED) refuse('This command ran in the sandbox of Codex, where it reaches neither GitHub nor the folder of Git. Run it again outside of it, with sandbox_permissions set to require_escalated.');
}

/** What was given on the standard input. */
export async function input() {
  let text = '';
  if (!process.stdin.isTTY) for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  return text.trim();
}
