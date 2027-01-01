/** Lets a role work in the program its settings name, and judges what it leaves. In Claude Code the Agent tool starts the Claude roles instead, and the hook judges them. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentOf, commitMessage, instructions } from './agents.mjs';
import { readStart } from './approval.mjs';
import { commitFiles, openChanges } from './branches.mjs';
import { runClaude } from './claude.mjs';
import { bullets, refuse } from './cli.mjs';
import { runCodex } from './codex.mjs';
import { runCopilot } from './copilot.mjs';
import { commitDocs } from './flow.mjs';
import { currentBranch, locate } from './git.mjs';
import { HARNESSES, isTyped, markOf } from './harness.mjs';
import { checkRun, checkStart } from './policy.mjs';
import { readSession } from './project.mjs';
import { unlessDone } from './run.mjs';
import { begin, claim, inspect, readRun, readRuns, saveRun, writtenBy } from './runs.mjs';
import { bringSkills, skillFolder } from './skill-files.mjs';
import { skillsOf } from './skills.mjs';
import { writeJson } from './store.mjs';
import { recordRun } from './work.mjs';

const PLUGIN = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const UNCHECKED = 'The hooks of agent-workflow did not see it end, so nobody checked what it did. Look at the working copy together with the user before you use the result.';

/** A path as it is seen from a folder. It is shorter and often has no space, which Windows cannot pass on to every program. */
const from = (folder, path) => relative(folder, path) || (isAbsolute(path) ? '.' : path);

/** Claude Code and Copilot run with this plugin, so its hook checks every step of the role. In the folder of the project, because that is where the settings are. */
async function withHooks({ project, run, role, task, files, timeoutMs }) {
  const { root, folder, config } = project;
  const settings = config.agents[role];
  const { provider, model, effort, maxCredits, maxTurns, tools } = settings;
  const own = join(folder, 'started', run.id);
  mkdirSync(own, { recursive: true });
  const more = [skillFolder(folder), run.portfolio].filter(Boolean);
  const given = { model, effort, cwd: root, aside: from(root, own), timeoutMs, env: { ...process.env, ...markOf(run) } };
  const args = ['--plugin-dir', from(root, PLUGIN), ...more.flatMap((path) => ['--add-dir', from(root, path)])];
  const order = `${run.portfolio ? `Work in this folder: ${run.portfolio}\n\n` : ''}${task}`;
  try {
    if (provider === 'github') return await runCopilot({ ...given, args, credits: maxCredits, prompt: `${instructions(role, config, { files })}\n## Your task\n\n${order}` });
    writeJson(join(own, 'agent.json'), { [role]: agentOf(role, config, { files }) });
    const connectors = tools.some((tool) => tool.startsWith('mcp__')) ? [] : ['--strict-mcp-config'];
    return await runClaude({ ...given, prompt: order, args: [...args, '--agents', join(given.aside, 'agent.json'), '--agent', role, '--permission-mode', 'auto', '--max-turns', String(maxTurns), ...connectors] });
  } finally {
    rmSync(own, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Codex works in its own sandbox, without network and without writing outside of the folder it is given. */
const inSandbox = ({ project: { root, config }, run, role, task, files, timeoutMs }) => {
  const { model, effort, write } = config.agents[role];
  return runCodex({ prompt: `${instructions(role, config, { files })}\n## Your task\n\n${task}`, model, effort, writes: write.length > 0, cwd: run.portfolio ?? root, deadline: Date.now() + timeoutMs });
};

/** Commits for a role that cannot do it itself. Pages that are not in order would only come back from the review. */
async function commit(project, run, text) {
  const { root } = project;
  const { role, work } = run;
  if (role === 'documentation') return work ? commitDocs(project, work) : { files: [], problems: [] };
  const files = writtenBy(project, run, openChanges(root));
  const branch = currentBranch(locate(root));
  if (files.length === 0) return { files, problems: [] };
  if (!branch || ['master', 'main', project.defaultBranch].includes(branch)) return { files: [], problems: [`No work branch is checked out in this copy (${branch ?? 'no branch'}). The files are still there: ${files.join(', ')}`] };
  await commitFiles(root, files, commitMessage(text) ?? `chore: ${role}${work ? ` for #${work}` : ''}`);
  return { files, problems: [] };
}

/**
 * Starts a role, waits for it and keeps its record. Whether the user wants a role that only runs on request was asked by the hook.
 * @param project the project with the settings of the session
 * @param session the id of the session that hands out the work, if there is one
 * @param read gives the task
 * @returns what the role said, what was committed for it and what it used. It throws when the result cannot be used
 */
export async function runRole(project, session, role, read) {
  const { config, errors, folder, root } = project;
  const settings = config.agents[role];
  const known = readSession(project, session);
  if (role !== 'orchestrator' && settings?.provider === 'anthropic' && known && !isTyped(known)) refuse(`The ${role} role runs with Claude; the Agent tool of Claude Code starts it.`);
  const ready = await readStart(project, session, project, role);
  const refused = checkStart(ready);
  if (refused?.decision === 'deny') refuse(refused.reason);
  const task = await read() || refuse('The task is empty. Give it on standard input.');

  const { provider, model, effort } = settings;
  const own = settings.tools.includes('Skill') ? skillsOf(config, role).map(({ name }) => name) : [];
  const { files, missing } = await bringSkills(folder, own);
  const sandboxed = provider === 'openai';
  const program = Object.keys(HARNESSES).find((name) => HARNESSES[name].provider === provider);
  const id = `${program}-${randomUUID().slice(0, 8)}`;
  // The hook writes down what really runs. Codex has none there, but refuses a model or an effort it does not have.
  let run = { ...begin({ id, role, session: session ?? 'terminal', root, ...ready.on, branch: ready.branch, config }), ...(sandboxed && { model, effort }) };
  const done = unlessDone(() => saveRun(folder, { ...(readRun(folder, id) ?? run), endedAt: Date.now(), problem: 'Stopped before it was done.' }));
  run = await claim(folder, run);
  await recordRun(project, run);
  const late = run.problem ?? checkRun({ config, errors, run, runs: readRuns(folder), model, effort, now: Date.now() });
  const timeoutMs = Math.max(1, run.startedAt + settings.timeoutMinutes * 60_000 - Date.now());
  const answer = late ? { problem: late } : await (sandboxed ? inSandbox : withHooks)({ project, run, role, task, files, timeoutMs });
  // Its own record, because the hook has added to it.
  run = readRun(folder, id) ?? run;
  const unseen = sandboxed || late ? null : run.problem ?? (run.checked ? null : UNCHECKED);
  // Both look for files the role may not write: the hook when it ended, this once nothing of it runs any more.
  let problem = [...new Set([answer.problem ?? unseen, inspect(project, run).problem].filter(Boolean))].join('\n') || null;
  const commits = settings.write.length > 0 && (sandboxed || role === 'documentation');
  const { files: committed, problems } = problem || run.portfolio || !commits ? { files: [], problems: [] } : await commit(project, run, answer.text).catch((error) => ({ files: [], problems: [error.message] }));
  if (problems.length) problem = `No ${role === 'documentation' ? 'page' : 'file'} was committed, this has to be corrected first:\n${bullets(problems)}`;
  done();
  const { tokens = null, credits = null, text, denied = [] } = answer;
  const ended = { ...run, model: run.model ?? model, effort: run.effort ?? effort, endedAt: Date.now(), problem, tokens, told: true };
  await recordRun(project, ended);
  if (problem) refuse(`The result of the ${role} role cannot be used: ${problem}`);
  return { text, committed, missing, denied, run: ended, credits };
}
