/** Works out where a work item stands from what is on GitHub. Nothing is remembered between two looks, and everything here is pure. */
import { itemProblem, openCheck, reviewOf, ruleFile } from '../decide.mjs';

const byStart = (runs) => [...runs].sort((a, b) => a.startedAt - b.startedAt);

/** How often a role failed since its last success, or since the user said it may go on. */
export function failures(runs, role, since = 0) {
  const own = byStart(runs).filter((run) => run.role === role && run.minutes !== null && run.startedAt >= since);
  return own.length - 1 - own.findLastIndex((run) => !run.failed);
}

/** The roles whose last run has to be a success before the pull request may be reviewed. */
export function neededRoles({ size, risk, docs }, runs) {
  const wanted = ['coder', ...(size === 'small' ? [] : ['tester']), ...(risk === 'high' ? ['security', 'reviewer'] : []), ...(docs === 'yes' ? ['documentation'] : [])];
  const done = (role) => {
    const last = byStart(runs).findLast((run) => run.role === role);
    return last?.minutes != null && !last.failed;
  };
  return wanted.filter((role) => !done(role));
}

const step = (stage, waitsFor, why, next) => ({ stage, waitsFor, why, next });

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
  const problem = itemProblem({ item, branch: record.state.branch, files: pull.files }, documentation);
  if (!problem) return null;
  if (problem.code === 'none') return step('PR_OPEN', 'orchestrator', `PR #${pull.number} açıklamasında "Work item: #${number}" satırı yok. Kapı bu yüzden birleştirmez.`, `aw pr ${number}`);
  if (problem.code === 'documents') return step('PR_OPEN', 'orchestrator', 'Daldaki belgeler onaylanan metin değil.', `aw start ${number}`);
  if (problem.code === 'docs') return step('DOCUMENTING', 'orchestrator', 'Tasarım doküman istiyor, PR\'da doküman değişikliği yok.', `documentation rolünü başlat. Şimdi yapılamıyorsa kayda geçir: aw debt ${number} <neden>`);
  return step('BLOCKED', 'user', `Kapı bu işi birleştirmez: ${problem.reason}.`, 'Nedeni kullanıcıya göster.');
}

function onTheBranch(facts, { reviewer, checks, maxRounds, documentation }) {
  const { number, pull, missing } = facts;
  if (!pull) return step('IMPLEMENTING', 'orchestrator', 'Dal var, PR yok.', `coder rolünü başlat; ilk commit gelince: aw pr ${number}`);
  if (pull.state === 'closed') return step('BLOCKED', 'user', `PR #${pull.number} birleşmeden kapatılmış.`, 'Kullanıcıya sor: PR yeniden açılsın mı, iş iptal mi edilsin?');
  if (pull.draft) {
    return missing.length
      ? step('PR_OPEN', 'orchestrator', `Taslak PR açık. Bu roller henüz bitmedi: ${missing.join(', ')}.`, `${missing[0]} rolünü başlat.`)
      : step('PR_OPEN', 'orchestrator', 'Taslak PR açık ve gereken roller bitti.', `aw pr ${number} ready`);
  }
  const { clean, rounds } = reviewOf(pull.notes, pull.head, reviewer);
  const check = openCheck(pull.checks, checks);
  if (!clean && rounds >= maxRounds) return step('CHANGES_REQUESTED', 'user', `${rounds} inceleme turu temiz sonuç vermeden bitti.`, 'Açık bulguları ve seçenekleri kullanıcıya göster.');
  if (pull.unresolvedThreads > 0) return step('CHANGES_REQUESTED', 'orchestrator', `${pull.unresolvedThreads} inceleme yorumu açık.`, 'Bulguları coder rolüne ver; düzelince cevapla ve kapat.');
  if (pull.changesRequested) return step('CHANGES_REQUESTED', 'orchestrator', 'Bir inceleyen değişiklik istedi.', 'İsteneni coder rolüne ver.');
  if (check?.failed) return step('CI_VALIDATION', 'orchestrator', `"${check.name}" denetimi başarısız.`, 'Hatanın nedenini bul ve ilgili role ver.');
  if (!clean) return step('REVIEWING', 'github', `Son commit (${pull.head.slice(0, 7)}) için temiz inceleme sonucu yok.`, `Bekle: aw wait ${number}`);
  if (check) return step('CI_VALIDATION', 'github', `"${check.name}" denetimi bitmedi.`, `Bekle: aw wait ${number}`);
  const open = openForTheGate(facts, documentation);
  if (open) return open;
  const own = (why) => step('READY_TO_MERGE', 'user', `${why} Koşullar tamam, birleştirme sende.`, `PR #${pull.number}: ${pull.url}`);
  if (!pull.sameRepository) return own('Dal bir fork\'ta.');
  if (pull.labels.includes('hold')) return own('"hold" etiketi var.');
  const file = ruleFile(pull.files);
  if (file) return own(`PR, kuralları belirleyen bir dosyayı değiştiriyor (${file}).`);
  return step('READY_TO_MERGE', 'github', 'İnceleme temiz, denetimler yeşil. Kapı birleştirecek.', `Bekle: aw wait ${number}`);
}

/**
 * @param facts what was read just now:
 *   `open` and `done` from the issue, `record` (null when unreadable), `approved` for each document, `failed` the role whose tries are used up,
 *   `branch` whether it is on GitHub, `pull` the pull request or null, `missing` the roles that still have to work,
 *   `debt` whether its documentation is written down as missing. An open `pull` says whether it is `linked` to the item and holds the `documents` of its branch
 * @returns {{ stage: string, waitsFor: 'user' | 'orchestrator' | 'github' | null, why: string, next: string | null }}
 */
export function stageOf(facts, options) {
  const { number, open, done, record, failed, pull } = facts;
  if (!open) return step('COMPLETED', null, done ? 'İş tamamlandı.' : 'Issue kapatılmış.', null);
  if (!record) return step('BLOCKED', 'user', 'Issue içindeki kayıt okunamıyor. Onaylar bilinmediği için hiçbir şey başlamaz.', 'Issue\'nun düzenleme geçmişinden son sağlam metni geri yükle.');
  if (record.state.blocked) return step('BLOCKED', 'user', record.state.blocked, `Neden ortadan kalkınca: aw block ${number}`);
  if (pull?.state === 'merged') return step('MERGED', 'orchestrator', `PR #${pull.number} birleşti.`, `aw done ${number}`);
  if (failed) return step('FAILED', 'user', `${failed} rolünün deneme sınırı doldu.`, `Kanıtı ve seçenekleri kullanıcıya göster. Devam edilecekse: aw retry ${number} ${failed}`);
  return beforeTheBranch(facts) ?? onTheBranch(facts, options);
}
