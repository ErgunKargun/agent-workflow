/** The decisions behind the hooks. Everything here is pure: it gets what was read and returns what may happen. */
import { ROLES, sameModel, withValue } from './config.mjs';
import { ONLY_THIS } from './git.mjs';
import { allowed } from './globs.mjs';
import { commands, leavesRunning, started } from './shell.mjs';
import { BLOCKED } from './skills.mjs';

const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

/** Agents of Claude Code that only read. They support the main session and never stand in for a role. */
const HELPERS = new Set(['Explore', 'Plan', 'web-fetch', 'claude-code-guide']);
const APPROVAL = { requirements: 'gereksinim', design: 'tasarım' };
const MINUTE = 60_000;
/** What only aw and the approval card write into an issue. */
const RECORD = 'agent-workflow:state';

const writes = (config, role) => role !== 'orchestrator' && config.agents?.[role]?.write?.length > 0;

/** How long a command may still run after the time of its role is over. Claude Code ends every command after ten minutes. */
const LAST_COMMAND = 10;

/** What a run may write in the project and until when something of it can still be at work. Its record keeps this, because another session can have other temporary settings. */
export function limitsOf(config, run) {
  const { write, timeoutMinutes } = settingsFor(config, run).agents?.[run.role] ?? {};
  return { write, until: run.startedAt + (timeoutMinutes + LAST_COMMAND) * MINUTE };
}

/** Files that Git usually leaves out although they hold secrets of the user or steer an agent. */
const LOCAL = ['.env*', 'CLAUDE.local.md', '.mcp.json'];

/**
 * Rules for the ignored files whose changes count: these, and every place that a role is kept out of by "!".
 * The role files are left out, because the plugin writes them itself and compares them before each start.
 */
export function guardsOf(config) {
  const closed = Object.values(config.agents ?? {}).flatMap(({ write }) => write ?? []).filter((rule) => rule.startsWith('!')).map((rule) => rule.slice(1));
  return [...new Set([...LOCAL, ...closed]), ...ROLES.map((role) => `!.claude/agents/${role}.md`)];
}

/** The roles that work in a working copy, in the order they started. A run whose session died stops counting when its time is over. One whose record lacks its limits counts. */
export const workingIn = (runs, root, now) => runs
  .filter((run) => run.root === root && !run.endedAt && !(run.until && now > run.until))
  .sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1));
/** The one that writes there. A role that writes into the copy of the portfolio counts too, because there is only one of that. */
const writerIn = (runs, root, now) => workingIn(runs, root, now).find((run) => run.portfolio || run.write?.length !== 0);

/** Why a role that keeps failing waits for the user, or null. */
const exhausted = (role, retries, { number, failures }) => (failures[role] > retries ? `${role} bu işte üst üste ${failures[role]} kez başarısız oldu ve deneme sınırı doldu. Kanıtı kullanıcıya göster; devam etmek isterse: aw retry ${number ? `${number} ` : ''}${role}` : null);

/** Why what a session works on does not let a role start, or null. `work` comes from readStart in approval.mjs. */
function workProblem({ approval, retries, write }, role, work) {
  // Nobody has approved a refactoring, so it stays on a branch of its own and never gets into the work of an item.
  if (role === 'refactor') {
    if (!work?.refactor) return 'refactor yalnızca kendi dalında çalışır. Önce: aw refactor start';
    return work.current === work.refactor ? exhausted(role, retries, work) : `Refactor dalı ${work.refactor}, bu kopyada ${work.current ?? 'hiçbir dal'} açık: aw refactor start ${work.refactor}`;
  }
  // The analyst writes the text that gets approved, so it needs an open item but no approval.
  if (approval.length === 0 && role !== 'analyst') return null;
  if (!work) return `${role} bir iş kaydı olmadan başlamaz ve bu oturumda seçili iş yok. Yeni iş: aw new <başlık>. Var olan iş: aw resume <no>`;
  if (work.problem) return `İş kaydı okunamıyor, bu yüzden ${role} başlamaz: ${work.problem}`;
  if (work.refactor) return 'Bu oturum refactor çalışmasında, orada yalnızca refactor rolü çalışır. Bir işe dönmek için: aw resume <no>';
  if (work.portfolio && role !== 'coder') return 'Bu oturum portföyü güncelliyor, orada yalnızca coder çalışır. Bir işe dönmek için: aw resume <no>';
  // What it writes there is about a release whose documents were approved, and the user merges it.
  if (work.portfolio && work.sending) return 'Portföyün kopyası şu anda gönderiliyor, orada kimse çalışamaz. Gönderimin bitmesini bekle.';
  if (work.portfolio) return work.gone ? 'Portföyün kopyası artık yok. Yeniden hazırla: aw portfolio' : exhausted(role, retries, work);
  const { number, open, blocked, approvals, differs, branch, current, merged, shown } = work;
  if (!open) return `#${number} kapalı. Yeni iş için: aw new <başlık>`;
  if (blocked) return `#${number} durduruldu: ${blocked} Kullanıcı devam etmek isterse: aw block ${number}`;
  const missing = approval.filter((name) => !approvals[name]);
  if (missing.length) return `${role} rolü için geçerli ${missing.map((name) => APPROVAL[name]).join(' ve ')} onayı yok. Karttan alınır: aw card ${number} ${missing[0]}`;
  const other = approval.filter((name) => differs.includes(name));
  if (other.length) return `Bu kopyadaki ${other.map((name) => `${name}.md`).join(' ve ')} onaylanan metin değil. Onaylananı almak için: aw resume ${number}. Değişikliği onaylatmak için: aw card ${number} ${other[0]}`;
  if (approval.includes('design') && !branch) return `#${number} için dal açılmadı: aw start ${number}`;
  // The approvals were for what is merged now. That can still be looked at, but nobody writes for the item any more, not even its documents.
  if (merged && write.length) return `#${number} birleşti, onayı yeni bir değişikliği kapsamaz. Birleşen işteki hata veya eksik doküman için: aw fix ${number} <kayıt>. Yeni istek için: aw new <başlık>`;
  if (approval.includes('design') && current !== branch && !shown) return `#${number} işi ${branch} dalında, bu kopyada ${current ?? 'hiçbir dal'} açık: aw resume ${number}`;
  return exhausted(role, retries, work);
}

/**
 * Whether a role may start, whichever program runs it.
 * @param work what the session works on
 * @param runs roles that were started, with id, role, root, startedAt, endedAt and their limits
 */
export function checkStart({ config, errors, role, runs, root, now, work }) {
  if (errors.length) return deny(`Ayar geçersiz, bu yüzden hiçbir rol başlamaz:\n- ${errors.join('\n- ')}`);
  if (role === 'orchestrator') return deny('orchestrator ana oturumdur, ayrıca başlatılamaz.');
  if (!ROLES.includes(role)) return deny(`"${role ?? 'belirtilmemiş'}" kayıtlı bir rol değil. Kayıtlı roller: ${ROLES.slice(1).join(', ')}.`);
  const settings = config.agents[role];
  if (!settings.enabled) return deny(`${role} rolü kapalı. Kullanıcı isterse açılır: aw config set agents.${role}.enabled true`);
  const problem = workProblem(settings, role, work);
  if (problem) return deny(problem);
  const writer = writes(config, role) && writerIn(runs, root, now);
  if (writer) return deny(`${writer.role} hâlâ çalışıyor görünüyor (${writer.id}). Aynı kopyada tek rol yazabilir; bitmesini bekle. Gerçekten durduysa kaydını kapat: aw runs end ${writer.id}`);
  return settings.mode === 'manual' ? ask(`${role} yalnızca sen isteyince çalışan bir rol. Başlatılsın mı?`) : null;
}

/** Whether the main session may start this agent. The other parameters are those of checkStart. */
export function checkSpawn({ call, caller, ...start }) {
  const { config, errors } = start;
  const role = call.subagent_type;
  if (caller.agent) return deny('Roller başka ajan başlatamaz. Neye ihtiyacın olduğunu raporunda yaz.');
  if (HELPERS.has(role)) return null;
  const settings = errors.length === 0 && role !== 'orchestrator' && ROLES.includes(role) ? config.agents[role] : null;
  if (!settings?.enabled) return checkStart({ ...start, role });
  if (settings.provider !== 'anthropic') return deny(`${role} rolü Codex ile çalışır. Şu komutla başlat: aw run ${role}`);
  const extra = ['model', 'effort', 'isolation'].find((key) => call[key] !== undefined);
  if (extra) return deny(`Çağrıdaki "${extra}" rolün ayarını ezer. Onu çıkarıp yeniden dene; model ve efor yalnızca ayardan gelir.`);
  const main = config.agents.orchestrator;
  if (caller.model === undefined) return deny('Ana oturumun modeli okunamıyor. Claude Code en az 2.1.345 olmalı.');
  if (!sameModel(caller.model, main.model)) return deny(`Ana oturum ${caller.model} ile çalışıyor, ayarda ${main.model} yazıyor. Kullanıcıdan şunu yazmasını iste: /model ${main.model}`);
  if (caller.effort !== main.effort) return deny(`Ana oturumun eforu ${caller.effort ?? 'okunamıyor'}, ayarda ${main.effort} yazıyor. Kullanıcıdan şunu yazmasını iste: /effort ${main.effort}`);
  return checkStart({ ...start, role });
}

/** Why the work of a role cannot be used, or null. The model and the effort are the ones that really ran. */
export function checkModel({ config, role, model, effort }) {
  const settings = config.agents[role];
  if (!sameModel(model, settings.model)) return `${role} rolü ${settings.model} ile çalışmalıydı, çalışan model: ${model ?? 'okunamadı'}. Başka bir model seçme, kullanıcıya sor.`;
  if (effort !== settings.effort) return `${role} rolü ${settings.effort} eforuyla çalışmalıydı, çalışan efor: ${effort ?? 'okunamadı'}. Kullanıcıya sor.`;
  return null;
}

/** Why a role must not go on, or null. */
export function checkRun({ config, errors, run, runs, model, effort, now }) {
  if (errors.length) return `Ayar geçersiz: ${errors[0]}`;
  const settings = config.agents[run.role];
  if (!settings.enabled) return `${run.role} rolü kapatıldı.`;
  const wrong = checkModel({ config, role: run.role, model, effort });
  if (wrong) return wrong;
  if (now - run.startedAt > settings.timeoutMinutes * MINUTE) return `${run.role} rolünün süresi doldu (${settings.timeoutMinutes} dakika).`;
  // Two roles that were started in one breath both passed the check at their start; the first one goes on.
  const writer = writes(config, run.role) && writerIn(runs, run.root, now);
  return writer && writer.id !== run.id ? `${writer.role} bu kopyada daha önce yazmaya başladı (${writer.id}). ${run.role}, o bitince yeniden başlatılmalı.` : null;
}

/** The settings that count for a run in the project. In a small job no tester works, so the coder writes the acceptance tests too. For the portfolio it writes nothing here. */
export function settingsFor(config, { role, small, portfolio }) {
  if (role !== 'coder' || !(small || portfolio)) return config;
  return withValue(config, 'agents.coder.write', portfolio ? [] : config.agents.coder.write.filter((rule) => rule !== '!**/acceptance/**'));
}

/** Why nobody writes this file, or null. */
function closed(path) {
  if (/^\.git(\/|$)/i.test(path)) return 'Git\'in kendi klasörüne yazılamaz.';
  return /^\.agentic\/config\.json$/i.test(path) ? 'Ayar dosyası elle değişmez. Kullanıcı isterse: aw config set, sonra aw config publish.' : null;
}

/** Why a role may not write this file, or null. The path is given from the root of the working copy with "/". */
export function checkWrite({ config, role, path }) {
  const reason = closed(path);
  if (reason) return reason;
  const rules = config.agents?.[role]?.write ?? [];
  return allowed(rules, path) ? null : `${role} rolü ${path} dosyasını değiştiremez. Yazabildiği yerler: ${rules.join(', ') || 'yok'}.`;
}

/**
 * Files that changed during a run although neither its role, nor a role that worked at the same time, nor the orchestrator may change them.
 * @param paths every file that changed, given from the root of the working copy
 */
export function checkChanges({ config, run, runs, paths }) {
  const others = runs.filter((other) => other.id !== run.id && other.root === run.root && (other.endedAt ?? Infinity) >= run.startedAt);
  const rules = [config.agents.orchestrator, run, ...others].map(({ write }) => write ?? []);
  return paths.filter((path) => closed(path) || !rules.some((list) => allowed(list, path)));
}

/** Splits arguments into flags with their values and the rest. Short flags can be written together, as in `-iXPUT`; the first one that takes a value owns what follows. */
function split(args, valued) {
  const flags = [];
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      rest.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') rest.push(arg);
    else if (/^--[^=]+=/.test(arg)) flags.push([arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]);
    else if (arg.startsWith('--')) flags.push([arg, valued.includes(arg) ? args[++i] ?? '' : '']);
    else {
      for (let at = 1; at < arg.length; at++) {
        const name = `-${arg[at]}`;
        const owns = valued.includes(name);
        flags.push([name, owns ? arg.slice(at + 1).replace(/^=/, '') || (args[++i] ?? '') : '']);
        if (owns) break;
      }
    }
  }
  return { flags, rest, has: (...names) => flags.some(([name]) => names.includes(name)), values: (...names) => flags.filter(([name]) => names.includes(name)).map(([, value]) => value) };
}

const WRITE_OUT = `Hedefi açık yaz: git push ${ONLY_THIS.join(' ')} -u origin HEAD:refs/heads/<dal>`;
/** Short names behind which nobody sees what Git does. */
const HIDING = /^!|\b(push|send-pack|http-push|subtree|commit|checkout|switch|branch|symbolic-ref|config|remote)\b/;

/** Flags that leave a push as it is. Git also takes any other flag by its first letters, as in `--mirr`. */
const PUSH_FLAGS = new Set([
  '-u', '--set-upstream', '-n', '--dry-run', '-q', '--quiet', '-v', '--verbose', '--progress', '--no-progress', '--porcelain', '-4', '--ipv4', '-6', '--ipv6', '--atomic', '--no-atomic', '--thin', '--no-thin',
  '--signed', '--no-signed', '--verify', '--no-verify', '--no-force', '--no-force-with-lease', '--no-tags', '-o', '--push-option', '--recurse-submodules', ...ONLY_THIS,
]);

function gitProblem(args, { role, config, branch, plain, short, defaultBranch, portfolio }) {
  let i = 0;
  while (args[i]?.startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source'].includes(args[i]) ? 2 : 1;
  const elsewhere = args.slice(0, i).some((arg) => /^(-C|-c|--(git-dir|work-tree|namespace|config-env))/.test(arg));
  const [verb, ...rest] = args.slice(i);
  if ([...args.slice(0, i), ...(verb === 'config' ? rest : [])].some((arg) => /^(--config-env=)?alias\./i.test(arg))) return 'Git için kısaltma tanımlama; komutun kendisini yaz.';
  if (/[$`]/.test(verb ?? '')) return 'Hangi Git komutunun çalışacağı kesin değil. Adını açık yaz.';
  if (Object.hasOwn(short, verb ?? '') && HIDING.test(short[verb])) return `"git ${verb}" bir kısaltma. Komutun kendisini yaz: ${short[verb].startsWith('!') ? '' : 'git '}${short[verb]}`;
  if (['send-pack', 'http-push'].includes(verb) || (verb === 'subtree' && rest.includes('push'))) return 'Dal yalnızca git push ile gönderilir.';
  if (['commit', 'push'].includes(verb) && !writes(config, role)) return role === 'orchestrator' ? 'Orchestrator commit ve push yapmaz; bu işi bir rol yapar.' : `${role} rolü yalnızca okur, commit ve push yapamaz.`;
  if (['commit', 'push'].includes(verb) && (role === 'documentation' || portfolio)) return `${portfolio ? 'Kopyayı' : 'Sayfaları'} iş akışı denetler ve commit eder. Dosyaları bırak ve raporunu yaz.`;
  if (verb === 'push' && role === 'refactor') return 'Dalı iş akışı gönderir. Commit et ve raporunu yaz.';
  if (verb !== 'push') return null;
  const { flags, has, values, rest: [, ...refs] } = split(rest, ['-o', '--push-option', '--recurse-submodules', '--repo', '--receive-pack', '--exec']);
  if (flags.some(([name]) => /^(--(force|mirror|all|branches|delete|prune)|-[fd]$)/.test(name))) return 'Zorlayarak, silerek veya toplu push yapılamaz.';
  if (flags.some(([name]) => /^--(tags|follow-tags)$/.test(name))) return 'Etiketi yalnızca yayın iş akışı oluşturur.';
  const other = flags.find(([name]) => !PUSH_FLAGS.has(name));
  if (other) return `git push ${other[0]} kullanılamaz. ${WRITE_OUT}`;
  if (values('--recurse-submodules').some((value) => !['no', 'check'].includes(value))) return 'İçerideki depolar bu push ile gönderilemez.';
  // Git's settings can lead even `git push origin feature` to the default branch and send tags or other repositories along with any push.
  const exact = ONLY_THIS.every((flag) => has(flag)) && refs.length > 0 && refs.every((ref) => ref.includes(':'));
  if (!exact && (!plain || elsewhere)) return `Git ayarları bu push'u başka bir dala götürebilir veya yanında etiket ya da başka bir depo gönderebilir. ${WRITE_OUT}`;
  for (const ref of refs.length ? refs : ['HEAD']) {
    if (ref.startsWith('+') || ref.startsWith(':')) return 'Zorlayarak veya silerek push yapılamaz.';
    const name = ref.split(':').at(-1).replace(/^(refs\/)?heads\//, '');
    if (ref === 'tag' || /^(refs\/)?tags\/|^v?\d+(\.\d+)+|^v\d+$/.test(name)) return 'Etiketi yalnızca yayın iş akışı oluşturur.';
    const target = name !== 'HEAD' && name !== '@' ? name : branch;
    if (!target || /[$*{}]/.test(target)) return `Hangi dala push yapıldığı kesin değil. ${WRITE_OUT}`;
    if (['master', 'main', defaultBranch].includes(target)) return `${target} dalına doğrudan push yapılamaz; değişiklik PR ile gelir.`;
  }
  return null;
}

/** Writes to GitHub that the workflow needs. Every other write through `gh api` is refused. */
const API_WRITES = [
  /^POST repos\/[^/]+\/[^/]+\/issues$/, /^POST repos\/[^/]+\/[^/]+\/issues\/\d+\/(comments|labels)$/, /^PATCH repos\/[^/]+\/[^/]+\/issues\/comments\/\d+$/,
  /^POST repos\/[^/]+\/[^/]+\/pulls$/, /^PATCH repos\/[^/]+\/[^/]+\/pulls\/\d+$/, /^POST repos\/[^/]+\/[^/]+\/pulls\/\d+\/comments(\/\d+\/replies)?$/,
  /^POST repos\/[^/]+\/[^/]+\/pulls\/\d+\/ccr\/(ready_for_review|convert_to_draft|comments\/\d+\/(un)?resolve)$/,
  // An advisory is a draft that only the maintainers see.
  /^POST repos\/[^/]+\/[^/]+\/security-advisories$/,
  /^POST repos\/[^/]+\/[^/]+\/actions\/(runs\/\d+\/rerun(-failed-jobs)?|jobs\/\d+\/rerun)$/,
  // The user is asked about it, see newRepository.
  /^POST (user|orgs\/[^/]+)\/repos$/,
];
/** The flags of `gh api` that have a value. */
const API_FLAGS = ['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--cache', '--hostname', '-p', '--preview', '-R', '--repo'];
const MUTATIONS = new Set(['resolveReviewThread', 'unresolveReviewThread', 'addPullRequestReviewThreadReply', 'addComment', 'markPullRequestReadyForReview', 'convertPullRequestToDraft']);

/** Why a question to GraphQL may not be sent, or null. */
function graphqlProblem(queries) {
  const [query = ''] = queries;
  const unclear = 'GraphQL sorgusu komutta açık yazılmalı.';
  if (queries.length !== 1 || query.startsWith('@') || query.includes('$()')) return unclear;
  // Texts and comments can look like anything, and a comma means as little as a space.
  const text = query.replace(/"""(?:\\"""|[^])*?"""|"(?:\\.|[^"\\\n])*"|#[^\r\n]*/g, (part) => (part.startsWith('#') ? ' ' : '""')).replaceAll(',', ' ').trim();
  // Outside of brackets only the shell knows what a "$" stands for.
  if (text.replace(/\([^()]*\)/g, '').includes('$')) return unclear;
  if (!/\bmutation\b/.test(text)) return null;
  const called = [...text.replace(/\bmutation\s+\w+\s*\(/g, '').matchAll(/(\w+)\s*\(/g)].map((m) => m[1]);
  return called.length === 0 || called.some((name) => !MUTATIONS.has(name)) ? 'Bu GitHub değişikliği izinli değil.' : null;
}

/** A work item with its approvals is an issue. So a new one is opened only with a text that can be read from the command. */
const UNSEEN = 'Yeni Issue\'nun başlığı ve metni komutta açık yazılmalı (--title, --body); dosyadan, girdiden veya değişkenden gelemez. Yeni iş için: aw new <başlık>';
/** Options for a new issue, each with a value. Another one could bring a text from somewhere else. */
const NEW_ISSUE = ['-t', '--title', '-b', '--body', '-l', '--label', '-a', '--assignee', '-m', '--milestone', '-p', '--project', '-R', '--repo'];

function newIssueProblem(args) {
  const { rest, flags } = split(args, NEW_ISSUE);
  return rest.length > 2 || flags.some(([name, value]) => !NEW_ISSUE.includes(name) || value.includes('$')) ? UNSEEN : null;
}

/** What a call of `gh api` asks for: its method, its path and its fields. `isShown` says whether nothing else is sent. */
function apiCall(args) {
  const { rest, has, values } = split(args, API_FLAGS);
  const fields = values('-f', '--raw-field', '-F', '--field');
  const method = (values('-X', '--method').at(-1) ?? (fields.length || has('--input') ? 'POST' : 'GET')).toUpperCase();
  const [address = '', ...more] = rest.slice(1);
  // With --input the fields go into the address, and what is sent stands somewhere else.
  const isShown = !has('--input') && more.length === 0 && !/[?#]/.test(address);
  return { method, path: address.replace(/^\//, '').replace(/[?#].*$/, ''), fields, isShown, rest, has, values };
}

function ghApiProblem(args) {
  const { method, path, fields, rest, has, values } = apiCall(args);
  if (path === 'graphql') return graphqlProblem(has('--input') ? [] : fields.flatMap((v) => (v.startsWith('query=') ? [v.slice(6)] : [])));
  if (['GET', 'HEAD'].includes(method)) return null;
  if (!API_WRITES.some((rule) => rule.test(`${method} ${path}`))) return `Bu GitHub değişikliği izinli değil: ${method} ${path || '?'}`;
  // With -F gh reads a value that starts with "@" from a file.
  const hidden = has('--input') || values('-F', '--field').some((field) => /^[^=]*=@/.test(field)) || fields.some((field) => field.includes('$'));
  return path.endsWith('/issues') && (rest.length > 2 || hidden) ? UNSEEN : null;
}

/** What `gh` may do in each of its areas; null leaves it open. An area that is missing here is closed, as are the user's own short names. */
const GH = {
  release: ['list', 'view', 'download', 'verify', 'verify-asset'], secret: ['list'], variable: ['list', 'get'], workflow: ['list', 'view'], repo: ['view', 'list', 'clone', 'create'], alias: ['list'], extension: ['list'],
  auth: ['status'], config: ['get', 'list'], run: ['list', 'view', 'watch', 'download', 'rerun', 'cancel'], ruleset: ['list', 'view', 'check'], cache: ['list'], label: ['list'], pr: null, issue: null, search: null, status: null, browse: null, help: null, version: null,
};

/** The first words of a gh command, as far as nothing but the repository stands in front of them. */
function leadingWords(args) {
  let end = 0;
  while (end < args.length && (!args[end].startsWith('-') || /^(-R|--repo(=|$))/.test(args[end]))) end += ['-R', '--repo'].includes(args[end]) ? 2 : 1;
  return split(args.slice(0, end), ['-R', '--repo']).rest;
}

function ghProblem(args) {
  const { rest, has } = split(args, ['-R', '--repo', '-b', '--body', '-F', '--body-file']);
  const [area, verb] = rest;
  const leading = leadingWords(args);
  // The text of an issue is looked for in every word, because the value of another option can look like an option too.
  if (args.some((arg) => arg.includes(RECORD)) || (area === 'issue' && verb === 'edit' && args.some((arg) => /^(--body|-[bF])/.test(arg)))) return 'İş kaydını yalnızca aw, onayı yalnızca onay kartı yazar.';
  // gh also takes an option in front of the command it belongs to, as in `gh pr --subject x merge`. Then nobody can tell which word is the command.
  if (area !== leading[0] || (!['api', 'browse', 'status'].includes(area) && verb !== leading[1])) return 'Hangi gh komutunun çalışacağı kesin değil. Seçenekleri komutun adından sonra yaz.';
  if (area === 'api') return ghApiProblem(args);
  if ([area, verb].some((word) => /[$`]/.test(word ?? ''))) return 'Hangi gh komutunun çalışacağı kesin değil. Adını açık yaz.';
  if (area === 'issue' && ['create', 'new'].includes(verb)) return newIssueProblem(args);
  if (area === 'pr' && verb === 'merge') return 'PR\'ı birleştirme kapısı veya kullanıcı birleştirir.';
  if (area === 'pr' && verb === 'review' && has('--approve', '-a')) return 'Ajan bir PR\'ı onaylayamaz.';
  if (['pr', 'issue'].includes(area) && has('--remove-label')) return 'Etiketleri yalnızca kullanıcı kaldırır.';
  if (area === 'auth' && (verb !== 'status' || has('--show-token', '-t'))) return 'GitHub girişi ve anahtarı ajanlara kapalıdır.';
  if (area && (!Object.hasOwn(GH, area) || (GH[area] && !GH[area].includes(verb)))) return `gh ${area} ${verb ?? ''} ajanlara kapalıdır.`;
  return area === 'issue' && ['delete', 'transfer'].includes(verb) ? 'Issue silinemez ve taşınamaz.' : null;
}

/**
 * The repository on GitHub that a command makes, or null when it makes none. Without a clear answer nobody would know who can see it: GitHub makes a public one then.
 * @returns {{ name: string, isPublic: boolean } | { unclear: true } | null}
 */
function newRepository(args) {
  let [name, visibility] = [];
  if (args[0] === 'api') {
    const { method, path, fields, isShown } = apiCall(args);
    const [, owner] = method === 'POST' ? /^(?:user|orgs\/([^/]+))\/repos$/.exec(path) ?? [null, null] : [null, null];
    if (owner === null) return null;
    const given = (key) => fields.filter((text) => text.split(/[=[]/)[0] === key);
    const field = (key) => (given(key).length === 1 ? given(key)[0].slice(key.length + 1) : '');
    // For a team this one counts more than "private".
    if (!isShown || given('visibility').length) return { unclear: true };
    name = `${owner ? `${owner}/` : ''}${field('name')}`;
    visibility = { true: 'private', false: 'public' }[field('private')];
  } else {
    const { rest, has } = split(args, ['-d', '--description', '-h', '--homepage', '-g', '--gitignore', '-l', '--license', '-p', '--template', '-r', '--remote', '-s', '--source', '-t', '--team']);
    if (rest[0] !== 'repo' || rest[1] !== 'create') return null;
    // What is in this copy belongs to this project. The new one starts empty.
    if (!has('-s', '--source', '--push')) name = rest[2];
    visibility = ['private', 'public'].filter((word) => has(`--${word}`)).join();
  }
  return /^([\w-]+\/)?[\w.-]+$/.test(name ?? '') && ['private', 'public'].includes(visibility) ? { name, isPublic: visibility === 'public' } : { unclear: true };
}

/** The script of this plugin that a command runs, with its arguments. Behind a "cd" its name stands alone. */
function ownScript([name, ...args]) {
  if (/^aw(\.mjs)?$/.test(name)) return { script: 'aw', own: args };
  const own = (word) => /(?:^|[\\/]scripts[\\/]|^scripts[\\/]|^\.[\\/])(aw|hook)\.mjs$/.exec(word)?.[1];
  const at = ['node', 'bun', 'deno'].includes(name) ? args.findIndex(own) : -1;
  return at < 0 ? {} : { script: own(args[at]), own: args.slice(at + 1) };
}

/** Programs that change files only through a redirect. */
const SHOWS = /^(cd|pushd|popd|set-location|pwd|ls|echo|cat|head|tail|grep|wc)$/;
const isDevice = (file) => /^(\/dev\/|nul$)/i.test(file);

/** Whether a text may change files that nobody can name beforehand. This plugin's own command looks after itself. */
export function mayWrite(text) {
  const list = commands(text);
  return !list || list.some(({ argv, writes: files }) => files.some((file) => !isDevice(file)) || (argv.length > 0 && ownScript(argv).script !== 'aw' && !SHOWS.test(argv[0])));
}

/** Commands that change something. Everybody may look. */
const CHANGES = ['init', 'run', 'new', 'card', 'start', 'pr', 'resume', 'test', 'fix', 'debt', 'defect', 'release', 'portfolio', 'refactor', 'block', 'retry', 'done', 'cancel'];
/** Commands the user decides about, with the question they get. */
const QUESTIONS = {
  cancel: (number) => `#${number} işi iptal edilsin mi? Issue ve açık PR'ı kapanır.`,
  retry: (number, role) => `${role ? `#${number} işinde ${role}` : number} yeniden denensin mi? Deneme sınırı dolmuştu.`,
};

function problem(argv, context) {
  const [name = '', ...args] = argv;
  if (name.startsWith('$') && context.named) return deny('Hangi programın çalışacağı kesin değil. Komutun kendisini yaz, değişkene koyma.');
  if (/^(curl|wget|https?|xh|invoke-(restmethod|webrequest)|irm|iwr)$/.test(name) && args.some((arg) => /\b(api|uploads)\.github\.com\b/i.test(arg))) return deny('GitHub\'a gh api ile ulaş; orada neyin değişebileceği denetlenir.');
  if (BLOCKED.includes(started(argv))) return deny(`${started(argv)} programı incelenemediği için çalıştırılmaz. Beceri, onsuz nasıl devam edileceğini kendisi yazıyor.`);
  if (name === 'git') return deny(gitProblem(args, context));
  if (name === 'gh') {
    const refused = ghProblem(args);
    if (refused !== null) return deny(refused);
    const made = newRepository(args);
    if (made && context.role !== 'orchestrator') return deny('Yeni depoyu yalnızca orchestrator, kullanıcıya sorarak açar.');
    if (made?.unclear) return deny('Yeni deponun adı ve görünürlüğü komutta açık yazılmalı ve depo boş açılmalı: gh repo create <ad> --private --add-readme');
    if (made) return ask(`${made.name} adıyla ${made.isPublic ? 'HERKESE AÇIK' : 'özel'} bir GitHub deposu açılsın mı?`);
    const [area, verb] = leadingWords(args);
    return area === 'issue' && verb === 'close' ? ask(`Issue kapatılsın mı? gh ${args.join(' ')}`) : null;
  }
  if (['codex', 'claude'].includes(name) && !/^(--version|-v|--help|-h|help|login status|debug models|mcp list|plugin (list|validate))\b/i.test(args.join(' '))) return deny('Ajan programları doğrudan başlatılmaz. Claude rolü için Agent aracını, Codex rolü için aw run komutunu kullan.');
  if (['mint', 'mintlify'].includes(name) && !/^(validate|broken-links|a11y|format|dev|version|--version|-v|--help|-h|help)$/.test(args[0] ?? 'help')) return deny('Mintlify aracının yalnızca denetleyen ve önizleyen komutları serbest. Hesabı ve yayını kullanıcı yönetir.');
  const { script, own } = ownScript(argv);
  if (!script) return null;
  if (script === 'hook') return deny('Kancayı yalnızca Claude Code çalıştırır.');
  const [verb, action, ...more] = own;
  if (context.role !== 'orchestrator') return CHANGES.includes(verb) || (['config', 'docs', 'runs'].includes(verb) && action) ? deny('Bu komutu yalnızca orchestrator çalıştırır.') : null;
  if (Object.hasOwn(QUESTIONS, verb)) return ask(QUESTIONS[verb](action, more[0]));
  if (verb === 'portfolio' && action === 'skip') return ask('Son sürüm portföyde gösterilmesin mi? Açık portföy PR\'ı varsa kapanır.');
  if (verb === 'resume' && own.includes('--takeover')) return ask(`#${action} işini bu oturum devralsın mı? Başka bir oturumda bir rol hâlâ çalışıyor olabilir.`);
  if (verb === 'run' && context.config.agents?.[action]?.mode === 'manual') return ask(`${action} yalnızca sen isteyince çalışan bir rol. Başlatılsın mı?`);
  if (verb !== 'config' || !action) return null;
  return ask(action === 'publish' ? 'Bu oturumun geçici ayarını kalıcı yapan PR açılsın mı?' : `Bu oturumun ayarı değişsin mi? ${own.slice(2).join(' ')}`);
}

/** What has to be readable before it may run. */
const GUARDED = new RegExp(`\\b(git|gh|codex|claude|mint(lify)?|aw(\\.mjs)?|${BLOCKED.join('|')})\\b`);

/**
 * Whether a role may run this shell text. The main session has the role "orchestrator".
 * @param branch the branch that is checked out, or null when unknown
 * @param plain whether Git's settings leave a push as it is, see pushSettings in git.mjs
 * @param short the short names for Git's commands
 * @param portfolio the copy of the portfolio the role works in, if it does
 */
export function checkCommand({ config, role, text, branch, plain = false, short = {}, defaultBranch, portfolio }) {
  const list = commands(text);
  const named = GUARDED.test(text);
  // The files of a role are looked at when it ends, so nothing it started may go on.
  if (ROLES.includes(role) && role !== 'orchestrator' && leavesRunning(text)) return deny('Bu komut bittikten sonra da çalışan bir program bırakır. Onu & veya benzeriyle değil, aracın run_in_background seçeneğiyle başlat ve raporundan önce TaskStop ile durdur.');
  if (!list) return named ? deny('Komut çözümlenemedi. Tırnakları kontrol et veya komutu daha basit yaz.') : null;
  const found = [];
  // Such a variable can lead Git to another repository or to other settings.
  let here = /\bGIT_\w+/.test(text) ? { branch: null, plain: false } : { branch, plain };
  for (const { argv, elsewhere } of list) {
    const result = problem(argv, { config, role, ...(elsewhere ? { branch: null, plain: false } : here), short, defaultBranch, portfolio, named });
    if (result?.reason) found.push(result);
    // From here on another repository, another branch or other settings may count.
    const git = (...verbs) => argv[0] === 'git' && argv.some((arg) => verbs.includes(arg));
    if (/^(cd|pushd|popd|set-location)$/.test(argv[0])) here = { branch: null, plain: false };
    if (git('checkout', 'switch', 'branch', 'symbolic-ref') || (argv[0] === 'gh' && argv.includes('checkout'))) here.branch = null;
    if (git('config', 'remote')) here.plain = false;
  }
  return found.find((p) => p.decision === 'deny') ?? found[0] ?? null;
}

/** Files that a shell text writes by a redirect or `tee`, as far as that can be read from it. */
export function writtenFiles(text) {
  const list = commands(text) ?? [];
  const moves = list.findIndex(({ argv }) => /^(cd|pushd|popd|set-location)$/.test(argv[0]));
  // Behind a "cd" a relative path belongs to another folder. The check at the end of the role finds such files.
  return list.flatMap(({ writes: files }, i) => files.filter((file) => !file.includes('$') && !isDevice(file) && (moves < 0 || i < moves || /^([\\/]|[a-z]:)/i.test(file))));
}

/** Why a tool of a GitHub connector may not be used, or null. */
export function checkTool(name, input) {
  if (!name.startsWith('mcp__')) return null;
  const tool = name.split('__').at(-1);
  if (JSON.stringify(input ?? {}).includes(RECORD) || (/^(update_issue|issue_write|edit_issue)$/.test(tool) && input?.method !== 'create' && input?.body !== undefined)) return 'İş kaydını yalnızca aw, onayı yalnızca onay kartı yazar.';
  if (/merge_pull_request|auto_merge/.test(tool)) return 'PR\'ı birleştirme kapısı veya kullanıcı birleştirir.';
  if (input?.event === 'APPROVE') return 'Ajan bir PR\'ı onaylayamaz.';
  // Such a call replaces all labels, and "hold" may be one of them.
  if (/^(update_issue|issue_write|edit_issue)$/.test(tool) && input?.labels && input.method !== 'create') return 'Etiketleri yalnızca kullanıcı kaldırır. Eklemek için: gh issue edit --add-label';
  if (/push_files|create_or_update_file|delete_file/.test(tool)) return 'Dosyalar iş dalında commit edilir, GitHub üzerinden doğrudan yazılmaz.';
  if (/^(create|fork|delete)_repository$/.test(tool)) return 'Yeni depo agent-workflow:setup becerisindeki adımlarla açılır; adını ve görünürlüğünü kullanıcı onaylar.';
  if (/(create|update|delete)_release|run_workflow|dispatch/.test(tool) || input?.method === 'run_workflow') return 'Yayın ve iş akışı başlatmak ajanlara kapalıdır.';
  return null;
}
