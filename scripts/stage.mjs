/** Works out where a work item stands from what is on GitHub. Nothing is remembered between two looks, and everything here is pure. */
import { openCheck, reviewOf, ruleFile } from '../decide.mjs';

const byStart = (runs) => [...runs].sort((a, b) => a.startedAt - b.startedAt);

/** How often a role failed since its last success, or since the user said it may go on. */
export function failures(runs, role, since = 0) {
  const own = byStart(runs).filter((run) => run.role === role && run.minutes !== null && run.startedAt >= since);
  return own.length - 1 - own.findLastIndex((run) => !run.failed);
}

/**
 * The roles whose last run has to be a success before the pull request may be reviewed. A run that worked with an earlier version of the documents says nothing about the work now.
 * @param plan as `planOf` returns it
 */
export function neededRoles({ size, risk, docs, version }, runs) {
  const wanted = ['coder', ...(size === 'small' ? [] : ['tester']), ...(risk === 'high' ? ['security', 'reviewer'] : []), ...(docs === 'yes' ? ['documentation'] : [])];
  const done = (role) => {
    const last = byStart(runs).findLast((run) => run.role === role);
    return last?.minutes != null && !last.failed && last.version === version;
  };
  return wanted.filter((role) => !done(role));
}

const step = (stage, waitsFor, why, next, more) => ({ stage, waitsFor, why, next, ...more });
const rolesFirst = (state, missing) => step('PR_OPEN', 'orchestrator', `${state} Onaylanan belgelerle şu roller henüz bitmedi: ${missing.join(', ')}.`, `${missing[0]} rolünü başlat.`);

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

function onTheBranch({ number, pull, missing }, { reviewer, checks, maxRounds }) {
  if (!pull) return step('IMPLEMENTING', 'orchestrator', 'Dal var, PR yok.', `coder rolünü başlat; ilk commit gelince: aw pr ${number}`);
  if (pull.state === 'closed') return step('BLOCKED', 'user', `PR #${pull.number} birleşmeden kapatılmış.`, 'Kullanıcıya sor: PR yeniden açılsın mı, iş iptal mi edilsin?');
  if (pull.draft) {
    return missing.length
      ? rolesFirst('Taslak PR açık.', missing)
      : step('PR_OPEN', 'orchestrator', 'Taslak PR açık ve gereken roller bitti.', `aw pr ${number} ready`);
  }
  const { clean, running, rounds } = reviewOf(pull.notes, pull.head, reviewer);
  const check = openCheck(pull.checks, checks);
  if (!clean && rounds >= maxRounds) return step('CHANGES_REQUESTED', 'user', `${rounds} inceleme turu temiz sonuç vermeden bitti.`, 'Açık bulguları ve seçenekleri kullanıcıya göster.');
  if (pull.unresolvedThreads > 0) return step('CHANGES_REQUESTED', 'orchestrator', `${pull.unresolvedThreads} inceleme yorumu açık.`, 'Bulguları coder rolüne ver; düzelince cevapla ve kapat.');
  if (pull.changesRequested) return step('CHANGES_REQUESTED', 'orchestrator', 'Bir inceleyen değişiklik istedi.', 'İsteneni coder rolüne ver.');
  if (check?.failed) return step('CI_VALIDATION', 'orchestrator', `"${check.name}" denetimi başarısız.`, 'Hatanın nedenini bul ve ilgili role ver.');
  // Their work changes the commit, so a review of this one is no use.
  if (missing.length) return rolesFirst('PR incelemeye açık.', missing);
  const latest = pull.head.slice(0, 7);
  if (!clean && running) return step('REVIEWING', 'github', `Codex son commit'i (${latest}) inceliyor.`, `Bekle: aw wait ${number}`);
  // Nothing but a new review helps then, and it may have to be asked for.
  if (!clean) return step('REVIEWING', 'github', `Son commit (${latest}) için temiz inceleme sonucu yok.`, `Bekle: aw wait ${number}`, { noReview: true });
  if (check) return step('CI_VALIDATION', 'github', `"${check.name}" denetimi bitmedi.`, `Bekle: aw wait ${number}`);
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
 *   `branch` whether it is on GitHub, `pull` the pull request or null, `missing` the roles that still have to work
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
