/** Works out where a work item stands from what is on GitHub. Nothing is remembered between two looks, and everything here is pure. */
import { docsProblem, itemProblem, openCheck, reviewOf, ruleFile } from '../decide.mjs';
import { DEBT } from './labels.mjs';

const byStart = (runs) => [...runs].sort((a, b) => a.startedAt - b.startedAt);

/** How often a role failed since its last success, or since the user said it may go on. */
export function failures(runs, role, since = 0) {
  const own = byStart(runs).filter((run) => run.role === role && run.minutes !== null && run.startedAt >= since);
  return own.length - 1 - own.findLastIndex((run) => !run.failed);
}

/**
 * The roles whose last run has to be a success before the pull request may be reviewed.
 * @param fixes the issue a merged item is corrected for, or undefined. A debt of documentation needs nobody else, a defect no new documentation
 */
export function neededRoles({ size, risk, docs }, runs, fixes) {
  const documentation = fixes ? fixes.label === DEBT.name : docs === 'yes';
  const code = fixes?.label === DEBT.name ? [] : ['coder', ...(size === 'small' ? [] : ['tester']), ...(risk === 'high' ? ['security', 'reviewer'] : [])];
  const wanted = [...code, ...(documentation ? ['documentation'] : [])];
  const done = (role) => {
    const last = byStart(runs).findLast((run) => run.role === role);
    return last?.minutes != null && !last.failed;
  };
  return wanted.filter((role) => !done(role));
}

const step = (stage, waitsFor, why, next, more) => ({ stage, waitsFor, why, next, ...more });

/** What is missing before the work on the branch may go on, or null. */
function beforeTheBranch({ number, record, approved, branch, pull }) {
  if (!approved.requirements) {
    if (record.requirements === null) return step('DISCOVERY', 'orchestrator', 'Gereksinimler henüz yazılmadı.', `Eksikleri kullanıcıya sor, sonra analyst rolünü başlat. Küçük işse: aw card ${number} small`);
    return step('DISCOVERY', 'user', 'Gereksinimlerin bugünkü metni onaylı değil.', `aw card ${number} requirements`);
  }
  if (!approved.design) {
    if (record.design === null) return step('REQUIREMENTS_APPROVED', 'orchestrator', 'Gereksinimler onaylı, tasarım yok.', 'designer rolünü başlat.');
    return step('DESIGNING', 'user', 'Tasarımın bugünkü metni onaylı değil.', `aw card ${number} design`);
  }
  return branch || pull ? null : step('DESIGN_APPROVED', 'orchestrator', 'İki onay da geçerli, dal henüz açılmadı.', `aw start ${number}`);
}

/** What the gate asks of the work item before it merges, as a step, or null. The rest of it is looked at before the work on the branch. */
function openForTheGate({ number, record, pull, debt }, documentation) {
  const item = pull.linked ? { number, known: true, open: true, record, documents: pull.documents, debt } : null;
  const problem = itemProblem({ item, branch: record.state.branch }) ?? docsProblem({ item, files: pull.files }, documentation);
  if (!problem) return null;
  if (problem.code === 'none') return step('PR_OPEN', 'orchestrator', `PR #${pull.number} açıklamasında "Work item: #${number}" satırı yok. Kapı bu yüzden birleştirmez.`, `aw pr ${number}`);
  if (problem.code === 'documents') return step('PR_OPEN', 'orchestrator', 'Daldaki belgeler onaylanan metin değil.', `aw start ${number}`);
  if (problem.code === 'docs') return step('DOCUMENTING', 'orchestrator', 'Tasarım doküman istiyor, PR\'da doküman değişikliği yok.', `documentation rolünü başlat. Şimdi yapılamıyorsa kayda geçir: aw debt ${number} <neden>`);
  return step('BLOCKED', 'user', `Kapı bu işi birleştirmez: ${problem.reason}.`, 'Nedeni kullanıcıya göster.');
}

/** What the review and the checks of an open pull request still need, as a step, or null. */
function openReview(number, pull, { reviewer, checks, maxRounds }) {
  const { clean, running, rounds } = reviewOf(pull.notes, pull.head, reviewer);
  const check = openCheck(pull.checks, checks);
  if (!clean && rounds >= maxRounds) return step('CHANGES_REQUESTED', 'user', `${rounds} inceleme turu temiz sonuç vermeden bitti.`, 'Açık bulguları ve seçenekleri kullanıcıya göster.');
  if (pull.unresolvedThreads > 0) return step('CHANGES_REQUESTED', 'orchestrator', `${pull.unresolvedThreads} inceleme yorumu açık.`, 'Bulguları coder rolüne ver; düzelince cevapla ve kapat.');
  if (pull.changesRequested) return step('CHANGES_REQUESTED', 'orchestrator', 'Bir inceleyen değişiklik istedi.', 'İsteneni coder rolüne ver.');
  if (check?.failed) return step('CI_VALIDATION', 'orchestrator', `"${check.name}" denetimi başarısız.`, 'Hatanın nedenini bul ve ilgili role ver.');
  const latest = pull.head.slice(0, 7);
  if (!clean && running) return step('REVIEWING', 'github', `Codex son commit'i (${latest}) inceliyor.`, `Bekle: aw wait ${number}`);
  // Nothing but a new review helps then, and it may have to be asked for.
  if (!clean) return step('REVIEWING', 'github', `Son commit (${latest}) için temiz inceleme sonucu yok.`, `Bekle: aw wait ${number}`, { noReview: true });
  return check ? step('CI_VALIDATION', 'github', `"${check.name}" denetimi bitmedi.`, `Bekle: aw wait ${number}`) : null;
}

function onTheBranch(facts, options) {
  const { number, pull, missing, record: { state: { fixes } } } = facts;
  if (!pull) {
    const role = missing[0] ?? 'coder';
    return fixes
      ? step('IMPLEMENTING', 'orchestrator', `#${fixes.number} kaydını düzeltecek dal var, PR yok.`, `${role} rolünü başlat, görevine #${fixes.number} kaydını yaz; ilk commit gelince: aw pr ${number}`)
      : step('IMPLEMENTING', 'orchestrator', 'Dal var, PR yok.', `${role} rolünü başlat; ilk commit gelince: aw pr ${number}`);
  }
  if (pull.state === 'closed') return step('BLOCKED', 'user', `PR #${pull.number} birleşmeden kapatılmış.`, 'Kullanıcıya sor: PR yeniden açılsın mı, iş iptal mi edilsin?');
  if (pull.draft) {
    return missing.length
      ? step('PR_OPEN', 'orchestrator', `Taslak PR açık. Bu roller henüz bitmedi: ${missing.join(', ')}.`, `${missing[0]} rolünü başlat.`)
      : step('PR_OPEN', 'orchestrator', 'Taslak PR açık ve gereken roller bitti.', `aw pr ${number} ready`);
  }
  const open = openReview(number, pull, options) ?? openForTheGate(facts, options.documentation);
  if (open) return open;
  const own = (why) => step('READY_TO_MERGE', 'user', `${why} Koşullar tamam, birleştirme sende.`, `PR #${pull.number}: ${pull.url}`);
  if (!pull.sameRepository) return own('Dal bir fork\'ta.');
  if (pull.labels.includes('hold')) return own('"hold" etiketi var.');
  const file = ruleFile(pull.files);
  if (file) return own(`PR, kuralları belirleyen bir dosyayı değiştiriyor (${file}).`);
  if (pull.isCut) return own('PR, GitHub\'ın listelediğinden çok dosya değiştiriyor; aralarında kuralları belirleyen bir dosya olabilir.');
  return step('READY_TO_MERGE', 'github', 'İnceleme temiz, denetimler yeşil. Kapı birleştirecek.', `Bekle: aw wait ${number}`);
}

const numbers = (records) => records.map(({ number }) => `#${number}`).join(', ');

/** What is left of the release of a merged item, or null when it is out. */
function releaseStep({ number, after: { release: { state, tag, url, out } } }, merged) {
  const [wait, stage] = [`Bekle: aw wait ${number}`, out ? 'DEPLOYING' : 'RELEASE_READY'];
  if (state === 'done') return null;
  if (state === 'none') return step(stage, 'user', `${merged}, testleri geçti, henüz bir sürümde değil.`, 'Sürümün ne zaman çıkacağına kullanıcı karar verir: aw release');
  if (state === 'running') return step(stage, 'github', `${tag} hazırlanıyor: ${url}`, wait);
  if (state === 'waiting') return step(stage, 'user', `${tag} production için kullanıcının GitHub'daki onayını bekliyor: ${url}`, `Kullanıcı bu sayfada "Review deployments" ile karar verir. Sonra: aw wait ${number}`);
  if (state === 'lost') return step(stage, 'user', `${tag} çıktı, ama production yayınının nasıl bittiği görünmüyor: ${url}`, 'Actions sayfasındaki release çalışmasını kullanıcıya göster.');
  return out
    ? step(stage, 'orchestrator', `${tag} çıktı, ama production yayını tamamlanmadı: ${url}`, 'Günlüğe bak. Nedeni ve projenin yazılı geri alma adımlarını kullanıcıya göster.')
    : step(stage, 'orchestrator', `${tag} çıkmadı: ${url}`, 'Günlüğe bak. Neden giderilince: aw release');
}

/** What is left of the portfolio once a release is out, or null. It keeps the item open, never the release. */
function portfolioStep({ number, after: { release: { tag } }, portfolio }, options) {
  if (!portfolio || portfolio.state === 'done') return null;
  const { state, record, pull, problem } = portfolio;
  const now = (...rest) => step('PORTFOLIO_UPDATING', ...rest);
  const skip = 'Kullanıcı bu sürümü portföyde istemiyorsa: aw portfolio skip <neden>';
  if (state === 'none') return now('orchestrator', `${tag} çıktı, portföyde henüz yok.`, `aw portfolio. ${skip}`);
  if (state === 'open') return now('orchestrator', `${tag} çıktı, portföy güncellemesi yarım: #${record.number}.${record.failure ? ` Son deneme: ${record.failure}` : ''}`, `Sürdür: aw portfolio. ${skip}`);
  if (state === 'unknown') return now('orchestrator', `${tag} çıktı, ama portföy okunamadı: ${problem}`, `Bulutta portföy deposu oturuma eklenmeli, bilgisayarda gh onu okuyabilmeli. ${skip}`);
  if (state === 'closed') return now('user', `Portföy PR'ı birleşmeden kapatılmış: ${pull.url}`, 'Kullanıcıya sor: yeniden mi hazırlansın (aw portfolio), bu sürüm portföyde görünmesin mi (aw portfolio skip <neden>)?');
  const open = openReview(number, pull, { ...options, checks: [] });
  if (!open) return now('user', `Portföy PR'ı hazır, birleştirme sende: ${pull.url}`, 'Birleşince site yayımlanır.');
  return now(open.waitsFor, `Portföy PR'ı ${pull.url}: ${open.why}`, open.waitsFor === 'orchestrator' ? 'Kopyayı hazırla: aw portfolio. Düzeltmeyi coder yapar, sonra: aw portfolio send' : open.next, { noReview: open.noReview });
}

/** What the open pull request of a refactoring still needs. No approved item stands behind it, so its merge is up to the user. */
export function refactorStep(pull, options) {
  const now = (waitsFor, why, next, more) => ({ waitsFor, why, next, ...more });
  const again = 'Dalına dön: aw refactor start. Düzeltmeyi refactor rolü yapar, sonra: aw refactor pr';
  if (pull.draft) return now('orchestrator', 'Yeni commit\'ler gönderilirken yarıda kalmış.', again);
  const open = openReview(pull.number, pull, options);
  if (!open) return now('user', 'İnceleme temiz, denetimler yeşil. Birleştirme sende.', 'Birleştirmek veya kapatmak kullanıcının kararı.');
  return now(open.waitsFor, open.why, { orchestrator: again, github: 'Bekle: aw refactor wait', user: open.next }[open.waitsFor], { noReview: open.noReview });
}

/** What comes after the merge, up to the end of the item. */
function afterTheMerge(facts, options) {
  const { number, pull, after: { tests, defects, debts, others, manual, release } } = facts;
  const [wait, merged] = [`Bekle: aw wait ${number}`, `PR #${pull.number} birleşti`];
  if (tests.state === 'unknown') return step('MERGED', 'orchestrator', `${merged}, ama projede sonraki testleri çalıştıran post-merge.yml yok.`, 'Dosyayı ekle: aw init. Onu ekleyen PR birleşince testler başlar.');
  if (tests.state === 'none') return step('MERGED', 'github', `${merged}, sonraki testler henüz başlamadı.`, wait);
  if (tests.state === 'running') return step('POST_MERGE_TESTING', 'github', `${merged}, sonraki testler çalışıyor: ${tests.url}`, wait);
  if (defects.length) return step('POST_MERGE_TESTING', 'orchestrator', `Birleştirmeden sonra bulunan hata açık: ${numbers(defects)}.`, `Nedenini bul. Düzeltmek için: aw fix ${number} ${defects[0].number}. Hata ortamdansa testleri yeniden başlat: aw test`);
  if (tests.state === 'failed') return step('POST_MERGE_TESTING', 'orchestrator', `Birleştirmeden sonraki testler geçmedi: ${tests.url} Bu işe yazılmış hata kaydı yok${others.length ? `, başka kayıtlar var: ${numbers(others)}` : ''}.`, 'Çalışmanın günlüğüne bak. Neden giderilince: aw test');
  if (debts.length) return step('DOCUMENTING', 'orchestrator', `Eksik doküman kaydı açık: ${numbers(debts)}.`, `aw fix ${number} ${debts[0].number}`);
  if (manual.length) return step('RELEASE_READY', 'user', `Testler geçti. Yalnızca kullanıcının bakabileceği kriterler kaldı: ${manual.join(', ')}.`, `Nasıl deneneceğini anlat, sonra: aw card ${number} manual`);
  return (release && (releaseStep(facts, merged) ?? portfolioStep(facts, options))) ?? step('COMPLETED', 'orchestrator', `${merged}, sonraki testler geçti${release ? `, ${release.tag} çıktı` : ''}.`, `aw done ${number}`);
}

/**
 * @param facts what was read just now:
 *   `open` and `done` from the issue, `record` (null when unreadable), `approved` for each document, `failed` the role whose tries are used up,
 *   `branch` whether it is on GitHub, `pull` the pull request or null, `missing` the roles that still have to work,
 *   `debt` whether its documentation is written down as missing. An open `pull` says whether it is `linked` to the item and holds the `documents` of its branch.
 *   For a merged one `after` holds what readAfter in after.mjs returns, and `portfolio` what readPortfolio in portfolio.mjs returns once the release is out
 * @returns {{ stage: string, waitsFor: 'user' | 'orchestrator' | 'github' | null, why: string, next: string | null }}
 */
export function stageOf(facts, options) {
  const { number, open, done, record, failed, pull } = facts;
  if (!open) return step('COMPLETED', null, done ? 'İş tamamlandı.' : 'Issue kapatılmış.', null);
  if (!record) return step('BLOCKED', 'user', 'Issue içindeki kayıt okunamıyor. Onaylar bilinmediği için hiçbir şey başlamaz.', 'Issue\'nun düzenleme geçmişinden son sağlam metni geri yükle.');
  if (record.state.blocked) return step('BLOCKED', 'user', record.state.blocked, `Neden ortadan kalkınca: aw block ${number}`);
  if (pull?.state === 'merged') return afterTheMerge(facts, options);
  if (failed) return step('FAILED', 'user', `${failed} rolünün deneme sınırı doldu.`, `Kanıtı ve seçenekleri kullanıcıya göster. Devam edilecekse: aw retry ${number} ${failed}`);
  return beforeTheBranch(facts) ?? onTheBranch(facts, options);
}
