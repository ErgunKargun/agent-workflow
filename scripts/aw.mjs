#!/usr/bin/env node
/** The command of the workflow. The orchestrator runs it for the user, who can run it as well. */
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { commitMessage, instructions, overview } from './agents.mjs';
import { readStart } from './approval.mjs';
import { commitFiles, openChanges } from './branches.mjs';
import { installedPlugins } from './claude.mjs';
import { bullets, current, input, refuse, say, session, table } from './cli.mjs';
import { runCodex } from './codex.mjs';
import { isCommon, ROLES, values, withValue } from './config.mjs';
import { examine, modelProblems } from './doctor.mjs';
import * as extras from './extras.mjs';
import { commitDocs } from './flow.mjs';
import { currentBranch, locate } from './git.mjs';
import { init } from './init.mjs';
import * as items from './items.mjs';
import { checkRun, checkStart } from './policy.mjs';
import { changeSession, focusOf, readProject, readSession, withOverrides, writeRoles } from './project.mjs';
import { publish } from './publish.mjs';
import { unlessDone } from './run.mjs';
import { begin, claim, inspect, readRun, readRuns, saveRun, writtenBy } from './runs.mjs';
import { describe, installCommands, missingSkills, skillRows, SKILLS } from './skills.mjs';
import { syncRuns } from './work.mjs';
import { rulesetFor } from './workflows.mjs';

const USAGE = `Kullanım:
  aw init                        sistemin eksik dosyalarını bu projeye ekler, var olana dokunmaz
  aw doctor                      kurulumu, GitHub ayarlarını ve modelleri denetler
  aw ruleset                     varsayılan dalı koruyan kural dosyasını yazar; GitHub'da kullanıcı içe aktarır
  aw agents                      rolleri, modellerini ve eforlarını gösterir
  aw skills [ad]                 becerileri gösterir: açık mı, kim ne zaman kullanır, kurulu mu
  aw config                      geçerli ayarı gösterir
  aw config set <yol> <değer>    ayarı bu oturum için değiştirir, örneğin agents.coder.effort max
                                 (birbirine bağlı ayarlar için birden çok yol ve değer yazılabilir)
  aw config publish              oturumun ayarını kalıcı yapan PR'ı açar
  aw run <rol>                   Codex rolünü çalıştırır; görevi standart girdiden okur
  aw runs                        rollerin son çalışmalarını gösterir
  aw runs end <kimlik>           yarıda kalmış bir çalışmanın kaydını kapatır

İşler:
${items.USAGE}

Portföy ve refactor:
${extras.USAGE}`;

const listed = (settings) => values(settings).map(([path, value]) => `${path} = ${JSON.stringify(value)}`);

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

  changeSession(project, session, { overrides });
  // The files belong where the session looks for them. This command may run in another worktree.
  const { errors } = writeRoles(next, known.root);
  say(...remarks({ ...next, errors: [...next.errors, ...errors] }), 'Kullanıcının bir sonraki mesajından itibaren geçerli, bu oturumla birlikte biter. Kalıcı yapmak için: aw config publish');
  const paths = args.filter((_, i) => i % 2 === 0);
  const shared = paths.filter(isCommon);
  if (shared.length) say(`GitHub'daki kapı ve denetimler oturumun ayarını bilmez. ${shared.join(', ')} orada ancak bu PR birleşince değişir.`);
  if (paths.some((path) => path.startsWith('skills.'))) say('Açılan becerinin kurulu olup olmadığını aw skills gösterir.');
  const { model, effort } = next.config.agents.orchestrator;
  if (changed.includes('orchestrator')) say(`Ana oturumun modelini kullanıcı değiştirir: /model ${model} ve /effort ${effort}`);
}

async function runRole(role) {
  const project = current();
  const { config, errors, folder, root } = project;
  if (role !== 'orchestrator' && config.agents[role]?.provider === 'anthropic') refuse(`${role} rolü Claude ile çalışır; onu Agent aracı başlatır.`);
  // Whether the user wants a role that only runs on request was asked by the hook.
  const refused = checkStart(await readStart(project, session, project, role));
  if (refused?.decision === 'deny') refuse(refused.reason);
  const task = await input() || refuse('Görev boş. Onu standart girdiden ver.');

  const settings = config.agents[role];
  const { model, effort } = settings;
  const on = focusOf(project, session);
  const { work, portfolio } = on;
  let run = { ...begin({ id: `codex-${randomUUID().slice(0, 8)}`, role, session: session ?? 'terminal', root, ...on, config }), model, effort };
  const done = unlessDone(() => saveRun(folder, { ...run, endedAt: Date.now(), problem: 'Bitmeden durduruldu.' }));
  run = await claim(folder, run);
  /** Shows the run in the work item as well. When GitHub is away, the next command that reads the item catches up. */
  const record = async (now) => {
    saveRun(folder, now);
    if (work) await syncRuns(project, work).catch((error) => console.error(error.message));
  };
  await record(run);
  const late = checkRun({ config, errors, run, runs: readRuns(folder), model, effort, now: Date.now() });
  const answer = late ? { problem: late } : await runCodex({ prompt: `${instructions(role, config)}\n## Your task\n\n${task}`, model, effort, writes: settings.write.length > 0, cwd: portfolio ?? root, deadline: run.startedAt + settings.timeoutMinutes * 60_000 });
  let problem = [answer.problem, inspect(project, run).problem].filter(Boolean).join('\n') || null;
  /** Its sandbox keeps the role from committing. Pages that are not in order would only come back from the review. */
  const commit = async () => {
    if (role === 'documentation') return work ? commitDocs(project, work) : { files: [], problems: [] };
    const files = writtenBy(project, run, openChanges(root));
    const branch = currentBranch(locate(root));
    if (files.length === 0) return { files, problems: [] };
    if (!branch || ['master', 'main', project.defaultBranch].includes(branch)) return { files: [], problems: [`Bu kopyada bir iş dalı açık değil (${branch ?? 'hiçbir dal'}). Dosyalar yerinde duruyor: ${files.join(', ')}`] };
    await commitFiles(root, files, commitMessage(answer.text) ?? `chore: ${role}${work ? ` for #${work}` : ''}`);
    return { files, problems: [] };
  };
  const { files, problems } = problem || portfolio || settings.write.length === 0 ? { files: [], problems: [] } : await commit().catch((error) => ({ files: [], problems: [error.message] }));
  if (problems.length) problem = `Hiçbir ${role === 'documentation' ? 'doküman' : 'dosya'} commit edilmedi, önce bunlar düzelmeli:\n${bullets(problems)}`;
  done();
  const endedAt = Date.now();
  const { tokens = null } = answer;
  await record({ ...run, endedAt, problem, tokens, told: true });
  if (problem) refuse(`${role} rolünün sonucu kullanılamaz: ${problem}`);
  say(answer.text, '', '---', ...(files.length ? [`${role === 'documentation' ? 'Denetimden geçti ve commit' : 'Commit'} edildi: ${files.join(', ')}`] : []), `${role}: ${model}, ${effort}, ${minutes(run, endedAt)}, ${tokens ? `girdi ${tokens.in}, önbellekten ${tokens.cached}, çıktı ${tokens.out} token` : 'token sayısı bilinmiyor'}`);
}

const minutes = (run, end = run.endedAt ?? Date.now()) => `${Math.max(1, Math.round((end - run.startedAt) / 60_000))} dakika`;

const commands = {
  init() {
    const { root } = locate(process.cwd()) ?? refuse('Bu klasör bir Git deposu değil.');
    const { done, left } = init(root);
    say(done, ...(left.length ? ['', `Tamamlanması gereken:\n${bullets(left)}`, `İşlerin örnekleri: ${fileURLToPath(new URL('../templates', import.meta.url))}`] : []), '', 'Dosyalar varsayılan dala birleşince sistem yeni oturumlarda açılır. GitHub tarafında eksik kalanı aw doctor gösterir.');
  },

  ruleset() {
    const { rules, errors } = current();
    if (errors.length) refuse(`Ayar geçersiz:\n${bullets(errors)}`);
    say(JSON.stringify(rulesetFor(rules.checks), null, 2));
  },

  async doctor() {
    const found = readProject({ dir: process.cwd(), session, online: true });
    const results = await examine({ root: locate(process.cwd())?.root, found });
    for (const { name, problems, note } of results) say(problems.length ? `✗ ${name}\n${bullets(problems).replace(/^/gm, '  ')}` : note ? `– ${name}: ${note}` : `✓ ${name}`);
    if (results.some(({ problems }) => problems.length)) process.exitCode = 1;
  },

  agents() {
    const project = current();
    say(...remarks(project), overview(project.config));
  },

  async skills([name]) {
    const { config } = current();
    if (name && !Object.hasOwn(SKILLS, name)) refuse(`${name} kayıtta yok. Kayıttaki beceriler: ${Object.keys(SKILLS).join(', ')}`);
    const plugins = await installedPlugins();
    if (name) return say(describe(name, config, plugins));
    const missing = missingSkills(config, plugins);
    return say(table(['Beceri', 'Durum', 'Roller', 'İnceleme', 'Kurulum'], skillRows(config, plugins)), '', ...(missing.length ? [
      'Açık olup kurulu olmayanları kullanıcı kurar. Bilgisayarda:', '', ...installCommands(missing, plugins), '',
      'Bulut oturumları hesaba eklenen eklentileri kullanır: claude.ai/customize/plugins altında ErgunKargun/agent-workflow marketplace\'i eklenir. Oradan eklenen eklenti bilgisayarda da görünür.', '',
    ] : []), 'Bir becerinin ayrıntısı: aw skills <ad>');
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
    return say(last.length ? table(['Rol', 'Kimlik', 'Model', 'Efor', 'Süre', 'Durum'], last.map((run) => [run.role, run.id, run.model ?? '?', run.effort ?? '?', minutes(run), state(run)])) : 'Henüz hiçbir rol çalışmadı.');
  },
};

Object.assign(commands, items.commands, extras.commands);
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
