/** The steps of a work item from the approval to its end. Each one looks for what an interrupted try has left before it makes something. */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readDocument } from './approval.mjs';
import { KINDS, pathOf } from './documents.mjs';
import { attempt, commitOf, currentBranch, fileAt, git, locate } from './git.mjs';
import { api, placeOf } from './github.mjs';
import { allowed } from './globs.mjs';
import { DEBT, DEFECT } from './labels.mjs';
import { checkPages } from './pages.mjs';
import { approvals, fingerprint } from './record.mjs';
import { run } from './run.mjs';
import { readRun } from './runs.mjs';
import { changeWork, pullOf, pullsOf, readFacts, readStage, readWork, syncRuns } from './work.mjs';

const MINUTE = 60_000;
const DOCUMENTS = KINDS.small;

/** "E-posta değiştirme" becomes "e-posta-degistirme". Long titles lose whole words. */
export const slug = (title) => title.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(.{1,40})(-.*)?$/, '$1').slice(0, 40);

export function branchName({ number, title, record: { state: { type } } }) {
  const name = slug(title);
  return `${type}/${type === 'feature' ? 'REQ-' : ''}${number}${name && `-${name}`}`;
}

/** How texts compare with the documents of a record: "same", "missing" or "other". Documents the record does not have are left out. */
const compare = ({ record }, read) => Object.fromEntries(DOCUMENTS.filter((name) => record[name] !== null).map((name) => {
  const text = read(name);
  return [name, text == null ? 'missing' : fingerprint(text) === fingerprint(record[name]) ? 'same' : 'other'];
}));
const onDisk = (root, work) => compare(work, (name) => readDocument(root, work.number, name));
/** The paths of the documents that are not "same", or only of those in a certain state. */
const pathsOf = ({ number }, states, wanted) => Object.entries(states).filter(([, state]) => (wanted ? state === wanted : state !== 'same')).map(([name]) => pathOf(number, name));

function write(root, { number, record }, name) {
  const path = join(root, pathOf(number, name));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${record[name]}\n`);
}

const list = (paths) => paths.slice(0, 10).join(', ') + (paths.length > 10 ? ` ve ${paths.length - 10} dosya daha` : '');

/** Files that would get mixed into other work when the branch changes. The documents of work items have their own rules. */
function openChanges(root) {
  const status = git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
  if (status === null) throw new Error('Çalışma kopyasının durumu okunamadı.');
  return status.split('\0').filter(Boolean).map((entry) => entry.slice(3)).filter((path) => !path.startsWith('.agentic/work/'));
}

/**
 * What this copy and GitHub have of a branch, read just now, together with the newest default branch.
 * @returns `isUsed` when it has commits the default branch does not have, `tip` its newest commit or null when the two have gone different ways
 */
async function look({ root, defaultBranch: base }, name) {
  if (git(root, ['check-ref-format', '--branch', name]) === null || ['master', 'main', base].includes(name)) throw new Error(`"${name}" iş dalı olamaz.`);
  const [main, here, there] = [`refs/remotes/origin/${base}`, `refs/heads/${name}`, `refs/remotes/origin/${name}`];
  const fetch = (branch) => attempt(root, `${branch} dalının son hâli alınamadı`, ['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  await fetch(base);
  const isThere = (await attempt(root, 'GitHub\'daki dallar okunamadı', ['ls-remote', 'origin', here])) !== '';
  if (isThere) await fetch(name);
  const refs = [...(commitOf(root, here) ? [here] : []), ...(isThere ? [there] : [])];
  const own = (ref) => Number(git(root, ['rev-list', '--count', ref, '--not', main]) ?? 1);
  const newest = refs.find((ref) => refs.every((other) => git(root, ['merge-base', '--is-ancestor', other, ref]) !== null));
  return { name, main, there, isHere: refs.includes(here), isThere, exists: refs.length > 0, isUsed: refs.some(own), tip: newest ? commitOf(root, newest) : null, own };
}

/** Switches the working copy. Git does not replace files it does not know, so drafts that say the same as the record make room and come back from there. */
async function switchTo(root, work, name, args) {
  const drafts = Object.entries(onDisk(root, work)).filter(([document, state]) => state === 'same' && git(root, ['ls-files', '--error-unmatch', '--', pathOf(work.number, document)]) === null);
  for (const [document] of drafts) rmSync(join(root, pathOf(work.number, document)));
  try {
    await attempt(root, `${name} dalına geçilemedi`, ['switch', '--quiet', ...args]);
  } catch (error) {
    for (const [document] of drafts) write(root, work, document);
    throw error;
  }
}

/**
 * Checks out a branch with everything GitHub has of it. One without own commits, or whose commits are all merged, starts at the newest default branch.
 * @param earlier what the branch was used for before, as the record has it. As long as nothing came after that, the branch goes on from the merged state
 */
async function checkOut({ root }, work, { name, main, there, isHere, isThere, own }, earlier) {
  if (currentBranch(locate(root)) !== name) await switchTo(root, work, name, isHere ? [name] : isThere ? ['-c', name, '--track', `origin/${name}`] : ['-c', name, '--no-track', main]);
  if (isHere && isThere) await attempt(root, `${name} bu kopyada ve GitHub'da farklı ilerlemiş`, ['merge', '--quiet', '--ff-only', there]);
  let next = own('HEAD') === 0 ? main : null;
  if (!next && earlier && commitOf(root, 'HEAD') === earlier.head) {
    // The merge has squashed these commits. One more takes over the content of the default branch, so nothing is rewritten and nothing comes twice.
    next = git(root, ['commit-tree', `${main}^{tree}`, '-p', 'HEAD', '-p', main, '-m', `chore: continue ${name} from the merged state`])?.trim();
    if (!next) throw new Error('Commit oluşturulamadı. Git\'te user.name ve user.email ayarlı mı?');
  }
  if (next) await attempt(root, `${name} güncel varsayılan dala alınamadı`, ['merge', '--quiet', '--ff-only', next]);
}

const push = (root, branch) => attempt(root, `${branch} dalı gönderilemedi`, ['push', '--quiet', '-u', 'origin', `refs/heads/${branch}:refs/heads/${branch}`]);

/** The item as it is now, if it is still open. */
export async function openWork(project, number) {
  const work = await syncRuns(project, number);
  if (!work.open) throw new Error(`#${number} kapalı.`);
  return work;
}

/** The item as it is now, if its code may be worked on. */
export async function approvedWork(project, number) {
  const work = await openWork(project, number);
  const { blocked } = work.record.state;
  const given = approvals(work.record);
  if (blocked) throw new Error(`#${number} durduruldu: ${blocked} Kullanıcı devam etmek isterse: aw block ${number}`);
  if (!given.requirements || !given.design) throw new Error(`#${number} için iki belgenin de geçerli onayı gerekir. Durum: aw status ${number}`);
  return work;
}

/** The branch of an item, if this copy shows it. */
function ownBranch({ root }, { number, record: { state: { branch } } }) {
  if (branch && currentBranch(locate(root)) === branch) return branch;
  throw new Error(`Bu kopyada #${number} işinin dalı açık değil: aw ${branch ? 'resume' : 'start'} ${number}`);
}

/**
 * Gives an item its branch and writes that down.
 * @returns what is new in the record. `earlier` says how far an earlier use of the branch went: its last pull request and its last commit
 */
async function assign(project, { number }, { name, isUsed, tip }, fixes) {
  const pulls = await pullsOf(project, name);
  // A session that may only push to one branch uses it again. Then nothing may be on it that is not merged. A merge that squashes leaves no trace of that in Git.
  if (isUsed && !pulls.some((pull) => pull.merged_at && pull.head.sha === tip)) throw new Error(`${name} dalı zaten var ve birleşmemiş commit'ler içeriyor. Başka bir ad ver: aw ${fixes ? `fix ${number} ${fixes.number}` : `start ${number}`} <dal>`);
  const given = { branch: name, earlier: pulls.length ? { pull: Math.max(...pulls.map((pull) => pull.number)), head: tip } : undefined, ...(fixes && { fixes }) };
  await changeWork(project, number, (record) => ({ ...record, state: { ...record.state, ...given } }));
  return given;
}

/**
 * Opens the branch of an approved item and commits the approved documents there. Called again, it brings changed documents to the branch.
 * @param wanted a name for the branch, for sessions that may only push to a certain one
 * @param fixes for an item that is merged and gets another branch: the issue it is about, see `fix` in repair.mjs
 * @returns the name of the branch
 */
export async function start(project, number, wanted, fixes) {
  const { root } = project;
  const work = await approvedWork(project, number);
  const before = work.record.state;
  const known = fixes ? null : before.branch;
  if (known && wanted && wanted !== known) throw new Error(`#${number} işinin dalı ${known}. Bir işin tek dalı olur.`);
  const changed = openChanges(root);
  if (changed.length) throw new Error(`Çalışma kopyasında commit edilmemiş değişiklikler var: ${list(changed)}. Bunların ne olacağını kullanıcıya sor.`);
  const other = pathsOf(work, onDisk(root, work), 'other');
  if (other.length) throw new Error(`Bu kopyadaki ${list(other)} onaylanan metin değil. Değişiklik gerekiyorsa onaylat, gerekmiyorsa dosyayı sil.`);

  const branch = await look(project, known ?? wanted ?? branchName(work));
  // The record comes first. When the connection breaks after it, the next try knows whose branch it finds.
  const { earlier } = known ? before : await assign(project, work, branch, fixes);
  await checkOut(project, work, branch, earlier);
  for (const [name, state] of Object.entries(onDisk(root, work))) if (state !== 'same') write(root, work, name);
  const paths = DOCUMENTS.map((name) => pathOf(number, name));
  await attempt(root, 'Belgeler eklenemedi', ['add', '--', ...paths]);
  if (git(root, ['diff', '--cached', '--quiet', '--', ...paths]) === null) await attempt(root, 'Belgeler commit edilemedi', ['commit', '--quiet', '-m', `docs: add the approved documents of #${number}`, '--', ...paths]);
  await push(root, branch.name);
  return branch.name;
}

/**
 * Takes an item over into this session: its branch and its documents.
 * @param session the id of this session, or undefined in a terminal
 * @returns {Promise<{ work: object, notes: string[] }>} `notes` say what was left as it is
 */
export async function resume(project, session, number, { takeover = false } = {}) {
  const { root, folder } = project;
  const work = await openWork(project, number);
  const mine = ({ id }) => session !== undefined && readRun(folder, id)?.session === session;
  const elsewhere = work.record.state.runs.find((r) => r.minutes === null && Date.now() - r.startedAt < 30 * MINUTE && !mine(r));
  if (elsewhere && !takeover) throw new Error(`#${number} işinde ${elsewhere.role} başka bir oturumda çalışıyor görünüyor (${elsewhere.env === 'cloud' ? 'bulut' : 'bilgisayar'}, ${Math.round((Date.now() - elsewhere.startedAt) / MINUTE)} dakika önce başladı). Kullanıcı bu oturumun devralmasını isterse: aw resume ${number} --takeover`);
  const notes = [];
  const { branch: name, earlier } = work.record.state;
  const changed = name ? openChanges(root) : [];
  if (changed.length) notes.push(`${name} dalı güncellenmedi, çünkü bu kopyada commit edilmemiş değişiklikler var: ${list(changed)}. Bunların ne olacağını kullanıcıya sor.`);
  else if (name) {
    const [branch, pull] = [await look(project, name), await pullOf(project, work)];
    // What is left to do for a merged item is about the default branch. No branch is checked out there, so nothing can be added to it by mistake.
    if (pull?.state === 'merged') await switchTo(root, work, project.defaultBranch, ['--detach', branch.main]);
    else if (branch.exists) await checkOut(project, work, branch, earlier);
  }
  for (const [document, state] of Object.entries(onDisk(root, work))) {
    if (state === 'missing') write(root, work, document);
    if (state === 'other') notes.push(`${pathOf(number, document)} kayıttaki metinden farklı, ona dokunulmadı. Yeni metin buysa onaylat: aw card ${number} ${document}. Kayıttaki geçerliyse dosyayı silip aw resume ${number} çalıştır.`);
  }
  return { work, notes };
}

/**
 * Commits the documentation of an item once it is in order: every changed file the documentation role may write, also what an earlier try has left.
 * @returns {Promise<{ files: string[], problems: string[] }>} with problems nothing was committed
 */
export async function commitDocs(project, number) {
  const { root, config } = project;
  ownBranch(project, await approvedWork(project, number));
  const files = openChanges(root).filter((path) => allowed(config.agents.documentation.write, path));
  const { problems } = await checkPages(root, files);
  if (files.length && problems.length === 0) {
    // Git takes a deleted file only from the second command.
    await attempt(root, 'Doküman eklenemedi', ['--literal-pathspecs', 'add', '--', ...files.filter((path) => existsSync(join(root, path)))]);
    await attempt(root, 'Doküman commit edilemedi', ['--literal-pathspecs', 'commit', '--quiet', '-m', `docs: update the documentation of #${number}`, '--', ...files]);
  }
  return { files, problems };
}

/** The headings the user wants in every pull request, in Turkish or in English. templates/pull_request_template.md has the same. */
export const PULL_HEADINGS = [['Özet', 'Summary'], ['Gereksinimler', 'Requirements'], ['Teknik değişiklikler', 'Technical changes'], ['Testler', 'Tests'], ['Bilinen riskler', 'Known risks'], ['Bozucu değişiklikler', 'Breaking changes'], ['Doküman etkisi', 'Documentation impact']];
const PREFIX = { feature: 'feat', fix: 'fix', chore: 'chore', docs: 'docs' };

/** Marks a draft as ready. REST has no way to do it; the cloud offers an address of its own, elsewhere `gh` does it. */
async function markReady(project, number) {
  const { path, repository, options } = placeOf(project);
  if (project.environment === 'cloud') return api('POST', `${path}/pulls/${number}/ccr/ready_for_review`, {}, options);
  const { code, stderr } = await run('gh', ['pr', 'ready', String(number), '--repo', repository], { timeoutMs: MINUTE });
  if (code !== 0) throw new Error(`PR #${number} incelemeye açılamadı: ${stderr.trim() || 'cevap gelmedi'}`);
}

/**
 * Pushes the branch and opens its pull request as a draft, or updates the open one.
 * @param text the description; an open pull request keeps its own when this is empty
 * @param ready opens it for the review, once every role that is needed has done its work
 */
export async function openPull(project, number, { title, text = '', ready = false }) {
  const { root } = project;
  const work = await approvedWork(project, number);
  const { type, fixes } = work.record.state;
  const branch = ownBranch(project, work);
  const missing = text ? PULL_HEADINGS.filter((names) => !names.some((name) => new RegExp(`^#+\\s+${name}\\s*$`, 'im').test(text))) : [];
  if (missing.length) throw new Error(`PR açıklamasında eksik başlıklar: ${missing.map((names) => names.join(' / ')).join(', ')}`);
  const { pull, missing: roles } = await readFacts(project, work);
  if (pull?.state === 'merged') throw new Error(`PR #${pull.number} birleşti: ${pull.url}`);
  if (pull?.state === 'closed') throw new Error(`PR #${pull.number} birleşmeden kapatılmış: ${pull.url}. Yeniden açılıp açılmayacağına kullanıcı karar verir.`);
  if (ready) {
    if (roles.length) throw new Error(`PR incelemeye açılmadı, bu roller henüz bitmedi: ${roles.join(', ')}`);
    const changed = openChanges(root);
    const docs = changed.some((path) => allowed(project.config.agents.documentation.write, path));
    if (changed.length) throw new Error(`PR incelemeye açılmadı, commit edilmemiş değişiklikler var: ${list(changed)}.${docs ? ` Dokümanı denetleyip commit etmek için: aw docs ${number}` : ''}`);
    const other = pathsOf(work, compare(work, (name) => fileAt(root, 'HEAD', pathOf(number, name))));
    if (other.length) throw new Error(`PR incelemeye açılmadı, dalda onaylanan metin yok: ${list(other)}. Eklemek için: aw start ${number}`);
  }
  if (!pull && !text) throw new Error('PR açıklaması boş. Onu standart girdiden ver.');
  await push(root, branch);

  const { path, options } = placeOf(project);
  // The gate finds the work item by this line. A description that lost it gets it back.
  const body = text.trim() || (pull && !pull.linked ? pull.body ?? '' : null);
  const about = `Work item: #${number}${fixes ? `\nDüzelttiği kayıt: #${fixes.number}` : ''}`;
  const content = { ...(body !== null && { body: `${about}\n\n${body}\n` }), ...(title && { title }) };
  if (pull) {
    if (Object.keys(content).length) await api('PATCH', `${path}/pulls/${pull.number}`, content, options);
    if (ready && pull.draft) await markReady(project, pull.number);
    return { number: pull.number, url: pull.url, found: true };
  }
  const kind = fixes ? { [DEFECT.name]: 'fix', [DEBT.name]: 'docs' }[fixes.label] : PREFIX[type];
  const opened = await api('POST', `${path}/pulls`, { title: `${kind}: ${work.title}`, ...content, head: branch, base: project.defaultBranch, draft: !ready }, options).catch((error) => {
    throw error.status === 422 && /draft/i.test(error.message) ? new Error(`Bu depoda taslak PR açılamıyor; özel depolarda bu, GitHub planına bağlı. Dal gönderildi. PR'ı roller bitince aç: aw pr ${number} ready`) : error;
  });
  return { number: opened.number, url: opened.html_url, found: false };
}

/** Waits as long as GitHub is at work on an item. It looks once a minute and gives up after half an hour without news. */
export async function wait(project, number, { pause = () => sleep(MINUTE), times = 30 } = {}) {
  const read = async () => readStage(project, await readWork(project, number));
  let last = await read();
  for (let unchanged = 0; last.waitsFor === 'github' && unchanged < times;) {
    await pause();
    const now = await read().catch((error) => { if (!error.passing) throw error; return last; });
    unchanged = now.stage === last.stage && now.why === last.why ? unchanged + 1 : 0;
    last = now;
  }
  return last;
}

/** Closes an item once nothing is left to do for it, with a summary for the user. */
export async function finish(project, number, summary) {
  const work = await readWork(project, number);
  if (!work.open) return;
  const { stage, why, next } = await readStage(project, work);
  if (stage !== 'COMPLETED') throw new Error(`#${number} kapatılmadı, aşaması ${stage}. ${why}${next ? ` Sıradaki adım: ${next}` : ''}\nVazgeçilen iş için: aw cancel ${number}`);
  if (!summary) throw new Error('Kısa bir özet gerekli. Onu standart girdiden ver.');
  await changeWork(project, number, (now) => ({ ...now, summary }), { state: 'closed', state_reason: 'completed' });
}

/** Gives an item up. Its branch stays, so nothing is lost. */
export async function cancel(project, number) {
  const { path, options } = placeOf(project);
  const work = await readWork(project, number);
  const { branch = null } = work.record?.state ?? {};
  const pull = await pullOf(project, work);
  if (pull?.state === 'open') await api('PATCH', `${path}/pulls/${pull.number}`, { state: 'closed' }, options);
  if (work.open) await api('PATCH', `${path}/issues/${number}`, { state: 'closed', state_reason: 'not_planned' }, options);
  return { branch, pull: pull?.state === 'open' ? pull.number : null };
}
