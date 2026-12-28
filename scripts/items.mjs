/** The commands of `aw` for work items: what they take and what they print. */
import { prepareCard } from './approval.mjs';
import { bullets, current, input, refuse, say, session, table } from './cli.mjs';
import { ROLES } from './config.mjs';
import { KINDS } from './documents.mjs';
import { cancel, finish, openPull, resume, start, wait } from './flow.mjs';
import { changeSession, readSession } from './project.mjs';
import { catchUp, changeWork, createWork, listWork, readStage, readWork, syncRuns } from './work.mjs';

export const USAGE = `  aw new [fix|chore|docs] <başlık>
                                 iş açar; isteğin özetini standart girdiden okur
  aw card <no> <requirements|design|small>
                                 belgeyi denetler, kayda yazar ve onay kartını hazırlar
  aw start <no> [dal]            onaylı işin dalını açar, onaylanan belgeleri commit eder
  aw pr <no> [başlık]            dalı gönderir, taslak PR'ı açar veya günceller; açıklamayı standart girdiden okur
  aw pr <no> ready               gereken roller bittiyse PR'ı incelemeye açar
  aw status [no]                 açık işleri veya bir işin aşamasını gösterir
  aw resume <no>                 işi bu oturuma alır ve kaldığı yeri hazırlar
  aw wait <no>                   Sıra GitHub'dan çıkana kadar bekler; Codex 15 dakikada başlamazsa veya yarım saat haber gelmezse bırakır
  aw usage <no>                  rollerin modelini, süresini ve token sayısını gösterir
  aw block <no> [neden]          işi durdurur; neden yazılmazsa sürdürür
  aw retry <no> <rol>            rolün deneme sayısını sıfırlar
  aw done <no>                   birleşen işi kapatır; özeti standart girdiden okur
  aw cancel <no>                 işten vazgeçer; açık PR'ı da kapatır`;

const numberOf = (text) => (/^#?[1-9]\d*$/.test(text ?? '') ? Number(text.replace('#', '')) : refuse(`İş numarası gerekli.\n${USAGE}`));

/** The number, if this session is on that item. The rules for its roles look at the item of the session. */
function own(project, text) {
  const number = numberOf(text);
  const known = readSession(project, session);
  return known && known.work !== number ? refuse(`Bu oturumun işi ${known.work ? `#${known.work}` : 'seçilmemiş'}. Önce: aw resume ${number}`) : number;
}

/** From now on this session works on the item. */
function select(project, number) {
  if (readSession(project, session)) changeSession(project, session, { work: number, small: undefined, card: undefined, shown: undefined });
}

const WAITS = { user: 'sen', orchestrator: 'orchestrator', github: 'GitHub' };
const describe = ({ number, title, url }, { stage, waitsFor, why, next, pull }) => [
  `#${number} ${title}: ${stage}`, why, ...(waitsFor ? [`Beklenen: ${WAITS[waitsFor]}`] : []), ...(next ? [`Sıradaki adım: ${next}`] : []), `Kayıt: ${url}`, ...(pull ? [`PR: ${pull.url}`] : []),
];

/** Does something for every entry, a few at a time, so that GitHub does not see a flood. */
async function each(entries, action) {
  const done = [];
  for (let i = 0; i < entries.length; i += 4) done.push(...await Promise.all(entries.slice(i, i + 4).map(action)));
  return done;
}

/** What to do when waiting brought nothing. */
export const afterWaiting = (number, { stage, waitsFor, noReview }) => {
  if (stage === 'REVIEWING' && noReview) return `Codex 15 dakikadır son commit'i incelemiyor. Onun için PR'a \`@codex review\` yazılmadıysa bir kez yaz ve yeniden bekle. Yazıldıysa dur: aw block ${number} Codex incelemesi gelmiyor`;
  if (stage === 'REVIEWING') return `Codex yarım saattir inceliyor, sonuç gelmedi. Bir kez daha bekle, yine gelmezse dur: aw block ${number} Codex incelemesi bitmiyor`;
  if (stage === 'READY_TO_MERGE' && waitsFor === 'github') return 'Koşullar tamam, ama kapı yarım saattir birleştirmedi. Actions sayfasındaki kapı çalışmasının günlüğüne bak ve nedeni kullanıcıya göster.';
  return waitsFor === 'github' ? 'Yarım saattir değişen bir şey yok. Actions sayfasında takılan bir çalışma varsa kullanıcıya göster, yoksa yeniden bekle.' : null;
};

const amount = (number) => (number ?? 'bilinmiyor').toLocaleString('tr');

export const commands = {
  async new([first, ...rest]) {
    const typed = ['feature', 'fix', 'chore', 'docs'].includes(first) && rest.length > 0;
    const title = (typed ? rest : [first, ...rest]).join(' ').trim();
    if (!title) refuse(USAGE);
    const project = current();
    const request = await input() || refuse('İsteğin özeti boş. Onu standart girdiden ver.');
    const { number, url, found } = await createWork(project, { type: typed ? first : 'feature', title, request });
    select(project, number);
    say(found ? `Bu başlıkla açık bir iş zaten var, yenisi açılmadı: #${number}` : `İş açıldı: #${number}`, url, `Sıradaki adım: aw status ${number}`);
  },

  async card([no, kind]) {
    const project = current();
    const number = own(project, no);
    if (!Object.hasOwn(KINDS, kind ?? '')) refuse(USAGE);
    if (!readSession(project, session)) refuse('Onay kartı yalnızca açık bir Claude Code oturumunda gösterilir.');
    const card = await prepareCard(project, session, number, kind);
    if (!card) return say(`#${number} için bu metin zaten onaylı. Sıradaki adım: aw status ${number}`);
    return say('Kart hazır. AskUserQuestion aracını tam olarak bununla çağır:', JSON.stringify({ questions: [card] }, null, 2));
  },

  async start([no, branch]) {
    const project = current();
    const number = own(project, no);
    const name = await start(project, number, branch);
    say(`${name} dalı hazır. Onaylanan belgeler commit edildi ve gönderildi.`, `Sıradaki adım: aw status ${number}`);
  },

  async pr([no, ...rest]) {
    const project = current();
    const number = own(project, no);
    const ready = rest.length === 1 && rest[0] === 'ready';
    const pull = await openPull(project, number, { title: ready ? undefined : rest.join(' '), text: await input(), ready });
    say(`PR #${pull.number} ${ready ? 'incelemeye açık' : pull.found ? 'güncel' : 'taslak olarak açıldı'}: ${pull.url}`, `Sıradaki adım: aw status ${number}`);
  },

  async status([no]) {
    const project = current();
    if (no) {
      const work = await catchUp(project, await readWork(project, numberOf(no)));
      return say(describe(work, await readStage(project, work)));
    }
    const works = await listWork(project);
    if (works.length === 0) return say('Açık iş yok.');
    const rows = await each(works, async (found) => {
      const work = await catchUp(project, found);
      const { stage, waitsFor, why } = await readStage(project, work);
      return [`#${work.number} ${work.title.replaceAll('|', '\\|')}`, stage, WAITS[waitsFor], why];
    });
    return say(table(['İş', 'Aşama', 'Beklenen', 'Neden'], rows));
  },

  async resume([no, option]) {
    const project = current();
    const number = numberOf(no);
    const { work, notes } = await resume(project, session, number, { takeover: option === '--takeover' });
    select(project, number);
    say(describe(work, await readStage(project, work)), ...(notes.length ? ['', bullets(notes)] : []), '', 'İstek:', work.record.request ?? 'okunamadı');
  },

  async wait([no]) {
    const project = current();
    const number = numberOf(no);
    const read = async () => catchUp(project, await readWork(project, number));
    const stage = await wait(async () => readStage(project, await read()));
    say(describe(await read(), stage), afterWaiting(number, stage) ?? []);
  },

  async usage([no]) {
    const { number, title, record } = await syncRuns(current(), numberOf(no));
    const { runs } = record.state;
    if (runs.length === 0) return say(`#${number} için henüz hiçbir rol çalışmadı.`);
    const rows = runs.map(({ role, model, effort, minutes, failed, tokens, env }) => [role, model ?? 'bilinmiyor', effort ?? 'bilinmiyor', env === 'cloud' ? 'bulut' : 'bilgisayar', minutes === null ? 'bitmedi' : `${minutes} dakika${failed ? ', başarısız' : ''}`, ...['in', 'cached', 'out'].map((key) => amount(tokens?.[key]))]);
    const read = runs.filter(({ tokens }) => tokens);
    const total = ['in', 'cached', 'out'].map((key) => amount(read.reduce((sum, { tokens }) => sum + tokens[key], 0)));
    return say(`#${number} ${title}`, '', table(['Rol', 'Model', 'Efor', 'Yer', 'Süre', 'Girdi', 'Önbellekten', 'Çıktı'], rows), '',
      `Okunabilen toplam token: girdi ${total[0]}, önbellekten ${total[1]}, çıktı ${total[2]}.${read.length < runs.length ? ` ${runs.length - read.length} çalışmanınki bilinmiyor.` : ''} Ana oturumun ve GitHub'daki Codex incelemesinin kullanımı buna dahil değil.`);
  },

  async block([no, ...rest]) {
    const number = numberOf(no);
    const reason = rest.join(' ').trim();
    await changeWork(current(), number, (record) => ({ ...record, state: { ...record.state, blocked: reason ? reason.replace(/([^.!?])$/, '$1.') : null } }));
    say(reason ? `#${number} durduruldu. Sürdürmek için: aw block ${number}` : `#${number} sürüyor. Sıradaki adım: aw status ${number}`);
  },

  async retry([no, role]) {
    const number = numberOf(no);
    if (!ROLES.slice(1).includes(role)) refuse(`Rol gerekli: ${ROLES.slice(1).join(', ')}`);
    await changeWork(current(), number, (record) => ({ ...record, state: { ...record.state, retried: { ...record.state.retried, [role]: Date.now() } } }));
    say(`${role} #${number} işinde yeniden denenebilir. Sıradaki adım: aw status ${number}`);
  },

  async done([no]) {
    const number = numberOf(no);
    await finish(current(), number, await input());
    say(`#${number} tamamlandı ve kapatıldı.`);
  },

  async cancel([no]) {
    const number = numberOf(no);
    const { branch, pull } = await cancel(current(), number);
    say(`#${number} iptal edildi.`, ...(pull ? [`PR #${pull} kapatıldı.`] : []), ...(branch ? [`${branch} dalı duruyor.`] : []));
  },
};
