/**
 * Measures how well a role does its work, and shows what was measured so far.
 *   npm run evals                                   every stored result
 *   npm run evals -- <role> [--model <name>] [--effort <level>] [--provider <name>] [--runs <n>]
 * Every run spends the quota of the subscription, so nothing but this command starts one.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { commitMessage, instructions, writeAgents } from '../scripts/agents.mjs';
import { commitFiles } from '../scripts/branches.mjs';
import { runClaude } from '../scripts/claude.mjs';
import { say } from '../scripts/cli.mjs';
import { runCodex } from '../scripts/codex.mjs';
import { resolve, withValue } from '../scripts/config.mjs';
import { workcopy } from '../test/support.mjs';
import { CASES } from './cases.mjs';
import { decide } from './orchestrator.mjs';
import { compare, readAll, save } from './results.mjs';

const REPORT = '.git/aw-report.md';
const RESULTS = process.env.EVAL_RESULTS ?? fileURLToPath(new URL('results/', import.meta.url));
const ROLES = [...Object.keys(CASES), 'orchestrator'];
/** Nothing that is measured has to reach GitHub. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GH|GITHUB)_/i.test(name)));

/** Lets a role do its part of the work in a throwaway copy, as a project would: its own instructions, tools and limits. */
async function work(t, role, config) {
  const root = mkdtempSync(join(tmpdir(), 'aw-eval-'));
  t.after((passed) => (passed ? rmSync(root, { recursive: true, force: true, maxRetries: 5 }) : console.log(`The copy the role left: ${root}\nThe report of the role: ${join(root, REPORT)}`)));
  const copy = workcopy(root);
  const { task, prepare, grade } = CASES[role];
  const start = prepare(copy);
  const { provider, model, effort, timeoutMinutes, maxTurns, write } = config.agents[role];
  const given = { model, effort, cwd: root };
  const timeoutMs = timeoutMinutes * 60_000;
  let answer;
  if (provider === 'openai') {
    answer = await runCodex({ ...given, deadline: Date.now() + timeoutMs, prompt: `${instructions(role, config)}\n## Your task\n\n${task}`, writes: write.length > 0 });
    // As in `aw run`: its sandbox keeps the role from committing.
    const files = copy.git('ls-files', '--modified', '--others', '--exclude-standard').split('\n').filter(Boolean);
    if (!answer.problem && files.length && role !== 'documentation') await commitFiles(root, files, commitMessage(answer.text) ?? `chore: ${role} for #12`);
  } else {
    writeAgents(root, join(root, '.git', 'info', 'exclude'), config);
    answer = await runClaude({ ...given, timeoutMs, prompt: task, aside: '.git', env, args: ['--agent', role, '--permission-mode', 'auto', '--setting-sources', 'project', '--strict-mcp-config', '--max-turns', String(maxTurns)] });
  }
  copy.put(REPORT, answer.text);
  return { ...answer, checks: answer.problem ? [] : await grade({ work: copy, start, report: answer.text, config }) };
}

async function measure(role, config) {
  const cleanUp = [];
  const t = { after: (action) => cleanUp.unshift(action) };
  const { provider, model, effort } = config.agents[role];
  const startedAt = Date.now();
  let passed = false;
  try {
    const { tokens, denied = [], problem, checks } = await (role === 'orchestrator' ? decide(t, config.agents[role]) : work(t, role, config));
    passed = !problem && checks.every((check) => check.passed);
    // Only shown: a command can hold a path of this computer, and the results are public.
    for (const { name, input } of denied) say(`Refused: ${name} ${JSON.stringify(input ?? {}).slice(0, 500)}`);
    return {
      role, provider, model, effort, text: createHash('sha256').update(instructions(role, config)).digest('hex').slice(0, 7), at: new Date(startedAt).toISOString(),
      minutes: Math.round((Date.now() - startedAt) / 6_000) / 10, tokens, denied: denied.length, problem, checks: problem ? [] : checks,
    };
  } finally {
    cleanUp.forEach((action) => action(passed));
  }
}

async function main() {
  const { values, positionals: [role, ...rest] } = parseArgs({ allowPositionals: true, options: { provider: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' }, runs: { type: 'string', default: '1' } } });
  if (!role) {
    const all = readAll(RESULTS);
    return say(all.length ? compare(all) : 'Nothing was measured yet. To start: npm run evals -- <role>');
  }
  if (!ROLES.includes(role) || rest.length) throw new Error(`The roles that can be measured: ${ROLES.join(', ')}`);
  if (!/^[1-9]$/.test(values.runs)) throw new Error('--runs must be from 1 to 9');
  // Skills are left out, so that a result depends on the role, its model and its effort alone.
  const { config: { skills } } = resolve({ project: { version: 1 }, environment: 'local' });
  const project = ['provider', 'model', 'effort'].filter((key) => values[key]).reduce((all, key) => withValue(all, `agents.${role}.${key}`, values[key]), { version: 1, skills: Object.fromEntries(Object.keys(skills).map((name) => [name, false])) });
  const { config, errors } = resolve({ project, environment: 'local' });
  if (errors.length) throw new Error(errors.join('\n'));
  if (role === 'orchestrator' && config.agents[role].provider !== 'anthropic') throw new Error('The orchestrator can only be measured in Claude Code. Leave out --provider.');
  for (let i = 0; i < Number(values.runs); i++) {
    const result = await measure(role, config);
    say(result.checks.map(({ measure: kind, name, passed, detail }) => `${passed ? '✔' : '✘'} ${kind}: ${name}${detail ? `\n    ${detail.replaceAll('\n', '\n    ')}` : ''}`));
    if (result.problem) say(`Result not valid: ${result.problem}`);
    say(`Stored: ${save(RESULTS, result)}`, '');
    if (result.problem) process.exitCode = 1;
  }
  say(compare(readAll(RESULTS).filter((result) => result.role === role)));
}

await main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
