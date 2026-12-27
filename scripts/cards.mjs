/** The cards on which the user decides. `aw` prepares a card; only the hooks show it and do what the answer says. */
import { documentCard } from './approval.mjs';
import { RELEASE, runsOf, unchecked } from './after.mjs';
import { APPROVE } from './documents.mjs';
import { api, hubOf, placeOf, together } from './github.mjs';
import { changeSession, readSession } from './project.mjs';
import { fingerprint } from './record.mjs';
import { readRelease, releaseProblems } from './release.mjs';
import { changeWork, findPull, readWork } from './work.mjs';

const shorten = (texts) => [...texts.slice(0, 10), ...(texts.length > 10 ? [`ve ${texts.length - 10} tane daha`] : [])];
const options = (yes, other, no) => [{ label: APPROVE, description: yes }, { label: other, description: no }];

/** The criteria of a merged item that only the user can check, or null when none is left. */
async function manualCheck(project, number) {
  const work = await readWork(project, number);
  const { branch, fixes } = work.record?.state ?? {};
  const pull = branch ? await findPull(project, branch, fixes?.pull) : null;
  if (!work.open || pull?.state !== 'merged') throw new Error(`#${number} birleşmiş ve açık bir iş değil. Elle kontrol, birleşen hâlde yapılır.`);
  const commit = pull.merge_commit_sha;
  const criteria = unchecked(work, commit);
  if (criteria.length === 0) return null;
  return {
    about: { number, mark: `#${number}`, commit, sha256: fingerprint(work.record.requirements) },
    question: {
      question: `#${number} "${work.title}": birleşen hâli denedin mi, bunlar doğru çalışıyor mu? ${shorten(criteria.map(({ id, text }) => `${id}: ${text}`)).join(' ')} Tam metin: ${work.url}`, header: 'Elle kontrol', multiSelect: false,
      options: options('Bu kriterler karşılandı sayılır.', 'Sorun var', 'Ne gördüğünü yazarsın, hata kaydı açılır.'),
    },
  };
}

/** The release as it would come out now. Throws with every reason that speaks against it. */
async function releaseCheck(project, { version, commit }) {
  const hub = hubOf(project);
  const [facts, runs] = await together([readRelease(hub, project.defaultBranch), runsOf(hub, RELEASE, { branch: project.defaultBranch })]);
  const running = runs?.find(({ status }) => status !== 'completed');
  const problems = [
    ...releaseProblems(facts, { version, commit }, project.rules),
    ...(!runs ? ['Projede sürümü çıkaran release.yml yok: aw init'] : []), ...(running ? [`Bir sürüm zaten hazırlanıyor: ${running.html_url}`] : []),
  ];
  if (problems.length) throw new Error(`${version} çıkamaz:\n- ${problems.join('\n- ')}`);
  const { repository } = placeOf(project);
  const { last, items } = facts;
  const changes = last ? `compare/${encodeURIComponent(last.tag)}...${facts.commit}` : `commits/${facts.commit}`;
  return {
    about: { version, mark: `v${version}`, commit: facts.commit },
    question: {
      question: `v${version} sürümü çıksın mı? ${items.length ? `İçinde: ${shorten(items.map(({ number, title }) => `#${number} "${title}"`)).join(', ')}.` : 'İçinde iş kaydı olan bir değişiklik yok.'} Son commit'in testleri geçti, açık hata ve eksik doküman yok. ${project.rules.release.production ? 'Production yayını için GitHub ayrıca onayını ister. ' : ''}Değişiklikler: https://github.com/${repository}/${changes}`,
      header: 'Sürüm', multiSelect: false,
      options: options('Etiket ve GitHub sürümü oluşur. Geri alınmaz, düzeltme yeni bir sürümle gelir.', 'Şimdi değil', 'Hiçbir şey yayınlanmaz.'),
    },
  };
}

/** Lets a check answer the question of `show`: the card, or why there is none any more. */
const shown = async (check, isSame, again) => {
  const found = await check;
  return found && isSame(found.about) ? { question: found.question } : { refused: `Kart hazırlandıktan sonra durum değişmiş. Yeniden hazırla: ${again}` };
};

/**
 * What every kind of card does:
 * - `prepare` checks what will be asked for and returns `{ about, question }`, or null when nothing is left to ask. `about` is kept in the session; its `mark` has to stand in the question
 * - `show` reads everything again and returns `{ question }`, or `{ refused }` when it is not the same any more
 * - `approve` does what the user agreed to and returns what the main session should know
 * - `again` is the command that prepares the card anew, `decline` what to do with any other answer
 */
const CARDS = {
  requirements: documentCard('requirements'), design: documentCard('design'), small: documentCard('small'),

  manual: {
    prepare: (project, { number }) => manualCheck(project, number),
    show: (project, about) => shown(manualCheck(project, about.number), ({ commit, sha256 }) => commit === about.commit && sha256 === about.sha256, CARDS.manual.again(about)),
    async approve(project, { number, commit, sha256 }) {
      await changeWork(project, number, (record) => {
        if (fingerprint(record.requirements ?? '') !== sha256) throw new Error('gereksinimler, kart açıkken değişmiş');
        return { ...record, state: { ...record.state, manual: { sha256, commit, at: new Date().toISOString() } } };
      });
      return `Kullanıcının elle kontrolü #${number} kaydına yazıldı. Sıradaki adım: aw status ${number}`;
    },
    again: ({ number }) => `aw card ${number} manual`,
    decline: ({ number }) => `Kullanıcı #${number} kriterlerini karşılanmış saymadı. Bir sorun gördüyse yazdığını kayda geçir: aw defect ${number} <başlık>. Henüz denemediyse kartı sonra yeniden göster: aw card ${number} manual`,
  },

  release: {
    prepare: releaseCheck,
    show: (project, about) => shown(releaseCheck(project, about), () => true, CARDS.release.again(about)),
    async approve(project, { version, commit }) {
      await releaseCheck(project, { version, commit });
      const { path, options: within } = placeOf(project);
      const run = await api('POST', `${path}/actions/workflows/${RELEASE}/dispatches`, { ref: project.defaultBranch, inputs: { version, commit }, return_run_details: true }, within);
      return `v${version} hazırlanıyor${run ? `: ${run.html_url}` : ''}. İçindeki işlerden biriyle sonucunu bekle: aw wait <no>`;
    },
    again: ({ version }) => `aw release ${version}`,
    decline: ({ version }) => `v${version} çıkmadı. Kullanıcının yazdığını yap. Sürüm yeniden istenirse: aw release ${version}`,
  },
};
/** The cards about one work item. */
export const ITEM_CARDS = Object.keys(CARDS).filter((kind) => kind !== 'release');

/**
 * Gets a card ready for the session that will show it.
 * @returns the question, or null when nothing is left to ask
 */
export async function prepareCard(project, session, kind, wanted) {
  const ready = await CARDS[kind].prepare(project, wanted);
  if (!ready) return null;
  changeSession(project, session, { card: { kind, ...ready.about } });
  return ready.question;
}

/** Options that would make the user believe that something was approved. */
const asksForApproval = ({ options: choices }) => choices?.some(({ label }) => /onayl|approv/i.test(label));
/** Whether a question is about a card, whose mark is a number such as "#12" or "v1.3.0". */
const names = (question, mark) => new RegExp(`(?<![\\w#])${mark.replaceAll('.', '\\.')}(?!\\w|\\.\\d)`).test(question);

/**
 * Puts the card that `aw` prepared in the place of the one the main session wrote.
 * @param id the tool call that shows the card
 * @returns {Promise<{ refused?: string, questions?: object[] } | null>} null for a question that is not about an approval
 */
export async function showCard(project, session, id, questions) {
  if (!questions.some(asksForApproval)) return null;
  const ready = readSession(project, session)?.card;
  if (!ready) return { refused: 'Onay kartını aw hazırlar: aw card <no> <requirements | design | small | manual> veya aw release <sürüm>. Bu soru bir onay kartı değilse seçeneğin adında "onayla" geçmesin.' };
  if (questions.length > 1 || !names(questions[0].question, ready.mark)) return { refused: `Hazırlanan kart ${ready.mark} için. Onu tek soru olarak, aw çıktısındaki gibi göster.` };
  const { refused, question } = await CARDS[ready.kind].show(project, ready);
  if (refused) return { refused };
  changeSession(project, session, { shown: { ...ready, id, question: question.question } });
  return { questions: [question] };
}

/**
 * Does what the user agreed to, if that is still what the card showed.
 * @returns {Promise<string | null>} what the main session should know, or null when this was no card of ours
 */
export async function takeAnswer(project, session, id, { answers, annotations } = {}) {
  const { shown: open } = readSession(project, session) ?? {};
  if (open?.id !== id) return null;
  const { kind, mark, question } = open;
  const agreed = answers?.[question] === APPROVE && !annotations?.[question]?.notes?.trim();
  changeSession(project, session, { shown: undefined, ...(!agreed && { card: undefined }) });
  if (!agreed) return CARDS[kind].decline(open);
  try {
    const text = await CARDS[kind].approve(project, open);
    changeSession(project, session, { card: undefined });
    return text;
  } catch (error) {
    // The card stays, so it can be shown again.
    return `${mark} için verilen onay kaydedilemedi: ${error.message}. Kullanıcıya söyle ve kartı yeniden göster: ${CARDS[kind].again(open)}`;
  }
}
