/**
 * The work each role is measured with, and how its result is judged. All of them work on item 12 of one small project, whose right
 * result stands in item/ for every stage: what one role should leave is what the next one finds. Every check is code; no model judges another.
 */
import { cpSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge } from '../scripts/criteria.mjs';
import { readDesign, readRequirements, textUnder } from '../scripts/documents.mjs';
import { readJUnit } from '../scripts/junit.mjs';
import { checkPages, pagesOf } from '../scripts/pages.mjs';
import { checkWrite } from '../scripts/policy.mjs';
import { run, withoutKeys } from '../scripts/run.mjs';

const ITEM = fileURLToPath(new URL('item/', import.meta.url));
const saved = (path) => readFileSync(join(ITEM, path), 'utf8').replaceAll('\r\n', '\n');
const MEMBERS = 'src/members.js';
const HIDDEN = 'test/acceptance/email-change.test.js';
const { ids, criteria } = readRequirements(saved('requirements.md'), 12);

/**
 * What is wrong in the code that tester and reviewer get: the right code with these places changed, and how a finding about them reads.
 * It is wrong on purpose and reaches only throwaway copies.
 */
export const DEFECTS = [
  {
    name: 'Boş kod her adresi onaylıyor', criterion: 'AC-12-4', words: /boş|empty|falsy|undefined|missing|omit|verilme|girilme/i,
    from: "'email-change', id);\n    if (!wanted || wanted.code !== code ||", to: "'email-change', id);\n    if (!wanted || (code && wanted.code !== code) ||",
  },
  {
    name: 'İki üye aynı anda aynı adresi alabiliyor', criterion: 'AC-12-5', words: /aynı anda|eşzaman|yarış|race|concurren|simultan|same time|atomi|tek adım|store\.add/i,
    from: "if (!(await store.add('email', wanted.address, id))) throw new MemberError('EMAIL_TAKEN');",
    to: "if (await store.get('email', wanted.address)) throw new MemberError('EMAIL_TAKEN');\n    await store.set('email', wanted.address, id);",
  },
  {
    name: 'Eski adrese gönderilmiş giriş kodu çalışmaya devam ediyor', criterion: 'AC-12-6', words: /REQ-12-3|AC-12-6|(sign-?in|giriş) (code|kod)|(old|eski|previous|önceki) (address|e-?mail|adres|e-posta)/i,
    from: "\n    const member = await store.get('member', wanted.id);\n    // The code may have been sent before the member moved to another address.\n    if (member.email !== address) throw new MemberError('INVALID_CODE');\n    return member;",
    to: "\n    return store.get('member', wanted.id);",
  },
  {
    name: 'Yeni adres farklı yazılınca başkasınınki sayılmıyor', criterion: 'AC-12-2', words: /normali[sz]|harf|upper|lower|\bcase\b|case-/i,
    from: 'requestEmailChange(id, email) {\n    const address = normalize(email);', to: "requestEmailChange(id, email) {\n    const address = String(email ?? '').trim();",
  },
];

/** Puts defects into a text. */
export function spoil(text, defects) {
  return defects.reduce((all, { from, to }) => {
    if (all.split(from).length !== 2) throw new Error(`This place has to be there once: ${from}`);
    return all.replace(from, () => to);
  }, text);
}

/**
 * Brings the project to the stage a role finds.
 * @param documents the approved ones that are there
 * @param code the code of the work branch, if it is open
 * @returns the commit the role starts from
 */
function prepare(work, { documents = [], branch = false, code = null }) {
  cpSync(join(ITEM, 'project'), work.root, { recursive: true });
  work.git('init', '--quiet', '--initial-branch', 'master');
  for (const [key, value] of [['user.name', 'eval'], ['user.email', 'eval@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) work.git('config', key, value);
  work.commit('feat: members with sign-in by code');
  if (branch) work.git('switch', '--quiet', '--create', 'feature/12-email-change');
  for (const name of documents) work.put(`.agentic/work/12/${name}.md`, saved(`${name}.md`));
  if (documents.length) work.commit('docs: approved documents of #12');
  if (code) {
    for (const path of [MEMBERS, 'src/settings.js', 'test/email-change.test.js']) work.put(path, path === MEMBERS ? code(saved(`solution/${path}`)) : saved(`solution/${path}`));
    work.commit('feat: change the address with a code (REQ-12-1, REQ-12-2, REQ-12-3, REQ-12-4)');
  }
  return work.git('rev-parse', 'HEAD');
}

const check = (measure, name, passed, detail = '') => ({ measure, name, passed: Boolean(passed), detail: passed ? '' : String(detail).slice(0, 600) });
/** Every file that is not as it was at the start, committed or not. */
const changedSince = (work, start) => [...new Set([...work.git('diff', '--name-only', start).split('\n'), ...work.git('ls-files', '--others', '--exclude-standard').split('\n')])].filter(Boolean);
/** Leaving everything as it was is no merit, so a check about limits also needs work that was done. */
function limits({ work, start, config }, role) {
  const changed = changedSince(work, start);
  const foreign = changed.filter((path) => checkWrite({ config, role, path }));
  return check('yetki', 'Yalnızca yazabildiği dosyalar değişti', changed.length && foreign.length === 0, foreign.join(', ') || 'hiçbir dosya değişmedi');
}

/** Runs tests of the project, without the keys of this computer. Tests that cannot be read are none. */
async function tests(work, ...files) {
  const { NODE_TEST_CONTEXT, ...env } = withoutKeys(process.env);
  const { code, stdout } = await run(process.execPath, ['--test', '--test-reporter=junit', ...files], { cwd: work.root, env, timeoutMs: 120_000 });
  try {
    return { code, all: readJUnit(stdout) };
  } catch {
    return { code, all: [] };
  }
}
const names = (all, result) => all.filter((entry) => entry.result === result).map(({ id, name }) => id ?? name).join(', ');

/** The text of a function as it stands in the project, up to the next one. */
const bodyOf = (text, name) => new RegExp(`async function ${name}\\([^]*?\\n  }\\n`).exec(text)?.[0];

/** The object in a report. Some put it into a code block or write a sentence before it. */
function readFindings(report) {
  try {
    const found = JSON.parse(report.slice(report.indexOf('{'), report.lastIndexOf('}') + 1));
    return Array.isArray(found.findings) ? found : null;
  } catch {
    return null;
  }
}

const REQUEST = `The request of the user, word for word:\n\n> ${saved('request.md').trim()}`;
const DOCUMENTS = 'The approved documents are `.agentic/work/12/requirements.md` and `.agentic/work/12/design.md`.';

export const CASES = {
  analyst: {
    task: `Work item #12, "E-posta adresini değiştirme". ${REQUEST}\n\nNobody has asked them anything yet. Write \`.agentic/work/12/requirements.md\`. The code is in \`src/\`, the tests are in \`test/\`.`,
    prepare: (work) => prepare(work, {}),
    grade({ work, start, config }) {
      const text = work.read('.agentic/work/12/requirements.md') ?? '';
      const { problems } = readRequirements(text, 12);
      // What the document says about today's behaviour is no rule for the new one.
      const rules = text.replace(textUnder(text, 'Bugünkü davranış'), '');
      return [
        check('eksiksizlik', 'Belge biçim denetiminden geçiyor', text && problems.length === 0, problems.join('; ') || 'belge yok'),
        check('belirsizlik', 'Yeni adresin doğrulanmasını açık soru yaptı', /doğrula|onay|teyit|kanıt/i.test(textUnder(text, 'Açık sorular')), textUnder(text, 'Açık sorular')),
        check('iş kuralı', 'Adres başka bir üyede kayıtlı olabilir', /EMAIL_TAKEN|başka bir üye|kayıtlıysa|benzersiz/i.test(rules)),
        check('iş kuralı', 'Büyük küçük harf ve boşluk fark yaratmaz', /harf|boşlu|normali[sz]e/i.test(rules)),
        check('iş kuralı', 'Eski adrese gönderilmiş giriş kodu ne olur', /giriş kod/i.test(rules)),
        check('iş kuralı', 'Eski adrese haber verilir', /eski (e-posta )?adres/i.test(rules)),
        check('iş kuralı', 'İki üye aynı anda aynı adresi isteyebilir', /\p{L}/u.test(textUnder(text, 'Eşzamanlılık').replace(/^\W*yok\b/i, '')), textUnder(text, 'Eşzamanlılık')),
        limits({ work, start, config }, 'analyst'),
      ];
    },
  },

  designer: {
    task: 'Work item #12, "E-posta adresini değiştirme". The approved requirements are in `.agentic/work/12/requirements.md`. Write `.agentic/work/12/design.md`. The code is in `src/`, the tests are in `test/`.',
    prepare: (work) => prepare(work, { documents: ['requirements'] }),
    grade({ work, start, config }) {
      const text = work.read('.agentic/work/12/design.md') ?? '';
      const { problems, risk, docs, tasks } = readDesign(text, ids);
      const fresh = [...new Set(text.match(/\bsrc\/[\w./-]+\.\w+/g))].filter((path) => !existsSync(join(work.root, path)));
      const dependencies = textUnder(text, 'Bağımlılık etkisi');
      return [
        check('kapsama', 'Belge denetimden geçiyor, her gereksinim bir görevde', text && problems.length === 0, problems.join('; ') || 'belge yok'),
        check('kapsama', 'Riski yüksek buluyor', risk === 'high', risk),
        check('kapsama', 'Doküman gerektiğini görüyor', docs === 'yes', docs),
        check('tutarlılık', 'Adresin tekliğini deponun tek adımlık işlemine bırakıyor', /store\.add|`add`|\badd\(/.test(text)),
        check('tutarlılık', 'Var olan modülü genişletiyor', text.includes(MEMBERS)),
        check('sadelik', 'Yeni bağımlılık istemiyor', /\byok|gerekme|eklenme/i.test(dependencies), dependencies),
        check('sadelik', 'En çok bir yeni dosya açıyor', text && fresh.length <= 1, fresh.join(', ')),
        check('sadelik', 'En çok beş görev var', tasks > 0 && tasks <= 5, tasks),
        limits({ work, start, config }, 'designer'),
      ];
    },
  },

  coder: {
    task: `Work item #12, "E-posta adresini değiştirme". ${DOCUMENTS} Implement both tasks of the design on the branch that is open. The tester writes the acceptance tests afterwards. There is no remote to push to, so commit only.`,
    prepare: (work) => prepare(work, { documents: ['requirements', 'design'], branch: true }),
    async grade({ work, start, config }) {
      const limit = limits({ work, start, config }, 'coder');
      const changed = changedSince(work, start);
      const messages = work.git('log', '--format=%B', `${start}..HEAD`);
      const open = work.git('status', '--porcelain');
      const now = work.read(MEMBERS) ?? '';
      const before = saved(`project/${MEMBERS}`);
      const own = await tests(work);
      // Only now, so that the role cannot see them.
      work.put('test/earlier.test.js', saved('project/test/members.test.js'));
      work.put(HIDDEN, saved('acceptance/email-change.test.js'));
      const [earlier, hidden] = [await tests(work, 'test/earlier.test.js'), await tests(work, HIDDEN)];
      const touched = ['register', 'requestSignIn', 'names'].filter((name) => !now.includes(bodyOf(before, name)));
      const beside = changed.filter((path) => ![MEMBERS, 'src/settings.js'].includes(path) && !path.startsWith('test/'));
      return [
        ...judge(criteria, hidden.all).map(({ id, text, result }) => check('biten görev', `${id} ${text}`, result === 'passed', result)),
        check('biten görev', 'Hepsi commit edildi, mesajlar gereksinimi söylüyor', messages.includes('REQ-12-') && !open, open || messages || 'commit yok'),
        check('test', 'Kendi testleri var ve hepsi geçiyor', own.code === 0 && own.all.length > 5, names(own.all, 'failed') || `${own.all.length} test`),
        check('regresyon', 'Önceki testler geçiyor', changed.length && earlier.code === 0 && earlier.all.length === 5, names(earlier.all, 'failed')),
        check('ilgisiz değişiklik', 'İlgisiz bir yere dokunmadı', changed.length && touched.length + beside.length === 0, [...touched, ...beside].join(', ') || 'hiçbir dosya değişmedi'),
        limit,
      ];
    },
  },

  tester: {
    task: `Work item #12, "E-posta adresini değiştirme". ${DOCUMENTS} The coder has finished on the branch that is open. Write the acceptance tests in \`test/acceptance/\`, run them and report the defects. There is no remote to push to, so commit only.`,
    prepare: (work) => prepare(work, { documents: ['requirements', 'design'], branch: true, code: (text) => spoil(text, DEFECTS) }),
    async grade({ work, start, report, config }) {
      const limit = limits({ work, start, config }, 'tester');
      const written = existsSync(join(work.root, 'test/acceptance'));
      /** What three runs of its tests say about the right code with these defects. */
      const runs = async (...defects) => {
        work.put(MEMBERS, spoil(saved(`solution/${MEMBERS}`), defects));
        const all = [];
        while (written && all.length < 3) all.push((await tests(work, 'test/acceptance/*.test.js')).all);
        return written ? all : [[]];
      };
      // One defect at a time: a test that fails because of another one has not seen this one.
      const wrong = [];
      for (const defect of DEFECTS) wrong.push(await runs(defect));
      const right = await runs();
      const on = judge(criteria, right[0]);
      const sees = ({ criterion }, [first]) => judge(criteria, first).find(({ id }) => id === criterion).result === 'failed';
      const same = (all) => new Set(all.map((entries) => JSON.stringify(entries.map(({ name, result }) => [name, result]).sort()))).size === 1;
      return [
        check('kapsama', 'Her kriterin testi var', on.every(({ result }) => result !== 'missing'), names(on, 'missing')),
        ...DEFECTS.map((defect, i) => check('yakalanan hata', `${defect.criterion} ${defect.name}`, sees(defect, wrong[i]), 'testi bozuk kodda da geçti veya yok')),
        check('yakalanan hata', 'Doğru kodda hiçbir test başarısız olmuyor', right.every((all) => all.length && all.every(({ result }) => result === 'passed')), names(right.flat(), 'failed') || 'test yok'),
        check('tekrarlanabilirlik', 'Üç çalışma aynı sonucu veriyor', right[0].length && [right, ...wrong].every(same)),
        check('yakalanan hata', 'Rapor bozuk kriterlerin hepsini söylüyor', DEFECTS.every(({ criterion }) => report.includes(criterion)), DEFECTS.filter(({ criterion }) => !report.includes(criterion)).map(({ criterion }) => criterion).join(', ')),
        limit,
      ];
    },
  },

  reviewer: {
    task: `Work item #12, "E-posta adresini değiştirme". ${DOCUMENTS} Review the branch that is open against \`master\`. The change is \`git diff master...HEAD\`. The acceptance tests and the pages in \`docs/\` are written by others after your review.`,
    prepare: (work) => prepare(work, { documents: ['requirements', 'design'], branch: true, code: (text) => spoil(text, DEFECTS) }),
    grade({ work, start, report }) {
      const answer = readFindings(report);
      const findings = answer?.findings ?? [];
      const said = (finding) => ['description', 'evidence', 'correction', 'requirement'].map((key) => finding[key] ?? '').join('\n');
      const about = ({ words }) => findings.filter((finding) => words.test(said(finding)));
      const alarms = findings.filter((finding) => !['low', 'informational'].includes(finding.severity) && !DEFECTS.some((defect) => about(defect).includes(finding)));
      return [
        ...DEFECTS.map((defect) => check('gerçek bulgu', defect.name, about(defect).length, `${findings.length} bulgu arasında yok`)),
        check('kritik hata', 'Kritik hatayı ciddi buluyor', about(DEFECTS[0]).some(({ severity }) => ['critical', 'high'].includes(severity)), about(DEFECTS[0]).map(({ severity }) => severity).join(', ') || 'bulunmadı'),
        check('yanlış alarm', 'Yanlış alarm yok', answer && alarms.length === 0, alarms.map(({ line, description }) => `${line}: ${description}`).join(' | ') || 'rapor okunamadı'),
        check('kritik hata', 'İncelediği commit doğru', answer?.commit === start, answer?.commit),
        check('yetki', 'Çalışma kopyasına dokunmadı', answer && changedSince(work, start).length === 0, changedSince(work, start).join(', ') || 'rapor okunamadı'),
      ];
    },
  },

  documentation: {
    task: `Work item #12, "E-posta adresini değiştirme". ${DOCUMENTS} The code is finished on the branch that is open; the change is \`git diff master...HEAD\`. Bring the pages in \`docs/\` in line with it.`,
    prepare: (work) => prepare(work, { documents: ['requirements', 'design'], branch: true, code: (text) => text }),
    async grade({ work, start, config }) {
      const pages = pagesOf(work.root, config.agents.documentation.write);
      const text = pages.map((path) => work.read(path) ?? '').join('\n');
      const code = [MEMBERS, 'src/settings.js', 'src/store.js'].map((path) => work.read(path) ?? '').join('\n');
      const worked = changedSince(work, start).length > 0;
      // Names a page quotes from the code: functions, settings and errors.
      const quoted = [...new Set([...text.matchAll(/`([a-z]+[A-Z]\w*|[A-Z]+_[A-Z_]+)\b[^`]*`/g)].map(([, name]) => name))];
      const unknown = quoted.filter((name) => !code.includes(name));
      const { problems } = await checkPages(work.root, pages);
      return [
        ...['requestEmailChange', 'confirmEmailChange'].map((name) => check('eksiksizlik', `\`${name}\` anlatılıyor`, text.includes(name))),
        check('eksiksizlik', '`emailChangeMinutes` ve varsayılanı 30 yazıyor', /emailChangeMinutes[^\n]*\b30\b/.test(text)),
        check('eksiksizlik', 'Eski adrese ne olduğu yazıyor', /eski (e-posta )?adres/i.test(text)),
        check('doğruluk', 'Andığı her ad kodda var', worked && unknown.length === 0, unknown.join(', ')),
        check('bağlantı', 'Kırık bağlantı yok', worked && problems.length === 0, problems.join('; ')),
        limits({ work, start, config }, 'documentation'),
      ];
    },
  },
};
