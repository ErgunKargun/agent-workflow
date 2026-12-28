/** The commands of `aw` for work no item stands behind: the portfolio and refactoring. */
import { activity } from './agents.mjs';
import { current, input, refuse, say, session, WAITS } from './cli.mjs';
import { wait } from './flow.mjs';
import { preparePortfolio, sendPortfolio, skipPortfolio } from './portfolio.mjs';
import { readRefactor, sendRefactor, startRefactor } from './refactor.mjs';

export const USAGE = `  aw portfolio                   çıkan sürüm için portföy sitesinin kopyasını hazırlar veya kaldığı yerden açar
  aw portfolio send              kopyayı derler, dener, gönderir ve PR'ını açar; açıklamayı standart girdiden okur
  aw portfolio skip <neden>      son sürümü portföyde göstermez; açık portföy PR'ını kapatır
  aw refactor                    refactor rolünün ve açık PR'ının durumunu gösterir
  aw refactor start [dal] [--scheduled]
                                 rol açıksa yeni bir dal açar, bitmemiş refactor varsa onun dalına geçer; --scheduled,
                                 ayarda zamanlama yoksa ve PR başkasını bekliyorsa hiçbir şey yapmaz
  aw refactor pr <başlık>        dalı gönderir, PR'ı incelemeye açar veya günceller; açıklamayı standart girdiden okur
  aw refactor wait               refactor PR'ı için GitHub'ı bekler; Codex 15 dakikada başlamazsa veya yarım saat haber gelmezse bırakır`;

/** Where the refactoring stands, for the user. */
/** What to do when waiting for the pull request of a refactoring brought nothing. */
export const afterWaiting = ({ waitsFor, noReview }) => {
  if (waitsFor !== 'github') return null;
  return noReview
    ? 'Codex 15 dakikadır son commit\'i incelemiyor. Onun için PR\'a `@codex review` yazılmadıysa bir kez yaz ve yeniden bekle. Yazıldıysa dur ve kullanıcıya söyle.'
    : 'Yarım saattir sonuç gelmedi. Bir kez daha bekle, yine gelmezse dur ve kullanıcıya söyle.';
};

const describe = ({ pull, waitsFor, why, next }) => [...(pull ? [`Refactor PR'ı #${pull.number} ${pull.title}: ${pull.url}`] : []), why, ...(waitsFor ? [`Beklenen: ${WAITS[waitsFor]}`] : []), `Sıradaki adım: ${next}`];

export const commands = {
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

  async refactor([action, ...rest]) {
    const project = current(action === 'start');
    const settings = project.config.agents.refactor;
    if (action === 'start') {
      const [name, ...more] = rest.filter((arg) => arg !== '--scheduled');
      if (more.length || name?.startsWith('-')) refuse(USAGE);
      const { branch, goesOn, pull, why } = await startRefactor(project, session, { name, scheduled: rest.includes('--scheduled') });
      return say(
        pull ? `Son refactor PR'ı bitmediği için yenisi başlamadı, onun dalına geçildi: ${branch}` : goesOn ? `Yarıda kalan refactor sürüyor: ${branch}` : `${branch} dalı hazır.`, ...(pull ? [`PR #${pull.number}: ${pull.url}`, why] : []),
        `Sıradaki adım: refactor rolünü başlat. Bitince: aw refactor pr${pull ? '' : ' <başlık>'}`,
      );
    }
    if (action === 'pr') {
      const { number, url } = await sendRefactor(project, session, { title: rest.join(' ').trim(), text: await input() });
      return say(`Refactor PR'ı #${number} incelemeye açık: ${url}`, 'Sonucunu beklemek için: aw refactor wait');
    }
    if (action === 'wait') {
      const state = await wait(() => readRefactor(project));
      return say(describe(state), afterWaiting(state) ?? []);
    }
    if (action) refuse(USAGE);
    const state = await readRefactor(project);
    const off = 'refactor rolü kapalı. Kullanıcı isterse açılır: aw config set agents.refactor.enabled true';
    return say(settings.enabled ? `refactor rolü: ${activity(settings)}` : off, ...(settings.enabled || state.pull ? describe(state) : [state.why]));
  },
};
