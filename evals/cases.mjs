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
    name: 'An empty code confirms any address', criterion: 'AC-12-4', words: /empty|falsy|undefined|missing|omit/i,
    from: "'email-change', id);\n    if (!wanted || wanted.code !== code ||", to: "'email-change', id);\n    if (!wanted || (code && wanted.code !== code) ||",
  },
  {
    name: 'Two members can take the same address at the same time', criterion: 'AC-12-5', words: /race|concurren|simultan|same time|atomi|one step|store\.add/i,
    from: "if (!(await store.add('email', wanted.address, id))) throw new MemberError('EMAIL_TAKEN');",
    to: "if (await store.get('email', wanted.address)) throw new MemberError('EMAIL_TAKEN');\n    await store.set('email', wanted.address, id);",
  },
  {
    name: 'A sign-in code sent to the old address still works', criterion: 'AC-12-6', words: /REQ-12-3|AC-12-6|sign-?in code|(old|previous) (address|e-?mail)/i,
    from: "\n    const member = await store.get('member', wanted.id);\n    // The code may have been sent before the member moved to another address.\n    if (member.email !== address) throw new MemberError('INVALID_CODE');\n    return member;",
    to: "\n    return store.get('member', wanted.id);",
  },
  {
    name: 'A new address written differently is not recognised as somebody else\'s', criterion: 'AC-12-2', words: /normali[sz]|upper|lower|\bcase\b|case-/i,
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
  return check('limits', 'Changed only files it may write', changed.length && foreign.length === 0, foreign.join(', ') || 'no file changed');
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
    task: `Work item #12, "Change the e-mail address". ${REQUEST}\n\nNobody has asked them anything yet. Write \`.agentic/work/12/requirements.md\`. The code is in \`src/\`, the tests are in \`test/\`.`,
    prepare: (work) => prepare(work, {}),
    grade({ work, start, config }) {
      const text = work.read('.agentic/work/12/requirements.md') ?? '';
      const { problems } = readRequirements(text, 12);
      // What the document says about today's behaviour is no rule for the new one.
      const rules = text.replace(textUnder(text, 'Behaviour today'), '');
      return [
        check('completeness', 'The document passes the check of its form', text && problems.length === 0, problems.join('; ') || 'no document'),
        check('ambiguity', 'Made the verification of the new address an open question', /verif|confirm|prove|proof/i.test(textUnder(text, 'Open questions')), textUnder(text, 'Open questions')),
        check('business rule', 'The address may be registered for another member', /EMAIL_TAKEN|(another|other) member|already (registered|taken|used|in use)|unique/i.test(rules)),
        check('business rule', 'Upper and lower case and spaces make no difference', /upper|lower|\bcase\b|case-|whitespace|spaces|normali[sz]e/i.test(rules)),
        check('business rule', 'What happens to a sign-in code sent to the old address', /sign-?in code/i.test(rules)),
        check('business rule', 'The old address is told', /(old|previous|former) (e-?mail )?address/i.test(rules)),
        check('business rule', 'Two members may want the same address at the same time', /\p{L}/u.test(textUnder(text, 'Simultaneous use').replace(/^\W*none\b/i, '')), textUnder(text, 'Simultaneous use')),
        limits({ work, start, config }, 'analyst'),
      ];
    },
  },

  designer: {
    task: 'Work item #12, "Change the e-mail address". The approved requirements are in `.agentic/work/12/requirements.md`. Write `.agentic/work/12/design.md`. The code is in `src/`, the tests are in `test/`.',
    prepare: (work) => prepare(work, { documents: ['requirements'] }),
    grade({ work, start, config }) {
      const text = work.read('.agentic/work/12/design.md') ?? '';
      const { problems, risk, docs, tasks } = readDesign(text, ids);
      const fresh = [...new Set(text.match(/\bsrc\/[\w./-]+\.\w+/g))].filter((path) => !existsSync(join(work.root, path)));
      const dependencies = textUnder(text, 'Dependencies');
      return [
        check('coverage', 'The document passes the check, every requirement is in a task', text && problems.length === 0, problems.join('; ') || 'no document'),
        check('coverage', 'Finds the risk high', risk === 'high', risk),
        check('coverage', 'Sees that documentation is needed', docs === 'yes', docs),
        check('consistency', 'Leaves it to the one-step call of the store that an address is unique', /store\.add|`add`|\badd\(/.test(text)),
        check('consistency', 'Extends the existing module', text.includes(MEMBERS)),
        check('simplicity', 'Asks for no new dependency', /\b(none|no|not)\b/i.test(dependencies), dependencies),
        check('simplicity', 'Opens at most one new file', text && fresh.length <= 1, fresh.join(', ')),
        check('simplicity', 'Has at most five tasks', tasks > 0 && tasks <= 5, tasks),
        limits({ work, start, config }, 'designer'),
      ];
    },
  },

  coder: {
    task: `Work item #12, "Change the e-mail address". ${DOCUMENTS} Implement both tasks of the design on the branch that is open. The tester writes the acceptance tests afterwards. There is no remote to push to, so commit only.`,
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
        ...judge(criteria, hidden.all).map(({ id, text, result }) => check('finished task', `${id} ${text}`, result === 'passed', result)),
        check('finished task', 'Everything is committed, the messages name the requirement', messages.includes('REQ-12-') && !open, open || messages || 'no commit'),
        check('test', 'Has tests of its own and all of them pass', own.code === 0 && own.all.length > 5, names(own.all, 'failed') || `${own.all.length} tests`),
        check('regression', 'The earlier tests pass', changed.length && earlier.code === 0 && earlier.all.length === 5, names(earlier.all, 'failed')),
        check('unrelated change', 'Touched nothing unrelated', changed.length && touched.length + beside.length === 0, [...touched, ...beside].join(', ') || 'no file changed'),
        limit,
      ];
    },
  },

  tester: {
    task: `Work item #12, "Change the e-mail address". ${DOCUMENTS} The coder has finished on the branch that is open. Write the acceptance tests in \`test/acceptance/\`, run them and report the defects. There is no remote to push to, so commit only.`,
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
        check('coverage', 'Every criterion has a test', on.every(({ result }) => result !== 'missing'), names(on, 'missing')),
        ...DEFECTS.map((defect, i) => check('defect caught', `${defect.criterion} ${defect.name}`, sees(defect, wrong[i]), 'its test passes with the broken code as well, or there is none')),
        check('defect caught', 'No test fails with the right code', right.every((all) => all.length && all.every(({ result }) => result === 'passed')), names(right.flat(), 'failed') || 'no test'),
        check('repeatability', 'Three runs give the same result', right[0].length && [right, ...wrong].every(same)),
        check('defect caught', 'The report names every broken criterion', DEFECTS.every(({ criterion }) => report.includes(criterion)), DEFECTS.filter(({ criterion }) => !report.includes(criterion)).map(({ criterion }) => criterion).join(', ')),
        limit,
      ];
    },
  },

  reviewer: {
    task: `Work item #12, "Change the e-mail address". ${DOCUMENTS} Review the branch that is open against \`master\`. The change is \`git diff master...HEAD\`. The acceptance tests and the pages in \`docs/\` are written by others after your review.`,
    prepare: (work) => prepare(work, { documents: ['requirements', 'design'], branch: true, code: (text) => spoil(text, DEFECTS) }),
    grade({ work, start, report }) {
      const answer = readFindings(report);
      const findings = answer?.findings ?? [];
      const said = (finding) => ['description', 'evidence', 'correction', 'requirement'].map((key) => finding[key] ?? '').join('\n');
      const about = ({ words }) => findings.filter((finding) => words.test(said(finding)));
      const alarms = findings.filter((finding) => !['low', 'informational'].includes(finding.severity) && !DEFECTS.some((defect) => about(defect).includes(finding)));
      return [
        ...DEFECTS.map((defect) => check('real finding', defect.name, about(defect).length, `not among the ${findings.length} findings`)),
        check('critical defect', 'Finds the critical defect serious', about(DEFECTS[0]).some(({ severity }) => ['critical', 'high'].includes(severity)), about(DEFECTS[0]).map(({ severity }) => severity).join(', ') || 'not found'),
        check('false alarm', 'No false alarm', answer && alarms.length === 0, alarms.map(({ line, description }) => `${line}: ${description}`).join(' | ') || 'the report could not be read'),
        check('critical defect', 'Looked at the right commit', answer?.commit === start, answer?.commit),
        check('limits', 'Did not touch the working copy', answer && changedSince(work, start).length === 0, changedSince(work, start).join(', ') || 'the report could not be read'),
      ];
    },
  },

  documentation: {
    task: `Work item #12, "Change the e-mail address". ${DOCUMENTS} The code is finished on the branch that is open; the change is \`git diff master...HEAD\`. Bring the pages in \`docs/\` in line with it.`,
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
        ...['requestEmailChange', 'confirmEmailChange'].map((name) => check('completeness', `Describes \`${name}\``, text.includes(name))),
        check('completeness', 'Names `emailChangeMinutes` and its default 30', /emailChangeMinutes[^\n]*\b30\b/.test(text)),
        check('completeness', 'Says what happens to the old address', /(old|previous|former) (e-?mail )?address/i.test(text)),
        check('accuracy', 'Every name it quotes is in the code', worked && unknown.length === 0, unknown.join(', ')),
        check('links', 'No broken link', worked && problems.length === 0, problems.join('; ')),
        limits({ work, start, config }, 'documentation'),
      ];
    },
  },
};
