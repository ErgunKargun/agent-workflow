/** Compares acceptance criteria with the tests that ran. Everything here is pure. */

/** Finds the number of a criterion in the name of a test. Many languages allow no "-" in a name, so "_" counts as well. */
const mark = (item, number) => new RegExp(`(?:(?<![A-Z0-9])AC|(?<![A-Za-z0-9])ac)[-_](${item})[-_](${number})(?!\\d)`);
const mentions = (id) => mark(...id.split('-').slice(1));

/** The criterion a test belongs to by its name or its headings, or null. */
export function criterionOf({ name, suites }) {
  const [, item, number] = [name, ...suites].map((text) => mark('\\d+', '\\d+').exec(text)).find(Boolean) ?? [];
  return item ? `AC-${item}-${number}` : null;
}

/**
 * @param criteria as readRequirements in documents.mjs returns them
 * @param tests as readJUnit returns them
 * @param due the criteria to look at: "test" before the merge, "post-merge" after it
 * @returns the criteria with their `tests` and a `result`: passed, failed, skipped, missing, or for those that are not due later or manual
 */
export function judge(criteria, tests, due = 'test') {
  return criteria.map((criterion) => {
    if (!criterion.marks.includes(due)) return { ...criterion, result: criterion.marks.some((other) => other !== 'manual') ? 'later' : 'manual', tests: [] };
    const own = tests.filter(({ name, suites }) => [name, ...suites].some((text) => mentions(criterion.id).test(text)));
    const result = ['failed', 'passed', 'skipped'].find((wanted) => own.some((test) => test.result === wanted)) ?? 'missing';
    return { ...criterion, result, tests: own.map((test) => ({ name: test.name, result: test.result })) };
  });
}
