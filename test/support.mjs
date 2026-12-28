/** What several tests need: throwaway projects and stand-ins for the programs the workflow calls. */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { HEADINGS } from '../scripts/documents.mjs';
import { changeSession, readSession } from '../scripts/project.mjs';
import { approve, EMPTY, parse, render, versionOf } from '../scripts/record.mjs';
import { readRuns } from '../scripts/runs.mjs';

export const CONFIG = '.agentic/config.json';

/** On the Windows machines of GitHub the usual place is on a slow disk. */
const PLACE = (process.platform === 'win32' && process.env.RUNNER_TEMP) || tmpdir();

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
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  return { root, git, put, commit: (message, ...paths) => { git('add', '-A', ...paths); git('commit', '-q', '-m', message); } };
}

/** A project cloned from an "origin" whose default branch holds these settings; null leaves them out. */
export function clone(t, settings = { version: 1 }) {
  const home = folder(t);
  mkdirSync(join(home, 'origin'));
  const origin = workcopy(join(home, 'origin'));
  origin.git('init', '-q', '-b', 'master');
  origin.put('src/a.js', 'one\n');
  if (settings) origin.put(CONFIG, typeof settings === 'string' ? settings : JSON.stringify(settings));
  origin.commit('first');
  origin.git('clone', '-q', origin.root, join(home, 'work'));
  const work = workcopy(join(home, 'work'));
  // It looks like a project on GitHub, but Git reads and writes the folder beside it.
  work.git('remote', 'set-url', 'origin', 'https://github.com/o/r.git');
  work.git('config', `url.${origin.root}.insteadOf`, 'https://github.com/o/r.git');
  return { folder: home, origin, work };
}

const sections = (headings, texts) => headings.map((name) => `## ${name}\n\n${texts[name] ?? 'Yok.'}\n`).join('\n');
/** The two documents of a work item, in a form that passes every check. */
export const documents = (number, { size = 'normal', risk = 'normal', docs = 'no' } = {}) => ({
  requirements: sections(HEADINGS.requirements, { Gereksinimler: `- REQ-${number}-1 Adres değişir.`, 'Kabul kriterleri': `- AC-${number}-1 (REQ-${number}-1) [test] Geçersiz adres reddedilir.` }),
  design: `---\nsize: ${size}\nrisk: ${risk}\ndocs: ${docs}\n---\n\n${sections(HEADINGS.design, { Görevler: `### 1. Adres\n\nREQ-${number}-1` })}`,
});

/**
 * A work item as GitHub holds it. `approved` names the documents with an approval, `record` changes its hidden state.
 * Runs that say nothing else have worked with these documents.
 */
export function item(number, { approved = [], record = {}, requirements = null, design = null, ...issue } = {}) {
  const runs = (record.runs ?? []).map((run) => ({ version: versionOf({ requirements, design }), ...run }));
  const body = render(approve({ state: { ...EMPTY, ...record, runs }, request: 'İstek', requirements, design }, approved, '2026-12-27T10:15:00Z'));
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

export const HOOK = fileURLToPath(new URL('../scripts/hook.mjs', import.meta.url));
export const AW = fileURLToPath(new URL('../scripts/aw.mjs', import.meta.url));
export const MAIN = { model: 'claude-opus-5-6', effort: { level: 'max' } };
export const contextOf = (answer) => answer?.hookSpecificOutput?.additionalContext ?? '';

/**
 * A project in which `aw` and the hooks run as they do in the session "s1", with stand-ins for the programs they call.
 * @param plans what the stand-ins of Claude and Codex do
 */
export function installed(t, settings, plans = {}) {
  const { folder: home, origin, work } = clone(t, settings);
  const github = hub({ folder: home, origin });
  const identity = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((who) => [[`GIT_${who}_NAME`, 't'], [`GIT_${who}_EMAIL`, 't@example.com']]));
  const env = { ...standIns(t, { claude: {}, codex: {}, ...plans, gh: { file: github.file } }), ...identity, CLAUDE_CODE_SESSION_ID: 's1', CLAUDE_CODE_REMOTE: '' };
  const place = { common: join(work.root, '.git') };
  /** What is remembered of a session, after changing it if asked to. */
  const session = (change, id = 's1') => {
    if (change) changeSession(place, id, { id, root: work.root, startedAt: 1, overrides: {}, ...readSession(place, id), ...change });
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

/** An installed project for tests of the hooks. Every session that starts there works on item 12. */
export function hooked(t, settings) {
  const project = installed(t, settings);
  const { work, github, session } = project;
  github.change({ issues: [item(12)] });
  const hook = (event, input = {}, options = {}) => {
    const answer = project.hook(event, input, options);
    if (event === 'SessionStart' && session(null, options.session)) session({ work: 12 }, options.session);
    return answer;
  };
  const role = (name, more = {}) => ({ agent_id: `id-${name}`, agent_type: name, model: 'claude-opus-5-6', effort: { level: ['coder', 'devops', 'refactor'].includes(name) ? 'high' : 'max' }, ...more });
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
export const DESCRIPTION = '## Özet\n\nx\n\n## Gereksinimler\n\nx\n\n## Teknik değişiklikler\n\nx\n\n## Testler\n\nx\n\n## Bilinen riskler\n\nx\n\n## Bozucu değişiklikler\n\nx\n\n## Doküman etkisi\n\nx';

/** An installed project whose session is on item 12, with both documents approved unless said otherwise. */
export function onItem(t, { settings, ...issue } = {}) {
  const it = installed(t, settings);
  const texts = documents(12);
  it.github.change({ issues: [item(12, { title: 'E-posta değiştirme', approved: ['requirements', 'design'], ...texts, ...issue })] });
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
