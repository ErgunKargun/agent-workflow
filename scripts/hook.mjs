/** Connects the decisions of policy.mjs with the events of Claude Code. One process runs for each event. */
import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { instructions, overview, writeAgents } from './agents.mjs';
import { changedSince, snapshot } from './changes.mjs';
import { ROLES } from './config.mjs';
import { currentBranch, locate } from './git.mjs';
import { checkChanges, checkCommand, checkModel, checkRun, checkSpawn, checkTool, checkWrite, writtenFiles } from './policy.mjs';
import { isKnown, openProject, readRun, readRuns, remember, saveRun, SETTINGS, syncProject } from './project.mjs';

const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const FILE_TOOLS = { Edit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' };
const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
const isRole = (name) => name !== 'orchestrator' && ROLES.includes(name);

const say = (event, text) => (text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : null);
const decide = ({ decision, reason }) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
const deny = (reason) => decide({ decision: 'deny', reason });
/** Ends the turn of the subagent the hook runs in. The main session goes on. */
const stop = (reason) => ({ continue: false, stopReason: reason, ...deny(reason) });

/** The folder a path really leads to, also when the file or some folders do not exist yet. */
function reach(path) {
  const rest = [];
  for (let at = path, links = 0; ; ) {
    const entry = lstatSync(at, { throwIfNoEntry: false });
    if (entry?.isSymbolicLink() && !existsSync(at) && links++ < 40) at = resolve(dirname(at), readlinkSync(at));
    else if (entry || dirname(at) === at) {
      const real = existsSync(at) ? realpathSync.native(at) : at;
      return { folder: entry?.isDirectory() || rest.length ? real : dirname(real), path: join(real, ...rest) };
    } else {
      rest.unshift(basename(at));
      at = dirname(at);
    }
  }
}

const within = (folder, path) => {
  const way = relative(folder, path);
  return !isAbsolute(way) && way !== '..' && !way.startsWith(`..${sep}`);
};

/** Why a role may not write this file, or null. The file is judged inside the working copy it is part of. */
function checkFile(project, input, role, name) {
  const { folder, path } = reach(resolve(input.cwd, name));
  const place = locate(folder);
  if (place?.common === project.common) return checkWrite({ config: project.config, role, path: relative(place.root, path).split(sep).join('/') });
  // Outside of the project the usual permissions of Claude Code apply to the main session. A role only needs room for drafts.
  if (role === 'orchestrator' || [input.scratchpad_dir, tmpdir()].some((free) => free && within(reach(free).path, path))) return null;
  return `${role} rolü proje dışına yazamaz: ${name}. Geçici dosya için şu klasörü kullan: ${input.scratchpad_dir ?? tmpdir()}`;
}

/** The working copy a tool is used in. */
function workplace(project, input) {
  const place = locate(input.cwd);
  return place?.common === project.common ? place : project;
}

/** Problems of finished roles that the main session has not heard of yet. */
function news(project, session) {
  const open = readRuns(project.folder).filter((run) => run.session === session && run.endedAt && run.problem && !run.told);
  for (const run of open) saveRun(project.folder, { ...run, told: true });
  return open.map((run) => `${run.role} rolünün sonucu bu hâliyle kullanılamaz (${run.id}): ${run.problem}`).join('\n');
}

const newRun = (input, place) => ({
  id: input.agent_id, role: input.agent_type, session: input.session_id, root: place.root,
  startedAt: Date.now(), endedAt: null, model: null, effort: null, before: snapshot(place.root), corrections: 0, problem: null, told: false,
});

const CORRECTIONS = 2;

/**
 * Looks at the files that changed while a role worked.
 * @returns {{ again?: string, problem?: string }} `again` sends the role back to work, `problem` makes its result unusable
 */
function review(project, run) {
  const paths = changedSince(run.root, run.before, project.defaultBranch);
  if (!paths) return { problem: 'Hangi dosyaların değiştiği okunamadı. Sonucu kullanmadan önce çalışma kopyasını kullanıcıyla birlikte kontrol et.' };
  const foreign = checkChanges({ config: project.config, run, runs: readRuns(project.folder), paths });
  if (foreign.length === 0) return {};
  const names = foreign.slice(0, 20).join(', ') + (foreign.length > 20 ? ` ve ${foreign.length - 20} dosya daha` : '');
  if (run.corrections < CORRECTIONS) return { again: `Sen çalışırken yetkinde olmayan dosyalar değişti: ${names}. Değişikliği sen yaptıysan geri al. Sen yapmadıysan dokunma ve raporunda yaz.` };
  return { problem: `Yetkisi dışındaki dosyalar değişti ve geri alınmadı: ${names}. Değişikliği kullanıcı yapmış olabilir; ona sormadan geri alma ve commit ettirme.` };
}

/** What the main session needs to know at its start. */
function briefing(project) {
  const { config, errors, overrides, source, environment, ended } = project;
  const values = (settings) => Object.entries(settings.agents ?? {}).flatMap(([role, fields]) => Object.entries(fields).map(([key, value]) => `agents.${role}.${key} = ${JSON.stringify(value)}`)).join(', ');
  return [
    instructions('orchestrator', config.agents.orchestrator),
    '## Bu oturum\n',
    `- \`aw\` komutu: \`node "${join(PLUGIN, 'scripts', 'aw.mjs').replaceAll('\\', '/')}"\``,
    `- Ayar: ${source}. Ortam: ${environment === 'cloud' ? 'bulut' : 'bilgisayar'}.`,
    ...(Object.keys(overrides).length ? [`- Bu oturumun geçici ayarı: ${values(overrides)}`] : []),
    ...(ended ? [`- Önceki oturumun geçici ayarı sona erdi: ${values(ended)}. Kullanıcıya söyle; kalıcı olmasını isterse \`aw config publish\` gerekir.`] : []),
    ...(errors.length ? [`\n**Ayar hatalı, bu yüzden hiçbir rol başlamaz.** Kullanıcıya şunları aynen göster:\n${errors.map((e) => `- ${e}`).join('\n')}`] : [`\n${overview(config)}`]),
  ].join('\n');
}

/** Introduces the workflow to a session. */
function introduce(event, input, options) {
  const dir = process.env.CLAUDE_PROJECT_DIR ?? input.cwd;
  const project = syncProject({ dir, ...options });
  if (project?.notice) return say(event, project.notice);
  if (!project) {
    // A cloud session with several repositories starts in the folder above them.
    const managed = event === 'SessionStart' && !locate(dir) && existsSync(dir) && readdirSync(dir).filter((name) => existsSync(join(dir, name, SETTINGS)));
    return managed && managed.length ? say(event, `Ajan sistemi bu oturumda kapalı: oturum bir deponun içinde değil, üst klasörde başladı (${managed.join(', ')}). Kullanıcı sistemi istiyorsa oturumu tek depoyla başlatmalı; bunu ona söyle.`) : null;
  }
  remember(project.folder, input.session_id);
  return { ...say(event, briefing(project)), ...(project.errors.length && { systemMessage: `agent-workflow: ayar hatalı, hiçbir rol başlamaz.\n${project.errors.join('\n')}` }) };
}

const handlers = {
  SessionStart: (input) => introduce('SessionStart', input, { online: ['startup', 'resume'].includes(input.source), fresh: input.source === 'startup' }),

  UserPromptSubmit(input) {
    const project = openProject({ dir: process.env.CLAUDE_PROJECT_DIR ?? input.cwd });
    // The plugin may have been loaded after the session had started; then this is the first chance.
    if (!project || !isKnown(project.folder, input.session_id)) return introduce('UserPromptSubmit', input, { fresh: true });
    syncProject({ dir: project.projectRoot });
    return say('UserPromptSubmit', news(project, input.session_id));
  },

  PreToolUse(input) {
    const project = openProject({ dir: process.env.CLAUDE_PROJECT_DIR ?? input.cwd });
    if (!project) return null;
    const { tool_name: tool, tool_input: call = {}, agent_id: agent } = input;
    const { config, errors, folder } = project;
    const role = agent ? input.agent_type : 'orchestrator';
    const place = workplace(project, input);
    const used = { model: input.model, effort: input.effort?.level };

    if (tool === 'Agent') {
      // Approvals are part of the work record, which does not exist yet. Unknown means that no role that needs one starts.
      const decision = checkSpawn({ config, errors, call, caller: { agent: agent && role, ...used }, runs: readRuns(folder), root: place.root, now: Date.now(), approvals: null });
      if (decision?.decision === 'deny') return decide(decision);
      if (isRole(call.subagent_type)) {
        const written = writeAgents(project.projectRoot, join(project.common, 'info', 'exclude'), config);
        if (written.errors.length) return deny(written.errors.join('\n'));
        if (written.changed.includes(call.subagent_type)) return deny(`${call.subagent_type} rolünün dosyası ayarla aynı değildi ve yeniden yazıldı. Claude Code yeni hâlini kullanıcının bir sonraki mesajında okur; rolü o zaman başlat.`);
      }
      return decision && decide(decision);
    }

    if (agent && isRole(role)) {
      const known = readRun(folder, agent) ?? newRun(input, place);
      // Another hook may keep a role going after its end was noted.
      const run = { ...known, ...used, ...(known.endedAt && { endedAt: null, problem: null, told: false }) };
      saveRun(folder, run);
      if (tool === 'SubagentHandback') {
        const wrong = checkModel({ config, role, ...used });
        const { again, problem } = wrong ? { problem: wrong } : review(project, run);
        saveRun(folder, { ...run, corrections: run.corrections + (again ? 1 : 0), problem: problem ?? null });
        return again ? deny(again) : wrong ? stop(wrong) : null;
      }
      const reason = checkRun({ config, errors, run, runs: readRuns(folder), ...used, now: Date.now() });
      if (reason) {
        saveRun(folder, { ...run, endedAt: Date.now(), problem: reason });
        return stop(reason);
      }
    }

    const files = FILE_TOOLS[tool] && call[FILE_TOOLS[tool]] ? [call[FILE_TOOLS[tool]]] : SHELL_TOOLS.includes(tool) ? writtenFiles(call.command ?? '') : [];
    for (const file of files) {
      const reason = checkFile(project, input, role, file);
      if (reason) return deny(reason);
    }
    const decision = SHELL_TOOLS.includes(tool) ? checkCommand({ config, role, text: call.command ?? '', branch: currentBranch(place), defaultBranch: project.defaultBranch }) : null;
    if (decision) return decide(decision);
    const refused = checkTool(tool, call);
    if (refused) return deny(refused);
    return agent ? null : say('PreToolUse', news(project, input.session_id));
  },

  SubagentStart(input) {
    const project = isRole(input.agent_type) ? openProject({ dir: process.env.CLAUDE_PROJECT_DIR ?? input.cwd }) : null;
    if (project) saveRun(project.folder, newRun(input, workplace(project, input)));
    return null;
  },

  SubagentStop(input) {
    const project = isRole(input.agent_type) && input.agent_id ? openProject({ dir: process.env.CLAUDE_PROJECT_DIR ?? input.cwd }) : null;
    const run = project && readRun(project.folder, input.agent_id);
    if (!run) return null;
    const used = { model: input.model ?? run.model, effort: input.effort?.level ?? run.effort };
    const wrong = run.problem ?? checkModel({ config: project.config, role: run.role, ...used });
    const { again, problem } = wrong ? { problem: wrong } : review(project, run);
    if (again) {
      saveRun(project.folder, { ...run, ...used, corrections: run.corrections + 1 });
      return { decision: 'block', reason: again };
    }
    saveRun(project.folder, { ...run, ...used, endedAt: run.endedAt ?? Date.now(), problem: problem ?? null });
    return null;
  },

  PostToolUse(input) {
    const project = openProject({ dir: process.env.CLAUDE_PROJECT_DIR ?? input.cwd });
    const { status, agentId } = input.tool_response ?? {};
    const run = project && agentId ? readRun(project.folder, agentId) : null;
    if (!run) return null;
    // A role that was stopped by a hook or by an error may never have reached its own end.
    if (status === 'completed' && !run.endedAt) saveRun(project.folder, { ...run, endedAt: Date.now() });
    return say('PostToolUse', news(project, input.session_id));
  },
};

let text = '';
for await (const chunk of process.stdin) text += chunk;
const input = JSON.parse(text);
let answer;
try {
  answer = handlers[input.hook_event_name]?.(input);
} catch (error) {
  // Reading and talking go on when a hook breaks, but nothing starts, changes or leaves this computer unchecked.
  const risky = input.hook_event_name === 'PreToolUse' && (input.tool_name === 'Agent' || input.tool_name in FILE_TOOLS || SHELL_TOOLS.includes(input.tool_name) || input.tool_name.startsWith('mcp__'));
  if (risky) answer = deny(`agent-workflow kancası çalışamadı, bu yüzden işlem durduruldu: ${error.message}`);
  else {
    console.error(`agent-workflow: ${error.stack}`);
    process.exitCode = 1;
  }
}
if (answer) process.stdout.write(JSON.stringify(answer));
