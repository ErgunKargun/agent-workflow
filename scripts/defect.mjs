/** What went wrong after a merge, and the issue that keeps it. Everything here is pure. */
import { createHash } from 'node:crypto';
import { criterionOf, judge } from './criteria.mjs';
import { code, oneLine } from './text.mjs';

/** GitHub takes about 65,000 characters. One broken service can fail thousands of tests at once. */
const SHOWN = 50;
const KEPT = 2_000;

/** A test with the headings it stands under. Some programs repeat them, and Node gives every test the class "test". */
const nameOf = ({ name, suites }) => [...new Set([...suites.filter((suite) => suite !== 'test'), name])].join(' › ');

/** What a failure is remembered by when it is not a test. The words about it may change with the next version, the key may not: an issue that is open would never be closed. */
const KEYS = { job: (name) => `job:${name}`, criterion: (id) => `criterion:${id}`, record: (number) => `record:${number}`, report: (file) => `report:${file ?? 'none'}` };

/** The keys of the versions up to December 2026, which were the words shown. A project can still have such an issue open. */
const EARLIER = { job: (name) => `İş: ${name}`, criterion: (id) => `${id} için geçen test yok`, record: (number) => `#${number} kaydı okunamadı, kriterleri bilinmiyor`, report: (file) => `Rapor: ${file === 'none' ? 'yok' : file}` };

/** Whether the tests came to their end. If not, what is missing in the reports says nothing. */
export const ended = ({ jobs, reported }) => reported.every((job) => jobs[job] === 'success');

/**
 * @param jobs the result of every job of the run, by its name
 * @param reported the jobs whose tests are in the reports
 * @param tests, problems as readReports returns them
 * @param criteria those of all items whose merge is part of the commit
 * @param unreadable the numbers of items whose record is damaged
 * @returns {{ name: string, key?: string, criterion: string | null, item?: number }[]} `key` is what a failure is remembered by, for a test that is its name.
 *   `item` is there when it is not the merge that has to be corrected, but this item that lacks a test
 */
export function failuresOf({ jobs, reported, tests, problems, criteria, unreadable = [] }) {
  const broken = Object.keys(jobs).filter((job) => jobs[job] !== 'success');
  const failed = tests.filter(({ result }) => result === 'failed');
  const found = [
    ...failed.map((test) => ({ name: nameOf(test), criterion: criterionOf(test) })),
    ...broken.filter((job) => failed.length === 0 || !reported.includes(job)).map((job) => ({ name: `Job: ${job}`, key: KEYS.job(job), criterion: null })),
  ];
  if (ended({ jobs, reported })) {
    const lacking = judge(criteria, tests, 'post-merge').filter(({ result }) => ['missing', 'skipped'].includes(result));
    found.push(...problems.map(({ file, text }) => ({ name: text, key: KEYS.report(file), criterion: null })), ...lacking.map(({ id }) => ({ name: `No passed test for ${id}`, key: KEYS.criterion(id), criterion: id, item: Number(id.split('-')[1]) })));
  }
  found.push(...unreadable.map((number) => ({ name: `The record of #${number} could not be read, its criteria are unknown`, key: KEYS.record(number), criterion: null })));
  return [...new Map(found.map((failure) => [failure.name, failure])).values()];
}

/**
 * What a run has seen in order, by the keys of the failures. A test that was skipped, renamed or taken out is not among it.
 * @param files the reports that were read to their end
 * @param readable the numbers of items whose record can be read
 */
export function provenBy({ jobs, tests, files, criteria, readable }) {
  return new Set([
    ...[...Map.groupBy(tests, nameOf)].filter(([, same]) => same.every(({ result }) => result === 'passed')).map(([name]) => name),
    ...Object.keys(jobs).filter((job) => jobs[job] === 'success').map(KEYS.job),
    ...judge(criteria, tests, 'post-merge').filter(({ result }) => result === 'passed').map(({ id }) => KEYS.criterion(id)),
    ...(files.length ? [null, ...files] : []).map(KEYS.report), ...readable.map(KEYS.record),
  ]);
}

const hash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
const keyOf = ({ name, key = name }) => hash(key);

/** Every form in which a record can hold a key. */
function formsOf(key) {
  const [, kind, about] = /^(job|criterion|record|report):(.*)$/s.exec(key) ?? [];
  return [key, ...(kind ? [EARLIER[kind](about)] : [])].map(hash);
}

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
 * @param proven what provenBy returned
 * @returns {{ fresh: object[], known: number[], gone: number[], unproven: number[] }} the failures that are in no issue, the issues that hold one of the others,
 *   those whose failures were all seen in order, and those where that is not known
 */
export function compare(failures, issues, proven) {
  const records = issues.map(({ number, body }) => ({ number, kept: keptIn(body) })).filter(({ kept }) => kept);
  const holds = ({ kept }, failure) => kept.more || formsOf(failure.key ?? failure.name).some((form) => kept.failures.has(form));
  const good = new Set([...proven].flatMap(formsOf));
  const stateOf = (record) => (failures.some((failure) => holds(record, failure)) ? 'known' : !record.kept.more && [...record.kept.failures].every((key) => good.has(key)) ? 'gone' : 'unproven');
  const [known, gone, unproven] = ['known', 'gone', 'unproven'].map((state) => records.filter((record) => stateOf(record) === state).map(({ number }) => number));
  return { fresh: failures.filter((failure) => !records.some((record) => holds(record, failure))), known, gone, unproven };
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
    title: `Failure after the merge: ${oneLine(failures[0].name, 180)}${failures.length > 1 ? ` and ${failures.length - 1} more` : ''}`,
    body: [
      ...(item ? [`Work item: #${item}`, ''] : []),
      'The checks that run after a merge did not pass.', '',
      ...(pull ? [`- PR: #${pull}`] : []), `- Commit: ${commit}`, `- Run: ${run}`, '',
      'Failed:', '', ...failures.slice(0, SHOWN).map((failure) => `- ${code(failure.name)}${about(failure)}`), ...(rest > 0 ? [`- and ${rest} more`] : []), '',
      `To see it again, go to this commit with \`git switch --detach ${commit}\` and run the same test. The error message is in the log of the run.`, '',
      `<!-- agent-workflow-defect:v1 ${JSON.stringify(kept)} -->`, '',
    ].join('\n'),
  };
}
