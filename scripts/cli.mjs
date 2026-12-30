/** What every command of `aw` needs. */
import { readProject } from './project.mjs';

export const session = process.env.CLAUDE_CODE_SESSION_ID || process.env.AW_SESSION_ID;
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

/** What was given on the standard input. */
export async function input() {
  let text = '';
  if (!process.stdin.isTTY) for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  return text.trim();
}
