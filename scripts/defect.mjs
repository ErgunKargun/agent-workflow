/** What went wrong after a merge, and the issue that keeps it. Everything here is pure. */
import { createHash } from 'node:crypto';
import { criterionOf, judge } from './criteria.mjs';
import { code, oneLine } from './text.mjs';

/** GitHub takes about 65,000 characters. One broken service can fail thousands of tests at once. */
const SHOWN = 50;
const KEPT = 2_000;

/** A test with the headings it stands under. Some programs repeat them, and Node gives every test the class "test". */
const nameOf = ({ name, suites }) => [...new Set([...suites.filter((suite) => suite !== 'test'), name])].join(' › ');

/** Whether the tests came to their end. If not, what is missing in the reports says nothing. */
export const ended = ({ jobs, reported }) => reported.every((job) => jobs[job] === 'success');

/**
 * @param jobs the result of every job of the run, by its name
 * @param reported the jobs whose tests are in the reports
 * @param tests, problems as readReports returns them
 * @param criteria those of all items whose merge is part of the commit
 * @returns {{ name: string, criterion: string | null, item?: number }[]} `item` is there when it is not the merge that has to be corrected, but this item that lacks a test
 */
export function failuresOf({ jobs, reported, tests, problems, criteria }) {
  const broken = Object.keys(jobs).filter((job) => jobs[job] !== 'success');
  const failed = tests.filter(({ result }) => result === 'failed');
  const found = [
    ...failed.map((test) => ({ name: nameOf(test), criterion: criterionOf(test) })),
    ...broken.filter((job) => failed.length === 0 || !reported.includes(job)).map((job) => ({ name: `İş: ${job}`, criterion: null })),
  ];
  if (ended({ jobs, reported })) {
    const untested = judge(criteria, tests, 'post-merge').filter(({ result }) => ['missing', 'skipped'].includes(result));
    found.push(...problems.map((problem) => ({ name: problem, criterion: null })), ...untested.map(({ id }) => ({ name: `${id} için geçen test yok`, criterion: id, item: Number(id.split('-')[1]) })));
  }
  return [...new Map(found.map((failure) => [failure.name, failure])).values()];
}

const keyOf = ({ name }) => createHash('sha256').update(name).digest('hex').slice(0, 16);

/** The failures an issue is about, or null when it does not say. */
function keptIn(body) {
  try {
    const { failures, more = false } = JSON.parse(/<!-- agent-workflow-defect:v1 (\{.*\}) -->/.exec(body ?? '')[1]);
    return failures.length ? { failures: new Set(failures), more } : null;
  } catch {
    return null;
  }
}

/**
 * Compares the failures of a run with what is on record.
 * @param issues the open ones about defects
 * @returns {{ fresh: object[], known: number[], gone: number[] }} the failures that are in no issue, the issues that hold one of the others, and those that hold none of them
 */
export function compare(failures, issues) {
  const records = issues.map(({ number, body }) => ({ number, kept: keptIn(body) })).filter(({ kept }) => kept);
  const holds = ({ kept }, failure) => kept.more || kept.failures.has(keyOf(failure));
  const [known, gone] = [true, false].map((still) => records.filter((record) => failures.some((failure) => holds(record, failure)) === still).map(({ number }) => number));
  return { fresh: failures.filter((failure) => !records.some((record) => holds(record, failure))), known, gone };
}

/**
 * The issue for failures nobody has on record. It names tests, never what they printed, because that may hold a secret.
 * @param criteria the known ones, to say what was expected
 */
export function report(failures, { item, pull, commit, run, criteria = [] }) {
  const about = ({ criterion }) => {
    const { requirements, text } = criteria.find(({ id }) => id === criterion) ?? {};
    return criterion ? ` (${criterion}${text ? `, ${requirements.join(', ')}: ${oneLine(text)}` : ''})` : '';
  };
  const rest = failures.length - SHOWN;
  const kept = { failures: failures.slice(0, KEPT).map(keyOf), ...(failures.length > KEPT && { more: true }) };
  return {
    title: `Birleştirme sonrası hata: ${oneLine(failures[0].name, 180)}${failures.length > 1 ? ` ve ${failures.length - 1} hata daha` : ''}`,
    body: [
      ...(item ? [`Work item: #${item}`, ''] : []),
      'Birleştirmeden sonra çalışan denetimler geçmedi.', '',
      ...(pull ? [`- PR: #${pull}`] : []), `- Commit: ${commit}`, `- Çalışma: ${run}`, '',
      'Geçmeyenler:', '', ...failures.slice(0, SHOWN).map((failure) => `- ${code(failure.name)}${about(failure)}`), ...(rest > 0 ? [`- ve ${rest} hata daha`] : []), '',
      `Yeniden üretmek için \`git switch --detach ${commit}\` ile bu commit'e geç ve aynı testi çalıştır. Hata iletisi çalışmanın günlüğündedir.`, '',
      `<!-- agent-workflow-defect:v1 ${JSON.stringify(kept)} -->`, '',
    ].join('\n'),
  };
}
