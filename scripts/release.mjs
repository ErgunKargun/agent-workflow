/** What a release needs. The card in a session and the workflow that makes the release ask the same questions. `hub` is the repository, see hubOf in github.mjs. */
import { contains, latestRelease, listRecords, runsOf, TESTS, unchecked, verdict } from './after.mjs';
import { together } from './github.mjs';
import { DEFECT } from './labels.mjs';
import { toWork } from './record.mjs';

const parts = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '')?.slice(1).map(Number) ?? null;
const isNewer = (a, b) => {
  const at = a.findIndex((part, i) => part !== b[i]);
  return at >= 0 && a[at] > b[at];
};
const short = (commit) => commit.slice(0, 7);

/** The pull request that brought an item to the default branch last. One that is being corrected has another branch by now. */
async function mergedPull(hub, { branch, fixes }) {
  const pulls = await hub.all('/pulls', { state: 'closed', head: `${hub.owner}:${branch}` });
  const found = pulls.find(({ number, merged_at: at }) => at && number > (fixes?.pull ?? 0));
  return found ?? (fixes ? hub.get(`/pulls/${fixes.pull}`) : null);
}

/**
 * Everything a release of the newest commit depends on, read just now.
 * @param branch the default branch
 * @returns `last` is null before the first release. `items` are the open work items whose merge is in no release yet, with the criteria the user has not checked as `manual`.
 *   `unreadable` are items whose record is damaged. `security` says whether the role has looked at this very commit
 */
export async function readRelease(hub, branch) {
  const [{ sha: commit }, last, records, issues] = await together([
    hub.get(`/commits/heads/${encodeURIComponent(branch)}`), latestRelease(hub), listRecords(hub), hub.all('/issues', { state: 'open', creator: hub.owner }),
  ]);
  const works = issues.flatMap((issue) => toWork(issue, hub.owner) ?? []);
  const [runs, ...items] = await together([
    runsOf(hub, TESTS, { branch, head_sha: commit }),
    ...works.filter(({ record }) => record?.state.branch).map(async (work) => {
      const pull = await mergedPull(hub, work.record.state);
      if (!pull || (last && await contains(hub, last.commit, pull.merge_commit_sha))) return null;
      return { number: work.number, title: work.title, type: work.record.state.type, pull: pull.number, manual: unchecked(work, pull.merge_commit_sha).map(({ id }) => id) };
    }),
  ]);
  return {
    commit, last, records, tests: await verdict(runs), items: items.filter(Boolean), unreadable: works.filter(({ record }) => !record).map(({ number }) => number),
    security: works.some(({ record }) => record?.state.runs.some((run) => run.role === 'security' && run.commit === commit && run.minutes !== null && !run.failed)),
  };
}

/** The number that would come next, or null when that of the last release says nothing. */
export function nextVersion({ last, items }) {
  if (!last) return '0.1.0';
  const [major, minor, patch] = parts(last.tag) ?? [];
  if (major === undefined) return null;
  return items.some(({ type }) => type === 'feature') ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

/**
 * Why a version may not come out now, each reason with the way to change it. An empty list means that it may.
 * @param facts what readRelease returned
 * @param wanted.commit the commit the user agreed to, or undefined before there is a card
 * @param settings the settings the workflows go by
 */
export function releaseProblems({ commit, last, records, tests, items, unreadable, security }, { version, commit: agreed = commit }, settings) {
  const [next, before] = [parts(version), last && parts(last.tag)];
  const { state, url } = tests;
  return [
    ...(!settings.release.enabled ? ['Bu projede sürüm kapalı (release.enabled).'] : []),
    ...(!next || /^v/.test(version) ? [`"${version}" bir sürüm numarası değil. Biçimi: 1.4.0`] : []),
    ...(last && !before ? [`Son sürümün adı ${last.tag}. 1.4.0 biçiminde olmadığı için yeni numaranın ondan büyük olduğu anlaşılamıyor.`] : []),
    ...(next && before && !isNewer(next, before) ? [`Son sürüm ${last.tag}. Yeni numara ondan büyük olmalı.`] : []),
    ...(agreed !== commit ? [`Onaylanan ${short(agreed)} artık son commit değil, arada ${short(commit)} birleşti. Kart yeniden hazırlanmalı.`] : []),
    ...(last?.commit === commit ? [`${last.tag} sürümünden beri birleşen bir şey yok.`] : []),
    ...(state === 'unknown' ? ['Projede birleştirmeden sonraki testleri çalıştıran post-merge.yml yok: aw init'] : []),
    ...(state === 'none' ? [`Testler son commit'te (${short(commit)}) çalışmadı: aw test`] : []),
    ...(state === 'running' ? [`Son commit'in testleri sürüyor: ${url}`] : []),
    ...(state === 'failed' ? [`Son commit'in testleri geçmedi: ${url} Neden giderilince: aw test`] : []),
    ...records.map(({ number, title, label, item }) => `${label === DEFECT.name ? 'Açık hata' : 'Eksik doküman'} #${number} (${title}): ${item ? `aw fix ${item} ${number}` : 'aw new fix <başlık>'}`),
    ...unreadable.map((number) => `#${number} kaydı okunamıyor, sürüme girip girmediği bilinmiyor.`),
    ...items.filter(({ manual }) => manual.length).map(({ number, manual }) => `#${number} içinde senin bakacağın kriterler var (${manual.join(', ')}): aw card ${number} manual`),
    ...(settings.agents.security.enabled && items.length && !security ? [`security rolü son commit'e (${short(commit)}) bakmadı. Önce aw resume ${items[0].number}, sonra ${last ? `${last.tag}..${short(commit)} aralığı` : 'projenin tamamı'} için security rolü.`] : []),
  ];
}

/**
 * Why nothing may go to production from this repository. What GitHub does not say counts against it.
 * @param environment the environment "production" as GitHub describes it, or null when it does not exist
 * @param rollback whether the file with the way back is in the commit
 */
export function productionProblems({ owner, isPrivate, environment, rollback }, { release }) {
  const rule = environment?.protection_rules?.find(({ type }) => type === 'required_reviewers');
  const people = rule?.reviewers ?? [];
  const alone = people.every(({ type, reviewer }) => type === 'User' && reviewer?.login?.toLowerCase() === owner.toLowerCase());
  return [
    ...(isPrivate !== false ? ['Depo özel. GitHub, yayını bir kişinin onaylamasını kişisel planlarda yalnızca public depolarda sunuyor.'] : []),
    ...(!environment ? ['Depoda "production" adlı ortam yok. Settings > Environments altında oluşturulmalı.'] : []),
    ...(environment && people.length === 0 ? ['"production" ortamında onaylayan kimse yok. Oraya "Required reviewers" olarak kendini ekle.'] : []),
    ...(rule?.prevent_self_review && alone ? ['"production" ortamında "Prevent self-review" açık ve senden başka onaylayan yok, bu yüzden yayını kimse onaylayamaz.'] : []),
    ...(environment && environment.can_admins_bypass !== false ? ['"production" ortamında yöneticiler korumayı atlayabiliyor. "Allow administrators to bypass configured protection rules" kapatılmalı.'] : []),
    ...(!rollback ? [`Geri alma adımları yazılmamış: ${release.rollback}`] : []),
  ];
}

/** What a changelog says about a version, or about what has no version yet. Null when it says nothing. */
export function notesOf(changelog, version) {
  const lines = (changelog ?? '').replace(/\r\n?/g, '\n').split('\n');
  let fence = null;
  const headings = lines.flatMap((line, at) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) fence = fence ? null : mark;
    const [, marks, name] = fence || mark ? [] : /^(#{1,6})\s+(.+?)[\s#]*$/.exec(line) ?? [];
    return marks ? [{ at, level: marks.length, name }] : [];
  });
  const own = new RegExp(`(?<![\\w.])v?${version.replaceAll('.', '\\.')}(?![\\w-]|\\.\\d)`);
  const start = headings.find(({ name }) => own.test(name)) ?? headings.find(({ name }) => /^\[?(unreleased|yay[ıi][nm]lanmad[ıi]|yay[ıi][nm]lanmam[ıi]ş)\]?$/i.test(name));
  if (!start) return null;
  const end = headings.find(({ at, level }) => at > start.at && level <= start.level)?.at ?? lines.length;
  return lines.slice(start.at + 1, end).join('\n').trim() || null;
}
