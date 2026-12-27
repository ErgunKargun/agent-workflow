#!/usr/bin/env node
/** The command of the workflow. The orchestrator runs it for the user, who can run it as well. */
import { randomUUID } from 'node:crypto';
import { instructions, overview } from './agents.mjs';
import { runCodex } from './codex.mjs';
import { ROLES, values, withValue } from './config.mjs';
import { examine, modelProblems } from './doctor.mjs';
import { locate } from './git.mjs';
import { init } from './init.mjs';
import { checkRun, checkStart } from './policy.mjs';
import { readProject, readSession, saveSession, withOverrides, writeRoles } from './project.mjs';
import { publish } from './publish.mjs';
import { unlessDone } from './run.mjs';
import { begin, claim, inspect, readRun, readRuns, saveRun } from './runs.mjs';

const USAGE = `Kullanım:
  aw init                        sistemi bu projeye kurar
  aw doctor                      kurulumu ve modelleri denetler
  aw agents                      rolleri, modellerini ve eforlarını gösterir
  aw config                      geçerli ayarı gösterir
  aw config set <yol> <değer>    ayarı bu oturum için değiştirir, örneğin agents.coder.effort max
                                 (birbirine bağlı ayarlar için birden çok yol ve değer yazılabilir)
  aw config publish              oturumun ayarını kalıcı yapan PR'ı açar
  aw run <rol>                   Codex rolünü çalıştırır; görevi standart girdiden okur
  aw runs                        rollerin son çalışmalarını gösterir
  aw runs end <kimlik>           yarıda kalmış bir çalışmanın kaydını kapatır`;

const session = process.env.CLAUDE_CODE_SESSION_ID;
const say = (...lines) => console.log(lines.flat().join('\n'));
const refuse = (text) => { throw new Error(text); };
const bullets = (lines) => lines.map((line) => `- ${line}`).join('\n');
const listed = (settings) => values(settings).map(([path, value]) => `${path} = ${JSON.stringify(value)}`);

function current(online = false) {
  const project = readProject({ dir: process.cwd(), session, online });
  if (project?.config) return project;
  return refuse(project?.notice ?? 'Bu klasörde ajan sistemi kurulu değil. Kurmak için: aw init');
}

/** What the user should know about the settings before looking at them. */
const remarks = ({ errors, overrides }) => [
  ...(errors.length ? [`Ayar hatalı, bu yüzden hiçbir rol başlamaz:\n${bullets(errors)}`, ''] : []),
  ...(listed(overrides).length ? [`Yalnızca bu oturum için:\n${bullets(listed(overrides))}`, ''] : []),
];

/** `max` stays a text, `true`, `60` and `["Read"]` become what they look like. */
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function set(args) {
  if (args.length === 0 || args.length % 2) refuse(USAGE);
  const project = current();
  const known = readSession(project, session) ?? refuse('Geçici ayar açık bir Claude Code oturumuna bağlıdır; bu komutu orada orchestrator çalıştırır.');
  let overrides = project.overrides;
  for (let i = 0; i < args.length; i += 2) overrides = withValue(overrides, args[i], parse(args[i + 1]));
  const next = withOverrides(project, overrides);
  const wrong = next.errors.filter((error) => !project.errors.includes(error));
  if (wrong.length) refuse(`Ayar değişmedi:\n${bullets(wrong)}`);
  const changed = ROLES.filter((role) => next.config.agents[role].enabled && ['enabled', 'provider', 'model', 'effort'].some((key) => next.config.agents[role][key] !== project.config.agents[role][key]));
  const problems = await modelProblems(changed.map((role) => next.config.agents[role]));
  if (problems.length) refuse(`Ayar değişmedi, çünkü rol bununla çalışamaz:\n${bullets(problems)}\nHangi model ve eforun kullanılacağına kullanıcı karar verir.`);

  saveSession(project, { ...known, overrides });
  // The files belong where the session looks for them. This command may run in another worktree.
  const { errors } = writeRoles(next, known.root);
  say(...remarks({ ...next, errors: [...next.errors, ...errors] }), 'Kullanıcının bir sonraki mesajından itibaren geçerli, bu oturumla birlikte biter. Kalıcı yapmak için: aw config publish');
  const { model, effort } = next.config.agents.orchestrator;
  if (changed.includes('orchestrator')) say(`Ana oturumun modelini kullanıcı değiştirir: /model ${model} ve /effort ${effort}`);
}

async function runRole(role) {
  const project = current();
  const { config, errors, folder, root } = project;
  if (role !== 'orchestrator' && config.agents[role]?.provider === 'anthropic') refuse(`${role} rolü Claude ile çalışır; onu Agent aracı başlatır.`);
  // The approvals are part of the work record, which does not exist yet. A question to the user was asked by the hook.
  const refused = checkStart({ config, errors, role, runs: readRuns(folder), root, now: Date.now(), approvals: null });
  if (refused?.decision === 'deny') refuse(refused.reason);
  let task = '';
  if (!process.stdin.isTTY) for await (const chunk of process.stdin.setEncoding('utf8')) task += chunk;
  if (!task.trim()) refuse('Görev boş. Onu standart girdiden ver.');

  const settings = config.agents[role];
  const { model, effort } = settings;
  let run = { ...begin({ id: `codex-${randomUUID().slice(0, 8)}`, role, session: session ?? 'terminal', root, config }), model, effort };
  const done = unlessDone(() => saveRun(folder, { ...run, endedAt: Date.now(), problem: 'Bitmeden durduruldu.' }));
  run = await claim(folder, run);
  const late = checkRun({ config, errors, run, runs: readRuns(folder), model, effort, now: Date.now() });
  const answer = late ? { problem: late } : await runCodex({ prompt: `${instructions(role, settings)}\n## Your task\n\n${task}`, model, effort, writes: settings.write.length > 0, cwd: root, deadline: run.startedAt + settings.timeoutMinutes * 60_000 });
  const problem = [answer.problem, inspect(project, run).problem].filter(Boolean).join('\n') || null;
  done();
  const endedAt = Date.now();
  saveRun(folder, { ...run, endedAt, problem, usage: answer.usage ?? null, told: true });
  if (problem) refuse(`${role} rolünün sonucu kullanılamaz: ${problem}`);
  const { input_tokens: input = '?', output_tokens: output = '?' } = answer.usage;
  say(answer.text, '', '---', `${role}: ${model}, ${effort}, ${minutes(run, endedAt)}, girdi ${input} ve çıktı ${output} token`);
}

const minutes = (run, end = run.endedAt ?? Date.now()) => `${Math.max(1, Math.round((end - run.startedAt) / 60_000))} dakika`;

const commands = {
  init() {
    const { root } = locate(process.cwd()) ?? refuse('Bu klasör bir Git deposu değil.');
    say(init(root), 'Dosyalar varsayılan dala birleşince sistem yeni oturumlarda açılır.');
  },

  async doctor() {
    const found = readProject({ dir: process.cwd(), session, online: true });
    const results = await examine({ root: locate(process.cwd())?.root, found });
    for (const { name, problems } of results) say(problems.length ? `✗ ${name}\n${bullets(problems).replace(/^/gm, '  ')}` : `✓ ${name}`);
    if (results.some(({ problems }) => problems.length)) process.exitCode = 1;
  },

  agents() {
    const project = current();
    say(...remarks(project), overview(project.config));
  },

  async config([action, ...args]) {
    if (action === 'set') return set(args);
    if (action === 'publish') {
      const { url, others } = await publish(current(true));
      return say(`PR hazır: ${url}`, 'Kullanıcı birleştirince yeni oturumlarda kalıcı olur.', ...(others.length ? [`Ayarı değiştiren eski PR'lar da açık; yenisi birleşince kapatılmalı:\n${bullets(others)}`] : []));
    }
    if (action) refuse(USAGE);
    const project = current();
    return say(`Kaynak: ${project.source}. Ortam: ${project.environment === 'cloud' ? 'bulut' : 'bilgisayar'}.`, '', ...remarks(project), JSON.stringify(project.config, null, 2));
  },

  run: ([role]) => (role ? runRole(role) : refuse(USAGE)),

  runs([action, id]) {
    const { folder } = current();
    if (action === 'end') {
      const run = (id && readRun(folder, id)) ?? refuse(`Böyle bir çalışma yok: ${id ?? 'kimlik yazılmadı'}`);
      if (run.endedAt) return say(`${run.role} (${id}) zaten bitmiş.`);
      saveRun(folder, { ...run, endedAt: Date.now(), problem: 'Kaydı elle kapatıldı.', told: true });
      return say(`${run.role} (${id}) kaydı kapatıldı.`);
    }
    if (action) refuse(USAGE);
    const last = readRuns(folder).sort((a, b) => b.startedAt - a.startedAt).slice(0, 10);
    const state = (run) => (!run.endedAt ? 'çalışıyor' : run.problem ? `sorunlu: ${run.problem.split('\n')[0]}` : 'bitti');
    return say(last.length ? ['| Rol | Kimlik | Model | Efor | Süre | Durum |', '|---|---|---|---|---|---|', ...last.map((run) => `| ${run.role} | ${run.id} | ${run.model ?? '?'} | ${run.effort ?? '?'} | ${minutes(run)} | ${state(run)} |`)] : 'Henüz hiçbir rol çalışmadı.');
  },
};

const [name, ...args] = process.argv.slice(2);
try {
  if (Object.hasOwn(commands, name ?? '')) await commands[name](args);
  else {
    say(USAGE);
    process.exitCode = name === undefined || /^(help|-h|--help)$/.test(name) ? 0 : 1;
  }
} catch (error) {
  // An error of our own explains itself; any other is a defect, so the place matters.
  console.error(error.constructor === Error ? error.message : error.stack);
  process.exitCode = 1;
}
