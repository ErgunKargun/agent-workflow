/** The commands of `aw` for work items: what they take and what they print. */
import { listRecords } from './after.mjs';
import { ITEM_CARDS, prepareCard } from './cards.mjs';
import { bullets, current, input, refuse, say, session, table } from './cli.mjs';
import { defaults, ROLES } from './config.mjs';
import { cancel, commitDocs, finish, openPull, resume, start, wait } from './flow.mjs';
import { locate } from './git.mjs';
import { fileOn, hubOf, together } from './github.mjs';
import { checkPages, pagesOf } from './pages.mjs';
import { openUpdate, preparePortfolio, sendPortfolio, skipPortfolio } from './portfolio.mjs';
import { changeSession, readProject, readSession } from './project.mjs';
import { nextVersion, notesOf, readRelease, releaseProblems } from './release.mjs';
import { complain, fix, owe, test } from './repair.mjs';
import { changeWork, createWork, listWork, readStage, readWork, syncRuns } from './work.mjs';

export const USAGE = `  aw new [fix|chore|docs] <başlık>
                                 iş açar; isteğin özetini standart girdiden okur
  aw card <no> <requirements|design|small|manual>
                                 belgeyi denetler, kayda yazar ve onay kartını hazırlar; manual, birleşen işte
                                 yalnızca kullanıcının bakabileceği kriterleri sorar
  aw start <no> [dal]            onaylı işin dalını açar, onaylanan belgeleri commit eder
  aw docs [no]                   doküman sayfalarını denetler; iş numarası yazılırsa, denetim temizse commit eder
  aw pr <no> [başlık]            dalı gönderir, taslak PR'ı açar veya günceller; açıklamayı standart girdiden okur
  aw pr <no> ready               gereken roller bittiyse PR'ı incelemeye açar
  aw status [no]                 açık işleri veya bir işin aşamasını gösterir
  aw resume <no>                 işi bu oturuma alır ve kaldığı yeri hazırlar
  aw release [sürüm]             sürümün içindekileri ve engelleri gösterir; sürüm yazılırsa kartını hazırlar
  aw portfolio                   çıkan sürüm için portföy sitesinin kopyasını hazırlar veya kaldığı yerden açar
  aw portfolio send              kopyayı derler, dener, gönderir ve PR'ını açar; açıklamayı standart girdiden okur
  aw portfolio skip <neden>      son sürümü portföyde göstermez; açık portföy PR'ını kapatır
  aw wait <no>                   Sıra GitHub'dan çıkana kadar bekler; yarım saat haber gelmezse bırakır
  aw test                        birleştirmeden sonraki testleri varsayılan dalda yeniden başlatır
  aw fix <no> <kayıt> [dal]      birleşen işte bulunan hatayı veya eksik dokümanı düzeltecek dalı açar
  aw debt <no> <neden>           şimdi yazılamayan dokümanı kayda geçirir; kayıt açıkken sürüm çıkmaz
  aw defect <no> <başlık>        birleşen işte elle bulunan hatayı kayda geçirir; açıklamayı standart girdiden okur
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
  if (readSession(project, session)) changeSession(project, session, { work: number, small: undefined, card: undefined, shown: undefined, portfolio: undefined });
}

/** Prints a card for the main session. Returns false when there is nothing to ask. */
async function offer(project, kind, wanted) {
  if (!readSession(project, session)) refuse('Onay kartı yalnızca açık bir Claude Code oturumunda gösterilir.');
  const card = await prepareCard(project, session, kind, wanted);
  if (card) say('Kart hazır. AskUserQuestion aracını tam olarak bununla çağır:', JSON.stringify({ questions: [card] }, null, 2));
  return Boolean(card);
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

/** What to do when half an hour of waiting brought nothing. */
export const afterWaiting = (number, { stage, waitsFor }) => {
  if (stage === 'REVIEWING') return `Yarım saattir sonuç gelmedi. Son commit için PR'a \`@codex review\` yazılmadıysa bir kez yaz ve yeniden bekle. Yazıldıysa dur: aw block ${number} Codex incelemesi gelmiyor`;
  if (stage === 'MERGED' && waitsFor === 'github') return `Yarım saattir test başlamadı. Başlat ve yeniden bekle: aw test, sonra aw wait ${number}`;
  if (stage === 'READY_TO_MERGE' && waitsFor === 'github') return 'Koşullar tamam, ama kapı yarım saattir birleştirmedi. Actions sayfasındaki kapı çalışmasının günlüğüne bak ve nedeni kullanıcıya göster.';
  if (stage === 'PORTFOLIO_UPDATING' && waitsFor === 'github') return 'Yarım saattir sonuç gelmedi. Portföy PR\'ına `@codex review` yazılmadıysa bir kez yaz ve yeniden bekle. Yazıldıysa kullanıcıya söyle; sürüm bundan etkilenmez.';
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
    if (!ITEM_CARDS.includes(kind)) refuse(USAGE);
    if (!await offer(project, kind, { number })) say(`#${number} için ${kind === 'manual' ? 'elle bakılacak bir kriter kalmadı' : 'bu metin zaten onaylı'}. Sıradaki adım: aw status ${number}`);
  },

  async start([no, branch]) {
    const project = current();
    const number = own(project, no);
    const name = await start(project, number, branch);
    say(`${name} dalı hazır. Onaylanan belgeler commit edildi ve gönderildi.`, `Sıradaki adım: aw status ${number}`);
  },

  async docs([no]) {
    if (no) {
      const project = current();
      const number = own(project, no);
      const { files, problems } = await commitDocs(project, number);
      if (problems.length) refuse(`Hiçbir doküman commit edilmedi, önce bunlar düzelmeli:\n${bullets(problems)}`);
      return say(files.length ? [`Denetimden geçti ve commit edildi: ${files.join(', ')}`, `Göndermek için: aw pr ${number}`] : 'Commit edilmemiş doküman yok. Sayfalar denetimden geçti.');
    }
    // This one also runs where no roles are set up, such as in the checks of this repository.
    const { root } = locate(process.cwd()) ?? refuse('Bu klasör bir Git deposu değil.');
    const { config } = readProject({ dir: root, session }) ?? {};
    const paths = pagesOf(root, (config ?? defaults).agents.documentation.write);
    const { site, problems } = await checkPages(root, paths);
    if (problems.length) refuse(`Dokümanda sorun var:\n${bullets(problems)}`);
    return say(`${site === null ? 'Mintlify sitesi yok.' : `${site || 'Kök'} klasöründeki Mintlify sitesi denetimden geçti.`} Diğer Markdown dosyalarında kırık bağlantı yok.`);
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
      const work = await readWork(project, numberOf(no));
      return say(describe(work, await readStage(project, work)));
    }
    const hub = hubOf(project);
    const [works, records, update] = await together([listWork(project), listRecords(hub), openUpdate(project)]);
    const rows = await each(works, async (work) => {
      const { stage, waitsFor, why } = await readStage(project, work);
      return [`#${work.number} ${work.title.replaceAll('|', '\\|')}`, stage, WAITS[waitsFor], why];
    });
    say(works.length ? table(['İş', 'Aşama', 'Beklenen', 'Neden'], rows) : 'Açık iş yok.');
    const loose = records.filter(({ item }) => !works.some(({ number }) => number === item));
    if (loose.length) say('', 'Sürümü durduran ve açık bir işe bağlı olmayan kayıtlar. Her biri için: aw new fix <başlık>', bullets(loose.map(({ number, title, url }) => `#${number} ${title}: ${url}`)));
    if (update && !rows.some(([, stage]) => stage === 'PORTFOLIO_UPDATING')) say('', `Portföy güncellemesi yarım: #${update.number} (${update.release ?? 'sürümü okunamıyor'}). Sürdürmek için: aw portfolio`);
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
    const stage = await wait(project, number);
    say(describe(await readWork(project, number), stage), afterWaiting(number, stage) ?? []);
  },

  async test() {
    const url = await test(current());
    say(`Testler varsayılan dalda başlatıldı${url ? `: ${url}` : '.'}`, 'Bir işle sonucunu beklemek için: aw wait <no>');
  },

  async fix([no, issue, branch]) {
    const project = current();
    const number = own(project, no);
    const record = numberOf(issue);
    const name = await fix(project, number, record, branch);
    say(`${name} dalı hazır. #${record} kaydını düzeltecek işler bu dalda yapılır, yeni onay gerekmez.`, `Sıradaki adım: aw status ${number}`);
  },

  async debt([no, ...rest]) {
    const number = numberOf(no);
    const { number: record, url, found } = await owe(current(), number, rest.join(' ').trim() || refuse('Dokümanın neden şimdi yazılamadığı gerekli: aw debt <no> <neden>'));
    say(found ? `#${number} için açık bir kayıt zaten var: #${record}` : `Eksik doküman kaydı açıldı: #${record}`, url, `Sıradaki adım: aw status ${number}`);
  },

  async defect([no, ...rest]) {
    const number = numberOf(no);
    const title = rest.join(' ').trim() || refuse(USAGE);
    const { number: record, url, found } = await complain(current(), number, title, await input() || refuse('Ne yapıldığını, ne beklendiğini ve ne olduğunu standart girdiden ver.'));
    say(found ? `Bu başlıkla açık bir hata kaydı zaten var: #${record}` : `Hata kaydı açıldı: #${record}`, url, `Sıradaki adım: aw fix ${number} ${record}`);
  },

  async release([version]) {
    const project = current();
    if (version) return offer(project, 'release', { version });
    const hub = hubOf(project);
    const facts = await readRelease(hub, project.defaultBranch);
    const { last, commit, items } = facts;
    const next = nextVersion(facts);
    const problems = releaseProblems(facts, { version: next ?? '' }, project.rules);
    const notes = notesOf(await fileOn(hub, 'CHANGELOG.md', commit), next ?? '');
    return say(
      `Son sürüm: ${last?.tag ?? 'yok'}. Sıradaki için öneri: ${next ?? 'yok, numarayı kullanıcı seçer'}. Bozucu bir değişiklik varsa ilk sayı artar; son kararı kullanıcı verir.`, '',
      items.length ? `İçindeki işler:\n${bullets(items.map(({ number, title, pull }) => `#${number} ${title} (PR #${pull})`))}` : 'Birleşmiş ve sürüm bekleyen iş yok.', '',
      ...(problems.length ? [`Önce bunlar bitmeli:\n${bullets(problems)}`] : [`Engel yok. Kartı hazırla: aw release ${next}`]), '',
      notes ? `Sürüm notu (CHANGELOG.md), GitHub'ın PR listesiyle birlikte:\n\n${notes}` : 'CHANGELOG.md bu sürüm için bir şey yazmıyor; not olarak yalnızca GitHub\'ın PR listesi çıkar.',
    );
  },

  async portfolio([action, ...rest]) {
    const project = current();
    if (action === 'send' && rest.length === 0) {
      const { number, url, files, checked } = await sendPortfolio(project, session, await input());
      return say(
        `Portföy PR'ı #${number} incelemeye açık: ${url}`, `Değişen dosyalar: ${files.join(', ')}`,
        checked.length ? `Geçen denetimler: ${checked.join(', ')}` : 'Sitenin package.json dosyası yok, bu yüzden derlenmedi ve denenmedi. Kullanıcıya söyle.', 'Sonucunu bir işle beklemek için: aw wait <no>',
      );
    }
    if (action === 'skip') {
      const { tag, record, pull, unread } = await skipPortfolio(project, session, rest.join(' ').trim() || refuse('Neden gerekli: aw portfolio skip <neden>'));
      return say(`${tag} portföyde gösterilmeyecek. Neden #${record} kaydında.`, ...(pull ? [`Portföy PR'ı #${pull} kapatıldı.`] : []), ...(unread ? ['Portföy deposu okunamadı. Orada açık bir PR kaldıysa kullanıcı kapatır.'] : []));
    }
    if (action) refuse(USAGE);
    const { record, release, branch, folder, conflicts, known } = await preparePortfolio(project, session);
    return say(
      `${release.tag} için portföy kaydı: #${record.number} ${record.url}`, `Sitenin kopyası: ${folder} (${branch} dalı)`,
      known.length ? `Sitede bu projeyi anan dosyalar: ${known.join(', ')}` : 'Sitede bu projenin adresi geçmiyor, proje orada henüz yok görünüyor.',
      ...(conflicts.length ? [`Site bu arada aynı yerlerde değişti. Coder önce şu dosyalardaki çakışmaları çözer: ${conflicts.join(', ')}`] : []),
      `Çıkan sürümün dosyaları: git show ${release.commit}:<dosya>. Sürüm notu: ${release.url}`,
      'Sıradaki adım: coder rolünü başlat. Görevinde ne yazacağını agent-workflow:release becerisi söyler. Bitince: aw portfolio send',
    );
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
