/** The decisions behind the hooks. Everything here is pure: it gets what was read and returns what may happen. */
import { ROLES, sameModel } from './config.mjs';
import { allowed } from './globs.mjs';
import { commands } from './shell.mjs';

const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

/** Agents of Claude Code that only read. They support the main session and never stand in for a role. */
const HELPERS = new Set(['Explore', 'Plan', 'web-fetch', 'claude-code-guide']);
const APPROVAL = { requirements: 'gereksinim', design: 'tasarım' };
const MINUTE = 60_000;

const writes = (config, role) => role !== 'orchestrator' && config.agents?.[role]?.write?.length > 0;

/**
 * Whether the main session may start this agent.
 * @param approvals which documents have a valid approval, or null when that cannot be read
 * @param runs roles that were started, with id, role, root, startedAt and endedAt
 */
export function checkSpawn({ config, errors, call, caller, runs, root, now, approvals }) {
  const role = call.subagent_type;
  if (caller.agent) return deny('Roller başka ajan başlatamaz. Neye ihtiyacın olduğunu raporunda yaz.');
  if (HELPERS.has(role)) return null;
  if (errors.length) return deny(`Ayar geçersiz, bu yüzden hiçbir rol başlamaz:\n- ${errors.join('\n- ')}`);
  if (role === 'orchestrator') return deny('orchestrator ana oturumdur, alt ajan olarak başlatılamaz.');
  if (!ROLES.includes(role)) return deny(`"${role ?? 'belirtilmemiş'}" kayıtlı bir rol değil. Kayıtlı roller: ${ROLES.slice(1).join(', ')}.`);
  const settings = config.agents[role];
  if (!settings.enabled) return deny(`${role} rolü kapalı. Kullanıcı isterse açılır: aw config set agents.${role}.enabled true`);
  if (settings.provider !== 'anthropic') return deny(`${role} rolü Codex ile çalışır. Şu komutla başlat: aw run ${role}`);
  const extra = ['model', 'effort', 'isolation'].find((key) => call[key] !== undefined);
  if (extra) return deny(`Çağrıdaki "${extra}" rolün ayarını ezer. Onu çıkarıp yeniden dene; model ve efor yalnızca ayardan gelir.`);
  const main = config.agents.orchestrator;
  if (caller.model === undefined) return deny('Ana oturumun modeli okunamıyor. Claude Code en az 2.1.345 olmalı.');
  if (!sameModel(caller.model, main.model)) return deny(`Ana oturum ${caller.model} ile çalışıyor, ayarda ${main.model} yazıyor. Kullanıcıdan şunu yazmasını iste: /model ${main.model}`);
  if (caller.effort !== main.effort) return deny(`Ana oturumun eforu ${caller.effort ?? 'okunamıyor'}, ayarda ${main.effort} yazıyor. Kullanıcıdan şunu yazmasını iste: /effort ${main.effort}`);
  if (settings.approval.length && !approvals) return deny(`Onay kaydı okunamıyor. ${role} rolü onay olmadan başlamaz.`);
  const missing = settings.approval.filter((name) => !approvals[name]).map((name) => APPROVAL[name]);
  if (missing.length) return deny(`${role} rolü için geçerli ${missing.join(' ve ')} onayı yok.`);
  if (writes(config, role)) {
    const active = runs.find((run) => run.root === root && !run.endedAt && writes(config, run.role) && now - run.startedAt <= config.agents[run.role].timeoutMinutes * MINUTE);
    if (active) return deny(`${active.role} hâlâ çalışıyor görünüyor (${active.id}). Aynı kopyada tek rol yazabilir; bitmesini bekle. Gerçekten durduysa kaydını kapat: aw runs end ${active.id}`);
  }
  return settings.mode === 'manual' ? ask(`${role} yalnızca sen isteyince çalışan bir rol. Başlatılsın mı?`) : null;
}

/** Why a running role must stop, or null. The model and the effort are the ones Claude Code really used. */
export function checkRun({ config, errors, role, model, effort, startedAt, now }) {
  if (errors.length) return `Ayar geçersiz: ${errors[0]}`;
  const settings = config.agents[role];
  if (!settings.enabled) return `${role} rolü kapatıldı.`;
  if (!sameModel(model, settings.model)) return `${role} rolü ${settings.model} ile çalışmalıydı, çalışan model: ${model ?? 'okunamadı'}. Sonucu geçersiz; başka bir model seçme, kullanıcıya sor.`;
  if (effort !== settings.effort) return `${role} rolü ${settings.effort} eforuyla çalışmalıydı, çalışan efor: ${effort ?? 'okunamadı'}. Sonucu geçersiz; kullanıcıya sor.`;
  if (now - startedAt > settings.timeoutMinutes * MINUTE) return `${role} rolünün süresi doldu (${settings.timeoutMinutes} dakika).`;
  return null;
}

/** Why a role may not write this file, or null. The path is given from the root of the working copy with "/". */
export function checkWrite({ config, role, path }) {
  if (/^\.git(\/|$)/i.test(path)) return 'Git\'in kendi klasörüne yazılamaz.';
  if (/^\.agentic\/config\.json$/i.test(path)) return 'Ayar dosyası elle değişmez. Kullanıcı isterse: aw config set, sonra aw config publish.';
  const rules = config.agents?.[role]?.write ?? [];
  return allowed(rules, path) ? null : `${role} rolü ${path} dosyasını değiştiremez. Yazabildiği yerler: ${rules.join(', ') || 'yok'}.`;
}

/** Splits arguments into flags with their values and the rest. */
function split(args, valued) {
  const flags = [];
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('-') || arg === '-') rest.push(arg);
    else if (/^--[^=]+=/.test(arg)) flags.push([arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]);
    else if (valued.includes(arg)) flags.push([arg, args[++i] ?? '']);
    else if (!arg.startsWith('--') && valued.includes(arg.slice(0, 2))) flags.push([arg.slice(0, 2), arg.slice(2).replace(/^=/, '')]);
    else flags.push([arg, '']);
  }
  return { flags, rest, has: (...names) => flags.some(([name]) => names.includes(name)), values: (...names) => flags.filter(([name]) => names.includes(name)).map(([, value]) => value) };
}

function gitProblem(args, { role, config, branch, defaultBranch }) {
  let i = 0;
  while (args[i]?.startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(args[i]) ? 2 : 1;
  const [verb, ...rest] = args.slice(i);
  if (['commit', 'push'].includes(verb) && !writes(config, role)) return role === 'orchestrator' ? 'Orchestrator commit ve push yapmaz; bu işi bir rol yapar.' : `${role} rolü yalnızca okur, commit ve push yapamaz.`;
  if (verb !== 'push') return null;
  const { flags, rest: [, ...refs] } = split(rest, ['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
  if (flags.some(([name]) => /^--(force|mirror|all|branches|delete|prune)/.test(name) || /^-[a-zA-Z]*[fd]/.test(name))) return 'Zorlayarak, silerek veya toplu push yapılamaz.';
  if (flags.some(([name]) => /^--(tags|follow-tags)$/.test(name))) return 'Etiketi yalnızca yayın iş akışı oluşturur.';
  for (const ref of refs.length ? refs : ['HEAD']) {
    if (ref.startsWith('+') || ref.startsWith(':')) return 'Zorlayarak veya silerek push yapılamaz.';
    const name = ref.split(':').at(-1).replace(/^refs\/heads\//, '');
    if (/^refs\/tags\/|^v?\d+(\.\d+)+/.test(name)) return 'Etiketi yalnızca yayın iş akışı oluşturur.';
    const target = name === 'HEAD' ? branch : name;
    if (!target || target.includes('$')) return 'Hangi dala push yapıldığı anlaşılmıyor. Dal adını açık yaz: git push -u origin <dal>';
    if (target === defaultBranch) return `${defaultBranch} dalına doğrudan push yapılamaz; değişiklik PR ile gelir.`;
  }
  return null;
}

/** Writes to GitHub that the workflow needs. Every other write through `gh api` is refused. */
const API_WRITES = [
  /^POST repos\/[^/]+\/[^/]+\/issues$/, /^POST repos\/[^/]+\/[^/]+\/issues\/\d+\/(comments|labels)$/, /^PATCH repos\/[^/]+\/[^/]+\/issues\/comments\/\d+$/,
  /^POST repos\/[^/]+\/[^/]+\/pulls$/, /^PATCH repos\/[^/]+\/[^/]+\/pulls\/\d+$/, /^POST repos\/[^/]+\/[^/]+\/pulls\/\d+\/comments(\/\d+\/replies)?$/,
  /^POST repos\/[^/]+\/[^/]+\/pulls\/\d+\/ccr\/(ready_for_review|convert_to_draft|comments\/\d+\/(un)?resolve)$/,
  /^POST repos\/[^/]+\/[^/]+\/actions\/(runs\/\d+\/rerun(-failed-jobs)?|jobs\/\d+\/rerun)$/,
];
const MUTATIONS = new Set(['resolveReviewThread', 'unresolveReviewThread', 'addPullRequestReviewThreadReply', 'addComment', 'markPullRequestReadyForReview', 'convertPullRequestToDraft']);

function ghApiProblem(args) {
  const { rest, has, values } = split(args, ['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--cache', '--hostname', '-p', '--preview', '-R', '--repo']);
  const body = ['-f', '--raw-field', '-F', '--field', '--input'];
  const path = (rest[1] ?? '').replace(/^\//, '').replace(/\?.*$/, '');
  if (path === 'graphql') {
    const query = values('-f', '--raw-field', '-F', '--field').find((v) => v.startsWith('query='))?.slice(6);
    if (query === undefined || query.startsWith('@') || query.includes('$()') || has('--input')) return 'GraphQL sorgusu komutta açık yazılmalı.';
    const called = [...query.matchAll(/([a-zA-Z]\w*)\s*\(\s*input\s*:/g)].map((m) => m[1]);
    return /\bmutation\b/.test(query) && (called.length === 0 || called.some((name) => !MUTATIONS.has(name))) ? 'Bu GitHub değişikliği izinli değil.' : null;
  }
  const method = (values('-X', '--method').at(-1) ?? (has(...body) ? 'POST' : 'GET')).toUpperCase();
  return ['GET', 'HEAD'].includes(method) || API_WRITES.some((rule) => rule.test(`${method} ${path}`)) ? null : `Bu GitHub değişikliği izinli değil: ${method} ${path || '?'}`;
}

function ghProblem(args) {
  const { rest, has } = split(args, ['-R', '--repo']);
  const [area, verb] = rest;
  if (area === 'api') return ghApiProblem(args);
  if (area === 'pr' && verb === 'merge') return 'PR\'ı birleştirme kapısı veya kullanıcı birleştirir.';
  if (area === 'pr' && verb === 'review' && has('-a', '--approve')) return 'Ajan bir PR\'ı onaylayamaz.';
  if (['pr', 'issue'].includes(area) && has('--remove-label')) return 'Etiketleri yalnızca kullanıcı kaldırır.';
  if (area === 'auth' && (verb !== 'status' || has('-t', '--show-token'))) return 'GitHub girişi ve anahtarı ajanlara kapalıdır.';
  const reads = { release: ['list', 'view', 'download', 'verify', 'verify-asset'], secret: ['list'], variable: ['list', 'get'], workflow: ['list', 'view'], repo: ['view', 'list', 'clone'], alias: ['list'], extension: ['list'], issue: null, pr: null };
  if (Object.hasOwn(reads, area ?? '') && reads[area] && !reads[area].includes(verb)) return `gh ${area} ${verb ?? ''} ajanlara kapalıdır.`;
  return area === 'issue' && ['delete', 'transfer'].includes(verb) ? 'Issue silinemez ve taşınamaz.' : null;
}

/** Arguments of this plugin's own command, or null when another program runs. */
function ownArguments([name, ...args]) {
  if (name === 'aw') return args;
  const script = args.findIndex((a) => !a.startsWith('-'));
  return name === 'node' && /(^|[\\/])scripts[\\/]aw\.mjs$/.test(args[script] ?? '') ? args.slice(script + 1) : null;
}

function problem(argv, context) {
  let [name, ...args] = argv;
  if (['npx', 'bunx', 'pnpx'].includes(name)) {
    args = args.slice(args.findIndex((a) => !a.startsWith('-')));
    name = args.shift()?.split('/').at(-1).replace(/@.*$/, '');
  }
  if (name === 'git') return deny(gitProblem(args, context));
  if (name === 'gh') return deny(ghProblem(args));
  if (['codex', 'claude'].includes(name) && !/^(--version|-v|--help|-h|help|login status|debug models|mcp list|plugin (list|validate))\b/i.test(args.join(' '))) return deny('Ajan programları doğrudan başlatılmaz. Claude rolü için Agent aracını, Codex rolü için aw run komutunu kullan.');
  const own = ownArguments(argv);
  if (!own) return null;
  const [verb, action] = own;
  if (context.role !== 'orchestrator') return ['run', 'init'].includes(verb) || (['config', 'runs'].includes(verb) && action) ? deny('Bu komutu yalnızca orchestrator çalıştırır.') : null;
  return verb === 'config' && action ? ask(`Ayar değişsin mi? ${own.slice(1).join(' ')}`) : null;
}

/**
 * Whether a role may run this shell text. The main session has the role "orchestrator".
 * @param branch the branch that is checked out, or null when unknown
 */
export function checkCommand({ config, role, text, branch, defaultBranch }) {
  const list = commands(text);
  if (!list) return /\b(git\s+push|gh|codex|claude|aw(\.mjs)?)\b/.test(text) ? deny('Komut çözümlenemedi. Tırnakları kontrol et veya komutu daha basit yaz.') : null;
  const found = list.map(({ argv }) => problem(argv, { config, role, branch, defaultBranch })).filter((p) => p?.reason);
  return found.find((p) => p.decision === 'deny') ?? found[0] ?? null;
}

/** Why a tool of a GitHub connector may not be used, or null. */
export function checkTool(name, input) {
  if (!name.startsWith('mcp__')) return null;
  const tool = name.split('__').at(-1);
  if (/merge_pull_request|auto_merge/.test(tool)) return 'PR\'ı birleştirme kapısı veya kullanıcı birleştirir.';
  if (input?.event === 'APPROVE') return 'Ajan bir PR\'ı onaylayamaz.';
  if (/push_files|create_or_update_file|delete_file/.test(tool)) return 'Dosyalar iş dalında commit edilir, GitHub üzerinden doğrudan yazılmaz.';
  if (/(create|update|delete)_release|run_workflow|dispatch/.test(tool) || input?.method === 'run_workflow') return 'Yayın ve iş akışı başlatmak ajanlara kapalıdır.';
  return null;
}
