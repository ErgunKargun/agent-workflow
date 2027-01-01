/** The programs a session can run in. The hook works with the events of Claude Code; what the others say is brought into that form here. Nothing here reads or changes the project. */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pause } from './store.mjs';

/** Each with the name of its provider in the settings and the variable in which its commands find the id of the session. */
export const HARNESSES = {
  claude: { name: 'Claude Code', provider: 'anthropic', id: 'CLAUDE_CODE_SESSION_ID' },
  codex: { name: 'Codex', provider: 'openai', id: 'CODEX_THREAD_ID' },
  copilot: { name: 'GitHub Copilot', provider: 'github', id: 'COPILOT_AGENT_SESSION_ID' },
};
export const nameOf = (provider) => Object.values(HARNESSES).find((harness) => harness.provider === provider)?.name ?? provider;
/** Whether the user approves with a message. Only Claude Code lets a hook put the card into the question itself and read the answer. */
export const isTyped = (session) => Object.hasOwn(HARNESSES, session?.harness ?? '') && session.harness !== 'claude';

/** What a program that `aw run` starts for a role is given along, so that the hook knows whom it checks. */
export const markOf = ({ id, role, session }) => ({ AW_RUN: `${role} ${id}`, AW_SESSION_ID: session });
/** The events of a role that has a session to itself, in the form of a role that Claude Code started inside of the main session. */
function asRole(event, env) {
  const [, role, id] = /^(\w+) ([\w-]+)$/.exec(env.AW_RUN) ?? [];
  if (!id) throw new Error('It is not certain which role this session was started for.');
  return { ...event, ...(event.hook_event_name === 'Stop' && { hook_event_name: 'SubagentStop' }), agent_type: role, agent_id: id, session_id: env.AW_SESSION_ID, own_session: event.session_id, alone: true };
}

/** Every file that a patch adds, changes, deletes or moves, or null when it names none. */
export function patchedFiles(patch) {
  const files = [...String(patch ?? '').matchAll(/^[ \t]*\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)[ \t\r]*$/gm)].map(([, file]) => file);
  return files.length ? files : null;
}

/** Tools that start another agent, or hand it more work. */
const AGENTS = { codex: /spawn_agent/, copilot: /^(Agent|Task|task|write_agent|run_dynamic_workflow)$/ };
const question = ({ question: one, title, options, choices }) => ({ question: title ?? one ?? '', options: (options ?? choices ?? []).map((option) => (typeof option === 'string' ? { label: option } : option)) });

/** One tool call in the form of Claude Code. `files` names what a tool other than a command writes, null when that cannot be read. */
function toolOf(harness, name, input) {
  if (AGENTS[harness].test(name)) return { tool_name: 'Agent', tool_input: {} };
  if (/request_user_input|^AskUserQuestion$|^ask_user$/.test(name)) return { tool_name: 'AskUserQuestion', tool_input: { questions: (input?.questions ?? [input ?? {}]).map(question) } };
  if (/^(apply_patch|Edit|Write|create|edit)$/.test(name)) {
    const path = input?.path ?? input?.file_path;
    return { tool_name: 'Edit', tool_input: { files: path ? [path] : patchedFiles(typeof input === 'string' ? input : input?.command) } };
  }
  // Copilot writes the server of a connector with a single dash in front of the tool.
  if (harness === 'copilot' && /^[\w.]+(-[\w.]+)+$/.test(name)) return { tool_name: `mcp__${name.replace(/-(?=[^-]*$)/, '__')}`, tool_input: input };
  if (typeof input?.command === 'string' && !name.startsWith('mcp__')) return { tool_name: 'Bash', tool_input: { command: input.command, run_in_background: input.mode === 'async' || input.detach === true } };
  return { tool_name: /^skill$/i.test(name) ? 'Skill' : name, tool_input: input };
}

/**
 * An event as Claude Code would have told it.
 * @param at the folder the hook was started in. For Codex that is the one of the session, while `cwd` is the one of the command
 * @returns the event with `home`, the folder of the session. For a role that `aw run` started it has `alone`, the id of the session that started it and `own_session`, its own id
 */
export function fromHarness(harness, input, { env = process.env, at = process.cwd() } = {}) {
  const event = translate(harness, input, env, at);
  return env.AW_RUN ? asRole(event, env) : event;
}

function translate(harness, input, env, at) {
  if (harness === 'claude') return { ...input, home: env.CLAUDE_PROJECT_DIR ?? input.cwd };
  const { tool_name: tool, tool_input: call, source, ...rest } = input;
  const event = {
    ...rest, home: harness === 'copilot' ? env.COPILOT_PROJECT_DIR ?? input.cwd : at,
    ...(source && { source: source === 'new' ? 'startup' : source }),
    // An agent of these programs is none of the registered roles, whatever it is called.
    ...(input.agent_id && { agent_type: 'helper' }),
    ...(tool && toolOf(harness, tool, call)),
  };
  // A command that takes long goes on behind its call.
  if (event.tool_name === 'Bash' && /still running/i.test(input.tool_result?.text_result_for_llm ?? '')) event.tool_input.run_in_background = true;
  return event;
}

/** An answer of the hook in the form the program reads, or null when it has nothing to say there. */
export function toHarness(harness, answer) {
  if (harness === 'claude' || !answer) return answer;
  const { hookSpecificOutput: said, systemMessage, decision, reason } = answer;
  if (decision) return { decision, reason };
  if (harness === 'codex') return said || systemMessage ? { ...(said && { hookSpecificOutput: said }), ...(systemMessage && { systemMessage }) } : null;
  if (!said) return null;
  const { hookEventName: _, ...fields } = said;
  return fields;
}

/** The last entry of a transcript that `pick` finds something in. */
function lastOf(path, pick) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return {}; // Without its transcript nobody knows.
  }
  for (const line of text.split('\n').reverse()) {
    try {
      const found = pick(JSON.parse(line));
      if (found) return found;
    } catch { /* A line that is still being written. */ }
  }
  return {};
}

/** How long the record of a Copilot session may take to appear, in milliseconds. */
const RECORD_WAIT = 3_000;

/** What a session really runs with. Whatever cannot be read is undefined. Codex tells a hook only its model and Copilot nothing, so their own records are read. */
export function mainOf(harness, input, env = process.env) {
  const { provider } = HARNESSES[harness];
  if (harness === 'claude') return { provider, model: input.model, effort: input.effort?.level };
  if (harness === 'codex') return { provider, model: input.model, effort: lastOf(input.transcript_path, ({ type, payload }) => type === 'turn_context' && payload).effort };
  const events = join(env.COPILOT_HOME ?? join(homedir(), '.copilot'), 'session-state', String(input.own_session ?? input.session_id).replace(/[^\w-]/g, '_'), 'events.jsonl');
  const look = () => lastOf(events, ({ type, data }) => /^session\.(start|resume|model_change)$/.test(type) && (data.newModel ?? data.selectedModel) && data);
  let found = look();
  // Copilot writes its record a moment after the first tool call of a session.
  for (const end = Date.now() + RECORD_WAIT; !found.newModel && !found.selectedModel && Date.now() < end; found = look()) pause(50);
  const { selectedModel, newModel = selectedModel, reasoningEffort } = found;
  return { provider, model: newModel, effort: reasoningEffort ?? undefined };
}
