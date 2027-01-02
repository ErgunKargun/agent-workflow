/**
 * What the user reads and answers directly. Everything else this program writes is English, because the main session explains it to the user.
 * Nobody stands between the user and these texts, so they are in the language the user speaks.
 */

/** The answer that approves a card. No other answer does. */
export const APPROVE = 'Onayla';
/** Words that make an option look like an approval. */
export const APPROVING = /onayl|approv/i;

const options = (yes, other, no) => [{ label: APPROVE, description: yes }, { label: other, description: no }];
const amount = (number, name) => (number ? `${number} ${name}` : `${name} yok`);
const shorten = (texts) => [...texts.slice(0, 10), ...(texts.length > 10 ? [`ve ${texts.length - 10} tane daha`] : [])];

/** The card about one or both documents of an item. `counts` says what stands in the requirements, `design` is null when it is not asked for. */
export function documentQuestion(kind, { number, title, url, counts, design }) {
  const wanted = [[counts.requirements, 'gereksinim'], [counts.criteria, 'kabul kriteri'], [counts.assumptions, 'varsayım'], [counts.risks, 'risk'], [counts.questions, 'açık soru']].map((entry) => amount(...entry)).join(', ');
  const planned = design && `${amount(design.tasks, 'görev')}, risk ${design.risk === 'high' ? 'yüksek' : 'normal'}, doküman ${design.docs === 'yes' ? 'güncellenecek' : 'etkilenmiyor'}`;
  const { header, ask, facts, next } = {
    requirements: { header: 'Gereksinim', ask: 'gereksinimleri onaylıyor musun?', facts: `${wanted}.`, next: 'Tasarıma başlanır.' },
    design: { header: 'Tasarım', ask: 'tasarımı onaylıyor musun?', facts: `${planned}.`, next: 'Dal açılır ve kodlama başlar.' },
    small: {
      header: 'Küçük iş', ask: 'küçük iş olarak gereksinimi ve tasarımı birlikte onaylıyor musun?', next: 'Dal açılır ve kodlama başlar.',
      facts: `${wanted}, ${planned}. Ayrı analyst, designer ve tester çalışmaz, testleri coder yazar. CI, Codex incelemesi ve birleştirme koşulları değişmez.`,
    },
  }[kind];
  return {
    question: `#${number} "${title}": ${ask} ${facts} Tam metin: ${url}`, header, multiSelect: false,
    options: options(`${next} Metin sonradan değişirse yeni kart gelir.`, 'Değişiklik istiyorum', 'Neyin değişeceğini yazarsın, hiçbir şey başlamaz.'),
  };
}

/** The card about the criteria that only the user can check. */
export const manualQuestion = ({ number, title, url, criteria }) => ({
  question: `#${number} "${title}": birleşen hâli denedin mi, bunlar doğru çalışıyor mu? ${shorten(criteria.map(({ id, text }) => `${id}: ${text}`)).join(' ')} Tam metin: ${url}`, header: 'Elle kontrol', multiSelect: false,
  options: options('Bu kriterler karşılandı sayılır.', 'Sorun var', 'Ne gördüğünü yazarsın, hata kaydı açılır.'),
});

/** The card about a release. `production` says whether GitHub will ask as well, `url` shows the changes. */
export const releaseQuestion = ({ version, items, production, url }) => ({
  question: `v${version} sürümü çıksın mı? ${items.length ? `İçinde: ${shorten(items.map(({ number, title }) => `#${number} "${title}"`)).join(', ')}.` : 'İçinde iş kaydı olan bir değişiklik yok.'} Son commit'in testleri geçti, açık hata ve eksik doküman yok. ${production ? 'Production yayını için GitHub ayrıca onayını ister. ' : ''}Değişiklikler: ${url}`,
  header: 'Sürüm', multiSelect: false,
  options: options('Etiket ve GitHub sürümü oluşur. Geri alınmaz, düzeltme yeni bir sürümle gelir.', 'Şimdi değil', 'Hiçbir şey yayınlanmaz.'),
});

/** The card as a message, for a program in which nobody can click an answer. */
export const typedCard = ({ header, question, options: [yes, no] }, phrase) => [
  `**${header}** ${question}`, '', `Onaylamak için tam olarak şunu yaz: ${phrase}`, yes.description, '', `${no.label}: ${no.description}`,
].join('\n');
/** What the user is asked before a command that needs their yes, in the same form. `cwd` is given when it runs outside of the project's own folder. */
export const permissionQuestion = (reason, command, cwd) => ({ header: 'İzin', question: `${reason}${cwd ? ` Klasör: ${cwd}` : ''}\n\n\`\`\`\n${command}\n\`\`\``, options: options('Komut bir kez çalışır.', 'İstemiyorsan', 'Başka bir şey yaz, komut çalışmaz.') });

/** What the user is asked for a permission. */
export const PERMISSION = {
  card: 'Onay kartı',
  startRole: (role) => `${role} yalnızca sen isteyince çalışan bir rol. Başlatılsın mı?`,
  cancel: (number) => `#${number} işi iptal edilsin mi? Issue ve açık PR'ı kapanır.`,
  retry: (number, role) => `${role ? `#${number} işinde ${role}` : number} yeniden denensin mi? Deneme sınırı dolmuştu.`,
  takeOver: (number) => `#${number} işini bu oturum devralsın mı? Başka bir oturumda bir rol hâlâ çalışıyor olabilir.`,
  skipPortfolio: () => 'Son sürüm portföyde gösterilmesin mi? Açık portföy PR\'ı varsa kapanır.',
  keepSettings: () => 'Bu oturumun geçici ayarını kalıcı yapan PR açılsın mı?',
  choose: (roles, { program, model, effort }) => `Bu oturumda ${roles.join(', ')} şununla çalışsın mı? ${program}, ${model}, ${effort ? `efor ${effort}` : 'eforlar aynı kalır'}`,
  changeSettings: (settings) => `Bu oturumun ayarı değişsin mi? ${settings}`,
  createRepository: (name, isPublic) => `${name} adıyla ${isPublic ? 'HERKESE AÇIK' : 'özel'} bir GitHub deposu açılsın mı?`,
  closeIssue: (command) => `Issue kapatılsın mı? ${command}`,
};

/** The warning at the start of a session whose settings are wrong. */
export const settingsWarning = (errors) => `agent-workflow: ayar hatalı, hiçbir rol başlamaz.\n${errors.join('\n')}`;
