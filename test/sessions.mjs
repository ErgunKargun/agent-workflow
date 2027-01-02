/** Sessions of Codex and GitHub Copilot for the tests. Their events and answers have the form these programs send. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HARNESSES } from '../scripts/harness.mjs';
import { documents, folder, HOOK, installed, item } from './support.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const MODEL = { codex: 'gpt-6.3-astra', copilot: 'gemini-4-neon' };
/** Settings with which the main session runs in this program. */
export const settings = (harness, more = {}) => ({ version: 1, agents: { orchestrator: { provider: HARNESSES[harness].provider, model: MODEL[harness], effort: 'high' }, ...more } });

/** A project with an open session "s1" of Codex or Copilot, on item 12 when it is open. Its events and answers have the form of the program. */
export function sessionIn(t, harness, { project: given = settings(harness), begin = true, plans } = {}) {
  const it = installed(t, given, plans);
  const own = folder(t);
  const record = harness === 'codex' ? join(own, 'rollout.jsonl') : join(own, 'session-state', 's1', 'events.jsonl');
  Object.assign(it.env, { CLAUDE_CODE_SESSION_ID: '', COPILOT_HOME: own, [HARNESSES[harness].id]: 's1' });
  /** What the program itself notes about the model and the effort of the session. */
  const runs = (model = MODEL[harness], effort = 'high') => {
    mkdirSync(dirname(record), { recursive: true });
    const lines = harness === 'codex'
      ? [{ type: 'turn_context', payload: { model: 'older', effort: 'low' } }, { type: 'turn_context', payload: { model, effort } }, { type: 'event_msg', payload: {} }]
      : [{ type: 'session.start', data: { selectedModel: 'older', reasoningEffort: 'low' } }, { type: 'session.model_change', data: { newModel: model, reasoningEffort: effort } }, { type: 'user.message', data: {} }];
    writeFileSync(record, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n{"broken`);
  };
  runs();
  const raw = (event, input = {}, { cwd = it.work.root, args = [harness, '50'] } = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [HOOK, ...args], {
      cwd: harness === 'codex' ? it.work.root : ROOT, encoding: 'utf8', env: { ...it.env, CLAUDE_PROJECT_DIR: '', ...(harness === 'copilot' && { COPILOT_PROJECT_DIR: it.work.root }) },
      input: JSON.stringify({ session_id: 's1', cwd, hook_event_name: event, ...(harness === 'codex' && { model: MODEL.codex, transcript_path: record }), ...input }),
    });
    return { status, stderr, answer: stdout ? JSON.parse(stdout) : null };
  };
  const hook = (...given) => {
    const { status, stderr, answer } = raw(...given);
    assert.equal(status, 0, stderr);
    return answer;
  };
  const fields = (answer) => (harness === 'codex' ? answer?.hookSpecificOutput : answer) ?? {};
  const uses = (tool_name, tool_input, more = {}, options) => fields(hook('PreToolUse', { tool_name, tool_input, tool_use_id: 'u1', ...more }, options));
  /** Why a shell command may not run, or undefined. */
  const refused = (command, more, options) => uses('Bash', { command }, more, options).permissionDecisionReason;
  const write = (path) => (harness === 'codex' ? uses('apply_patch', { command: `*** Begin Patch\n*** Update File: ${path}\n@@\n-a\n+b\n*** End Patch` }) : uses('Edit', { path, old_str: 'a', new_str: 'b' })).permissionDecisionReason;
  const prompt = (text) => fields(hook('UserPromptSubmit', { prompt: text })).additionalContext ?? '';
  const start = () => fields(hook('SessionStart', { source: harness === 'codex' ? 'startup' : 'new' })).additionalContext ?? '';
  const stop = () => hook('Stop', { stop_hook_active: false });
  /** Opens item 12 with documents that wait for their approval. */
  const open = (more = {}) => {
    const texts = documents(12);
    it.github.change({ issues: [item(12, { ...texts, ...more })] });
    for (const [name, text] of Object.entries(texts)) it.work.put(`.agentic/work/12/${name}.md`, text);
    it.session({ work: 12 });
  };
  if (begin) {
    start();
    it.session({ chosen: true });
  }
  return { ...it, harness, runs, raw, hook, fields, uses, refused, write, prompt, start, stop, open };
}

/** A test that runs in both programs. */
export const both = (name, action) => { for (const harness of ['codex', 'copilot']) test(`${HARNESSES[harness].name}: ${name}`, (t) => action(t, harness)); };

/** The sentence a card asks for. */
export const phraseIn = (text) => /tam olarak şunu yaz: (Onayla \S+)/.exec(text)[1];
