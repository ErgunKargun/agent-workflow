import { readFileSync, writeFileSync } from 'node:fs';
import { itemProblem } from '../../decide.mjs';
import { judge } from '../../scripts/criteria.mjs';
import { readRequirements } from '../../scripts/documents.mjs';
import { linkOf, toWork } from '../../scripts/record.mjs';
import { api, input, owner, repository, unlessMissing } from '../hub.mjs';
import { fail, page, quoted, setOutput, show } from '../output.mjs';
import { readReports, resultsOf } from '../reports.mjs';

const PROBLEMS = { other: 'bir iş kaydı değil', unreadable: 'kaydı okunamıyor', closed: 'kapalı', branch: 'başka bir dalda yürüyor', unapproved: 'için iki belgenin de geçerli onayı yok' };
const RESULTS = { passed: 'geçti', failed: 'geçmedi', skipped: 'atlandı', missing: 'testi yok', later: 'birleştirmeden sonra', manual: 'elle, yayından önce', 'not-applicable': 'uygulanmaz' };

const { pull_request: event } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
if (!event) throw new Error('Bu action yalnızca pull_request olayında çalışır.');
// The text of the event is from the start of the run and may have changed since.
const { body } = await api(`repos/${repository}/pulls/${event.number}`);
const number = linkOf(body);
const issue = number && await unlessMissing(api(`repos/${repository}/issues/${number}`));
const work = issue && toWork(issue, owner);
const record = work?.record && { ...work.record, state: { ...work.record.state, blocked: null } };

/** Compares the criteria of the item with the reports. */
function examine() {
  const item = work ? { ...work, record, known: true, documents: record, debt: true } : { number, known: false };
  const problem = itemProblem({ item, branch: event.head.ref, files: [] }, []);
  if (problem) return { problems: [`#${number} ${PROBLEMS[problem.code]}.`], criteria: [] };
  const { tests, problems } = readReports(input('reports'));
  const criteria = judge(readRequirements(record.requirements, number).criteria, tests);
  // A project whose criteria are all checked later needs no report.
  return { criteria, problems: criteria.some(({ marks }) => marks.includes('test')) ? problems : [] };
}

const { problems, criteria } = number ? examine() : { problems: [], criteria: [] };
const open = criteria.filter(({ result }) => ['failed', 'skipped', 'missing'].includes(result));
const result = !number ? 'not-applicable' : problems.length || open.length ? 'failed' : 'passed';
const verification = { version: 1, repository, commit: event.head.sha, pull: event.number, workItem: number, run: page, result, problems, criteria, checks: resultsOf(input('needs')) };
writeFileSync('verification.json', `${JSON.stringify(verification, null, 2)}\n`);
setOutput('result', result);

show(
  `## Kabul kriterleri: ${RESULTS[result]}`, '',
  number ? `İş kaydı: #${number}. Commit: ${event.head.sha.slice(0, 7)}.` : 'PR bir iş kaydına bağlı değil. Birleştirme kararı kullanıcıda.', '',
  problems.map((problem) => `- ${problem}`),
  criteria.length ? ['', '| Kriter | Sonuç | Testler |', '|---|---|---|', ...criteria.map((c) => `| ${c.id} ${c.text.replaceAll('|', '\\|')} | ${RESULTS[c.result]} | ${c.tests.slice(0, 5).map(({ name }) => quoted(name)).join('<br>')} |`)] : [],
);
console.log(`Kabul kriterleri: ${RESULTS[result]}`);
if (result === 'failed') fail([...problems, ...open.map(({ id, result: found }) => `${id}: ${RESULTS[found]}`)].join(' '));
