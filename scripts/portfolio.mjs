/** The portfolio of the owner after a release: the record of the update and the pull request in the repository of the site. The release itself never waits for it. */
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { latestRelease, releaseOf } from './after.mjs';
import { attempt, commitOf, currentBranch, defaultBranch, git, locate } from './git.mjs';
import { api, hubOf, isPublic, openIssue, placeOf } from './github.mjs';
import { PORTFOLIO } from './labels.mjs';
import { changeSession, readSession } from './project.mjs';
import { findPull, markReady, readReview } from './pulls.mjs';
import { readRuns } from './runs.mjs';
import { checkCopy, commitCopy, conflictsOf, isSent, mentions, openCopy } from './site.mjs';
import { withLock } from './store.mjs';

/** The release a record or a pull request is about. Both name it in their first line. */
const releaseIn = (text) => /^Release: (\S+)\s*$/m.exec(text ?? '')?.[1] ?? null;
const nameOf = (project) => placeOf(project).repository.split('/')[1];
const branchOf = (project, { number }) => `portfolio/${nameOf(project)}-${number}`;

/** The site as a place on GitHub, or null when this project is not shown there. */
export async function siteFor(project) {
  const { owner, repository } = placeOf(project);
  const site = `${owner}/${owner.toLowerCase()}.github.io`;
  if (!project.rules.portfolio.enabled || site.toLowerCase() === repository.toLowerCase()) return null;
  // The default is meant for what everybody can see already. A private project says so itself.
  if (project.project?.portfolio?.enabled !== true && !await isPublic(project)) return null;
  return { repository: site, environment: project.environment, within: project.within };
}

/** The records of a project, the newest first. Only what the owner opened counts. `failure` says why the last try to send the update broke off. */
async function readRecords(project, wanted = 'all') {
  const hub = hubOf(project);
  const issues = await hub.all('/issues', { state: wanted, labels: PORTFOLIO.name, creator: hub.owner });
  return issues.filter((issue) => !issue.pull_request).map(({ number, html_url: url, state, body }) => ({ number, url, open: state === 'open', release: releaseIn(body), failure: /^Son deneme: (.+)$/m.exec(body ?? '')?.[1].trim() ?? null }));
}

/** The record of an update that is not finished, or undefined. */
export const openUpdate = async (project) => (project.rules.portfolio.enabled ? (await readRecords(project, 'open'))[0] : undefined);

const titleOf = ({ release }) => `Portföy: ${release}`;
const bodyOf = (site, { release, failure, skipped }) => `${[
  `Release: ${release}`,
  `Bu sürüm https://github.com/${site.repository} sitesinde gösterilecek. Bu kayıt sürümü durdurmaz.`,
  ...(failure ? [`Son deneme: ${failure}`] : []),
  skipped ? `Gösterilmeyecek: ${skipped}` : 'Sürdürmek için: `aw portfolio`. Bu sürüm sitede gösterilmeyecekse: `aw portfolio skip <neden>`',
].join('\n\n')}\n`;

/** Changes a record. What `values` does not name stays. */
async function change(project, site, record, values, issue = {}) {
  const { path, options } = placeOf(project);
  const next = { ...record, ...values };
  await api('PATCH', `${path}/issues/${record.number}`, { title: titleOf(next), body: bodyOf(site, next), ...issue }, options);
  return next;
}

/** Closes a record whose pull request was merged or, if not `done`, given up. */
export function closeRecord(project, { number }, done = true) {
  const { path, options } = placeOf(project);
  return api('PATCH', `${path}/issues/${number}`, { state: 'closed', state_reason: done ? 'completed' : 'not_planned' }, options);
}

/**
 * Where the portfolio stands for a release.
 * @returns {Promise<{ state: 'none' | 'open' | 'review' | 'closed' | 'unknown' | 'done', record?: object, pull?: object, problem?: string } | null>} null when the project is not shown there.
 *   `open` when the update is not finished, `review` when its pull request is, `closed` when somebody closed that without a merge, `unknown` when the site cannot be read
 */
export async function readPortfolio(project, tag) {
  const site = await siteFor(project);
  if (!site) return null;
  const records = await readRecords(project);
  const record = records.find(({ open }) => open);
  if (!record) return { state: records.some(({ release }) => release === tag) ? 'done' : 'none' };
  try {
    const found = await findPull(site, branchOf(project, record));
    // One about an older release still has to move on.
    if (!found || releaseIn(found.body) !== tag) return { state: 'open', record };
    const pull = { number: found.number, url: found.html_url };
    if (found.state !== 'open') return { state: found.state === 'merged' ? 'done' : 'closed', record, pull };
    // It is a draft only while new commits are on their way there.
    return found.draft ? { state: 'open', record, pull } : { state: 'review', record, pull: { ...pull, ...await readReview(site, found) } };
  } catch (error) {
    return { state: 'unknown', record, problem: error.message };
  }
}

/** What every step starts from: the site, the newest release and the open record. */
async function lookUp(project) {
  const site = await siteFor(project);
  if (!site) throw new Error('Bu proje portföyde gösterilmiyor. Ya ayarı kapalı (portfolio.enabled) ya da depo özel ve proje bunu ayarında açıkça istemiyor.');
  const release = await latestRelease(hubOf(project));
  if (!release) throw new Error('Projenin henüz bir sürümü yok. Portföy yalnızca çıkan sürümü gösterir.');
  return { site, release, record: (await readRecords(project)).find(({ open }) => open) };
}

/** Does a part of the update. When that fails, the record says so and stays open. */
async function trying(project, site, record, action) {
  try {
    return await action();
  } catch (error) {
    // The details can name files of this computer, so they only go to the session.
    await change(project, site, record, { failure: `${error.short ?? 'Beklenmeyen bir hata'}.` }).catch(() => {});
    throw error;
  }
}

/** The open record for this release. There is never more than one. A pull request that was merged or closed has had its say, so what comes after it gets a new record. */
async function openRecord(project, { site, release: { tag }, record }) {
  const pull = record && await findPull(site, branchOf(project, record));
  if (record && (!pull || pull.state === 'open')) return record.release === tag ? record : change(project, site, record, { release: tag, failure: null });
  if (record) await closeRecord(project, record, pull.state === 'merged');
  const { number, html_url: url } = await openIssue(project, PORTFOLIO, { title: titleOf({ release: tag }), body: bodyOf(site, { release: tag }) });
  return { number, url, open: true, release: tag, failure: null };
}

/** The copy this session has made for a branch, or null. It is remembered while the session looks at something else. */
function copyOf(project, session, branch) {
  const folder = readSession(project, session)?.copy;
  const place = folder && locate(folder);
  return place && place.root === folder && currentBranch(place) === branch ? folder : null;
}

/**
 * Prepares the update for the newest release, or finds what is left of it. From then on the session works on that.
 * @returns `conflicts` are files the site has changed too since, `known` those that name this project already
 */
export async function preparePortfolio(project, session) {
  const known = readSession(project, session);
  if (!known) throw new Error('Portföy yalnızca açık bir Claude Code oturumunda güncellenir.');
  const { site, release, record } = await withLock(project.folder, 'portfolio', async () => {
    const found = await lookUp(project);
    const { tag, commit: sha, at } = found.release;
    if (project.rules.release.production && (await releaseOf(hubOf(project), project.defaultBranch, { sha, at }, true)).state !== 'done') throw new Error(`${tag} production'da henüz doğrulanmadı. Portföy yalnızca doğrulanan sürümü gösterir.`);
    return { ...found, record: await openRecord(project, found) };
  });
  const branch = branchOf(project, record);
  const folder = copyOf(project, session, branch) ?? await trying(project, site, record, () => openCopy(project.root, known.scratchpad ?? tmpdir(), site.repository, branch));
  // The role reads what was released, not what is in the working copy.
  if (!commitOf(project.root, release.commit)) await attempt(project.root, 'Sürümün dosyaları alınamadı', ['fetch', '--quiet', '--no-tags', 'origin', project.defaultBranch]);
  changeSession(project, session, { work: undefined, small: undefined, card: undefined, shown: undefined, portfolio: folder, copy: folder });
  return { record, release, branch, folder, conflicts: conflictsOf(folder), known: mentions(folder, placeOf(project).repository) };
}

/**
 * Sends what the role has made in the copy: commits it, builds and tests the site, pushes and opens or updates the pull request.
 * @param text the description; an open pull request keeps its own when this is empty
 */
export async function sendPortfolio(project, session, text) {
  const { site, release: { tag, url }, record } = await lookUp(project);
  const branch = record && branchOf(project, record);
  const folder = record && copyOf(project, session, branch);
  if (!folder) throw new Error('Bu oturumda hazır bir portföy kopyası yok. Önce: aw portfolio');
  const pull = await findPull(site, branch);
  if (record.release !== tag || (pull && pull.state !== 'open')) throw new Error(`Kopya hazırlandıktan sonra ${record.release === tag ? `PR #${pull.number} kapanmış` : `${tag} çıkmış`}. Önce: aw portfolio`);
  const last = readRuns(project.folder).filter((found) => found.portfolio === folder).sort((a, b) => a.startedAt - b.startedAt).at(-1);
  // Without a run there may still be something to do: what an earlier session has pushed, on top of the newest state of the site.
  if (last ? !last.endedAt || last.problem : !isSent(folder, branch)) throw new Error(`Kopya gönderilmedi, coder orada ${!last ? 'henüz çalışmadı' : last.endedAt ? `sorunla bitti: ${last.problem}` : 'hâlâ çalışıyor'}`);
  const words = text.trim() || (pull?.body ?? '').replaceAll('\r\n', '\n').replace(/^Release: .*\n.*\n+/, '').trim();
  if (!words) throw new Error('PR açıklaması boş. Onu standart girdiden ver.');

  return trying(project, site, record, async () => {
    const title = `Show ${nameOf(project)} ${tag}`;
    const { from, files } = await commitCopy(folder, title);
    // GitHub's "Update branch" button may have added to the branch since.
    if (pull && git(folder, ['merge-base', '--is-ancestor', pull.head.sha, 'HEAD']) === null) await attempt(folder, `${branch} dalı GitHub'da ilerlemiş ve birleştirilemedi`, ['pull', '--quiet', '--no-rebase', '--no-edit', 'origin', branch]);
    const checked = await checkCopy(folder, from);

    // The review starts again when a pull request stops being a draft. Without new commits there is nothing to review.
    const isNew = commitOf(folder, 'HEAD') !== pull?.head.sha;
    if (pull && !pull.draft && isNew) await markReady(site, pull.number, false);
    await attempt(folder, `${branch} dalı gönderilemedi`, ['push', '--quiet', '-u', 'origin', `HEAD:refs/heads/${branch}`]);
    const { path, options } = placeOf(site);
    const content = { title, body: `Release: ${tag}\n${url}\n\n${words}\n` };
    const sent = await (pull ? api('PATCH', `${path}/pulls/${pull.number}`, content, options) : api('POST', `${path}/pulls`, { ...content, head: branch, base: defaultBranch(folder).branch }, options));
    if (pull && (pull.draft || isNew)) await markReady(site, pull.number);

    if (record.failure) await change(project, site, record, { failure: null });
    changeSession(project, session, { portfolio: undefined, copy: undefined });
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    return { number: sent.number, url: sent.html_url, files, checked };
  });
}

/**
 * Leaves the newest release out of the portfolio, because the user wants it so.
 * @returns `unread` when the site could not be read, so that a pull request there may still be open
 */
export async function skipPortfolio(project, session, reason) {
  const { site, release: { tag }, record } = await lookUp(project);
  const pull = record ? await findPull(site, branchOf(project, record)).catch(() => undefined) : null;
  const { path, options } = placeOf(site);
  if (pull?.state === 'open') await api('PATCH', `${path}/pulls/${pull.number}`, { state: 'closed' }, options);
  const { number } = record ?? await openIssue(project, PORTFOLIO, { title: titleOf({ release: tag }), body: bodyOf(site, { release: tag }) });
  await change(project, site, { number }, { release: tag, skipped: reason }, { state: 'closed', state_reason: 'not_planned' });
  if (readSession(project, session)) changeSession(project, session, { portfolio: undefined, copy: undefined });
  return { tag, record: number, pull: pull?.state === 'open' ? pull.number : null, unread: pull === undefined };
}
