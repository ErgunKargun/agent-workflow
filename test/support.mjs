/** What several tests need: throwaway projects and stand-ins for the programs the workflow calls. */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { defaults } from '../scripts/config.mjs';
import { HEADINGS } from '../scripts/documents.mjs';
import { changeSession, readSession } from '../scripts/project.mjs';
import { approve, EMPTY, parse, render, versionOf } from '../scripts/record.mjs';
import { readRuns } from '../scripts/runs.mjs';

export const CONFIG = '.agentic/config.json';

/** On the Windows machines of GitHub the usual place is on a slow disk. */
const PLACE = (process.platform === 'win32' && process.env.RUNNER_TEMP) || tmpdir();

// The Git on the path of Windows only starts the real one. Taking that one saves a program with every call.
if (process.platform === 'win32') {
  const programs = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', 'bin');
  process.env.PATH = `${programs}${delimiter}${process.env.PATH}`;
}

/** A folder that is gone after the test. The space in its name is there on purpose. */
export function folder(t) {
  const path = realpathSync.native(mkdtempSync(join(PLACE, 'aw test ')));
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }));
  return path;
}

/** Waits until something is so, for ten seconds at most. */
export async function waitFor(ready) {
  for (let i = 0; i < 100 && !ready(); i++) await sleep(100);
  assert.ok(ready());
}

/** Whether the program with this number still runs. */
export function alive(pid) {
  try {
    process.kill(Number(pid), 0);
  } catch {
    return false;
  }
  // One that has ended keeps its number until the system collects it.
  return process.platform === 'win32' || /^[^Z]/.test(spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim());
}

export function workcopy(root) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const read = (path) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  return { root, git, put, read, commit: (message, ...paths) => { git('add', '-A', ...paths); git('commit', '-q', '-m', message); } };
}

const models = new Map();
/** A folder with a project and its "origin", made once for the same settings. Copying it takes far less time on Windows than starting Git for each step. */
function model(settings) {
  if (models.has(settings)) return models.get(settings);
  const home = folder({ after: (remove) => process.once('exit', remove) });
  mkdirSync(join(home, 'origin'));
  const origin = workcopy(join(home, 'origin'));
  origin.git('init', '-q', '-b', 'master');
  origin.put('src/a.js', 'one\n');
  if (settings) origin.put(CONFIG, settings);
  origin.commit('first');
  origin.git('clone', '-q', origin.root, join(home, 'work'));
  workcopy(join(home, 'work')).git('remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  // Otherwise Git starts another program after many commands, to see whether it should clean up.
  for (const name of ['origin', 'work']) appendFileSync(join(home, name, '.git', 'config'), '[maintenance]\n\tauto = false\n[receive]\n\tautogc = false\n');
  models.set(settings, home);
  return home;
}

/** A project cloned from an "origin" whose default branch holds these settings; null leaves them out. */
export function clone(t, settings = { version: 1 }) {
  const home = folder(t);
  cpSync(model(settings && (typeof settings === 'string' ? settings : JSON.stringify(settings))), home, { recursive: true });
  const [origin, work] = ['origin', 'work'].map((name) => workcopy(join(home, name)));
  // It looks like a project on GitHub, but Git reads and writes the folder beside it.
  appendFileSync(join(work.root, '.git', 'config'), `[url ${JSON.stringify(origin.root)}]\n\tinsteadOf = https://github.com/o/r.git\n`);
  return { folder: home, origin, work };
}

const sections = (headings, texts) => headings.map((name) => `## ${name}\n\n${texts[name] ?? 'None.'}\n`).join('\n');
/** The two documents of a work item, in a form that passes every check. */
export const documents = (number, { size = 'normal', risk = 'normal', docs = 'no' } = {}) => ({
  requirements: sections(HEADINGS.requirements, { Requirements: `- REQ-${number}-1 The address changes.`, 'Acceptance criteria': `- AC-${number}-1 (REQ-${number}-1) [test] A wrong address is refused.` }),
  design: `---\nsize: ${size}\nrisk: ${risk}\ndocs: ${docs}\n---\n\n${sections(HEADINGS.design, { Tasks: `### 1. Address\n\nREQ-${number}-1` })}`,
});

/**
 * A work item as GitHub holds it. `approved` names the documents with an approval, `record` changes its hidden state.
 * Runs that say nothing else have worked with these documents.
 */
export function item(number, { approved = [], record = {}, requirements = null, design = null, ...issue } = {}) {
  const runs = (record.runs ?? []).map((run) => ({ version: versionOf({ requirements, design }), ...run }));
  const body = render(approve({ state: { ...EMPTY, ...record, runs }, request: 'Request', requirements, design }, approved, '2026-12-27T10:15:00Z'));
  return { number, title: `Item ${number}`, state: 'open', state_reason: null, user: { login: 'o' }, body, ...issue };
}

/** The state of the GitHub that test/fake-gh.mjs plays for a cloned project, and ways to read and change it. */
export function hub({ folder: home, origin }) {
  const file = join(home, 'hub', 'github.json');
  const read = () => JSON.parse(readFileSync(file, 'utf8'));
  const change = (values) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify({ ...(existsSync(file) && read()), ...values })); };
  change({ repository: 'o/r', login: 'o', private: false, origin: origin.root, issues: [], pulls: [], writes: [] });
  return { file, read, change };
}

/** Merges the branch of a pull request the way the gate does, as one commit on the default branch. Returns that commit. */
export function land({ origin, github }, number) {
  const { pulls } = github.read();
  const pull = pulls.find((p) => p.number === number);
  origin.git('merge', '--quiet', '--squash', pull.head);
  origin.git('commit', '--quiet', '--allow-empty', '-m', pull.title);
  const commit = origin.git('rev-parse', 'HEAD');
  Object.assign(pull, { state: 'closed', draft: false, sha: origin.git('rev-parse', pull.head), merged_at: new Date().toISOString(), merge_commit_sha: commit });
  github.change({ pulls });
  return commit;
}

/** Lets a version come out, with the newest commit of the default branch. */
export function release({ origin, github }, tag) {
  origin.git('tag', tag);
  github.change({ releases: [...github.read().releases ?? [], { tag_name: tag }] });
}

/** Adds a run of the tests after a merge. */
export function tested({ github }, commit, { status = 'completed', conclusion = 'success', ...run } = {}) {
  const runs = github.read().workflows?.['post-merge.yml'] ?? [];
  github.change({ workflows: { ...github.read().workflows, 'post-merge.yml': [{ id: 700 + runs.length, status, conclusion, head_branch: 'master', head_sha: commit, created_at: new Date().toISOString(), ...run }, ...runs] } });
}

/**
 * Puts stand-ins for programs first on the path, in the form npm installs them.
 * @param plans what each program does, by its name; test/fake-<name>.mjs reads it from FAKE_<NAME>
 */
export function standIns(t, plans) {
  const bin = folder(t);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, CLAUDE_CODE_EXECPATH: '' };
  for (const [name, plan] of Object.entries(plans)) {
    const script = fileURLToPath(new URL(`fake-${name}.mjs`, import.meta.url));
    if (process.platform === 'win32') writeFileSync(join(bin, `${name}.cmd`), `@"${process.execPath}" "${script}" %*\r\n`);
    else {
      writeFileSync(join(bin, name), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
      chmodSync(join(bin, name), 0o755);
    }
    env[`FAKE_${name.toUpperCase()}`] = JSON.stringify(plan);
  }
  return env;
}

/** Lets this process itself find the stand-ins until the test is over. */
export function useStandIns(t, plans) {
  const before = { ...process.env };
  t.after(() => {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  });
  Object.assign(process.env, standIns(t, plans));
}

export const HOOK = fileURLToPath(new URL('../scripts/hook.mjs', import.meta.url));
export const AW = fileURLToPath(new URL('../scripts/aw.mjs', import.meta.url));
export const MAIN = { model: 'claude-opus-5-6', effort: { level: 'max' } };
/** What Claude Code says about a role that works with the standard effort. */
export const acting = (role) => ({ agent_type: role, model: 'claude-opus-5-6', effort: { level: defaults.agents[role]?.effort ?? 'max' } });
export const contextOf = (answer) => answer?.hookSpecificOutput?.additionalContext ?? '';

/** The main session of most tests is Claude Code, whatever the defaults say. */
const withClaude = (settings = { version: 1 }) => (settings?.version && !settings.agents?.orchestrator && !settings.local && !settings.cloud ? { ...settings, agents: { ...settings.agents, orchestrator: { provider: 'anthropic', model: MAIN.model, effort: MAIN.effort.level } } } : settings);

/**
 * A project in which `aw` and the hooks run as they do in the session "s1", with stand-ins for the programs they call.
 * @param plans what the stand-ins of Claude, Codex, Copilot, npm and npx do
 */
export function installed(t, settings, plans = {}) {
  const { folder: home, origin, work } = clone(t, withClaude(settings));
  const github = hub({ folder: home, origin });
  const identity = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((who) => [[`GIT_${who}_NAME`, 't'], [`GIT_${who}_EMAIL`, 't@example.com']]));
  // No test fetches a skill. The project itself has a longer entry of its own in its settings.
  const offline = join(home, 'gitconfig');
  writeFileSync(offline, `[url ${JSON.stringify(join(home, 'nowhere/'))}]\n\tinsteadOf = https://github.com/\n`);
  const env = { ...standIns(t, { claude: {}, codex: {}, copilot: { home: join(home, 'copilot') }, npm: {}, npx: {}, ...plans, gh: { file: github.file } }), ...identity, GIT_CONFIG_GLOBAL: offline, COPILOT_HOME: join(home, 'copilot'), CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_CODE_REMOTE: '' };
  const place = { common: join(work.root, '.git') };
  /** What is remembered of a session, after changing it if asked to. */
  const session = (change, id = 's1') => {
    if (change) changeSession(place, id, { id, root: work.root, startedAt: 1, overrides: {}, chosen: true, ...readSession(place, id), ...change });
    return readSession(place, id);
  };
  const aw = (args, { input = '', cwd = work.root, ...more } = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [AW, ...(Array.isArray(args) ? args : args.split(' '))], { cwd, input, encoding: 'utf8', env: { ...env, ...more } });
    return { status, text: stdout + stderr };
  };
  const hook = (event, input = {}, { env: more = {}, session: id = 's1', seconds } = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [HOOK, ...(seconds ? [String(seconds)] : [])], {
      input: JSON.stringify({ session_id: id, cwd: work.root, hook_event_name: event, ...input }), encoding: 'utf8', env: { ...env, CLAUDE_PROJECT_DIR: work.root, ...more },
    });
    assert.equal(status, 0, stderr);
    return stdout ? JSON.parse(stdout) : null;
  };
  return { folder: home, origin, work, github, env, session, aw, hook, runs: () => readRuns(join(place.common, 'agentic')) };
}

/** The portfolio of the owner beside an installed project. Git reads and writes the folder that plays its repository. */
export function withSite({ folder: home, github: { read, change }, env }) {
  const name = 'o/o.github.io';
  mkdirSync(join(home, 'site'));
  const origin = workcopy(join(home, 'site'));
  origin.git('init', '-q', '-b', 'master');
  origin.put('package.json', JSON.stringify({ scripts: { build: 'x', test: 'x' } }));
  origin.put('src/projects.js', "export default ['https://github.com/o/r-server'];\n");
  origin.commit('site');
  Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${origin.root}.insteadOf`, GIT_CONFIG_VALUE_0: `https://github.com/${name}.git` });
  const site = { read: () => read().others[name], change: (values) => change({ others: { ...read().others, [name]: { ...read().others?.[name], ...values } } }) };
  site.change({ origin: origin.root, private: false, issues: [], pulls: [] });
  return { origin, github: site };
}

/** An installed project for tests of the hooks. Every session that starts there works on item 12. */
export function hooked(t, settings) {
  const project = installed(t, settings);
  const { work, github, session } = project;
  github.change({ issues: [item(12)] });
  const hook = (event, input = {}, options = {}) => {
    const answer = project.hook(event, input, options);
    if (event === 'SessionStart' && session(null, options.session)) session({ work: 12, chosen: true }, options.session);
    return answer;
  };
  const role = (name, more = {}) => ({ agent_id: `id-${name}`, ...acting(name), ...more });
  const start = (type, more = {}) => hook('PreToolUse', { ...MAIN, tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'x', ...more } })?.hookSpecificOutput;
  const uses = (who, tool_name, tool_input, more = {}) => hook('PreToolUse', { ...(who ? role(who) : MAIN), tool_name, tool_input, ...more })?.hookSpecificOutput;
  /** Puts the documents of item 12 on GitHub and into the working copy, on its branch. */
  const prepare = ({ approved = ['requirements', 'design'], branch = 'feature/x', ...plan } = {}) => {
    const texts = documents(12, plan);
    github.change({ issues: [item(12, { ...texts, approved, record: { branch } })] });
    for (const [name, text] of Object.entries(texts)) work.put(`.agentic/work/12/${name}.md`, text);
    if (branch && work.git('branch', '--show-current') !== branch) work.git('switch', '-q', '-c', branch);
    return texts;
  };
  return { ...project, hook, role, start, uses, prepare, recorded: () => parse(github.read().issues[0].body), agentFile: (name) => join(work.root, '.claude', 'agents', `${name}.md`) };
}

/** A run that ended well, as the record of an item shows it. */
export const DONE = (role, more = {}) => ({ id: `run-${role}`, role, model: 'claude-opus-5-6', effort: 'high', startedAt: 1, minutes: 3, failed: false, tokens: null, env: 'local', ...more });
export const DESCRIPTION = '## Summary\n\nx\n\n## Requirements\n\nx\n\n## Technical changes\n\nx\n\n## Tests\n\nx\n\n## Known risks\n\nx\n\n## Breaking changes\n\nx\n\n## Documentation impact\n\nx';

/** An installed project whose session is on item 12, with both documents approved unless said otherwise. */
export function onItem(t, { settings, plans, ...issue } = {}) {
  const it = installed(t, settings, plans);
  const texts = documents(12);
  it.github.change({ issues: [item(12, { title: 'Change the e-mail', approved: ['requirements', 'design'], ...texts, ...issue })] });
  it.session({ work: 12 });
  const { git } = it.work;
  return {
    ...it, texts,
    recorded: () => parse(it.github.read().issues.find(({ number }) => number === 12).body),
    branch: () => git('branch', '--show-current'),
    document: (name) => join(it.work.root, '.agentic', 'work', '12', `${name}.md`),
    ok: (args, options) => { const { status, text } = it.aw(args, options); assert.equal(status, 0, `${args}: ${text}`); return text; },
    fails: (args, expected, options) => { const { status, text } = it.aw(args, options); assert.equal(status, 1, `${args}: ${text}`); assert.match(text, expected); },
  };
}

/**
 * Runs an action of this repository against a small stand-in for the GitHub API of the repository me/app.
 * @param script its path from the root of this repository
 * @param answer gets { method, path, query, body } and returns the answer: a text, an object, or undefined for "not found". Lists are cut into pages here, as on GitHub of 30 when no number is asked for.
 * @param refuse requests that fail: { on, status, times }, where `on` is the method with the path. Without a status the connection breaks.
 * @returns what it printed, its exit code, and what it wrote as [method, path, body]
 */
export async function runAction(script, { answer, inputs = {}, env = {}, refuse = [], cwd } = {}) {
  const writes = [];
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const query = Object.fromEntries(searchParams);
    const path = decodeURIComponent(pathname).replace('/repos/me/app', '');
    const body = text ? JSON.parse(text) : null;
    if (request.method !== 'GET' && path !== '/graphql') writes.push([request.method, path, body]);
    const refusal = refuse.find(({ on, times = Infinity }) => times > 0 && on === `${request.method} ${path}`);
    if (refusal) {
      refusal.times = (refusal.times ?? Infinity) - 1;
      return refusal.status ? response.writeHead(refusal.status).end('{}') : request.socket.destroy();
    }
    const found = answer({ method: request.method, path, query, body });
    const { page: at = 1, per_page: size = 30 } = query;
    const page = (value) => (Array.isArray(value) ? value.slice((at - 1) * size, at * size) : value);
    const cut = Array.isArray(found) ? page(found) : found && typeof found === 'object' ? Object.fromEntries(Object.entries(found).map(([key, value]) => [key, page(value)])) : found;
    return response.writeHead(found === undefined ? 404 : 200).end(typeof cut === 'string' ? cut : JSON.stringify(cut ?? {}));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const child = spawn(process.execPath, [fileURLToPath(new URL(`../${script}`, import.meta.url))], {
    cwd,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GITHUB_REPOSITORY: 'me/app', GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_SERVER_URL: 'https://github.com', INPUT_TOKEN: 'test',
      ...Object.fromEntries(Object.entries(inputs).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value])), ...env,
    },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
  const [code] = await once(child, 'close');
  server.close();
  return { code, writes, output };
}
