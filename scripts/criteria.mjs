/** Compares acceptance criteria with the tests that ran. Everything here is pure. */

/** Finds the number of a criterion in the name of a test. Many languages allow no "-" in a name, so "_" counts as well. */
const mentions = (id) => {
  const [, item, number] = id.split('-');
  return new RegExp(`(?:(?<![A-Z0-9])AC|(?<![A-Za-z0-9])ac)[-_]${item}[-_]${number}(?!\\d)`);
};

/**
 * @param criteria as readRequirements in documents.mjs returns them
 * @param tests as readJUnit returns them
 * @param mark the criteria that are due: "test" before the merge, "post-merge" after it
 * @returns the criteria with their `tests` and a `result`: passed, failed, skipped, missing, or for those that are not due later or manual
 */
export function judge(criteria, tests, mark = 'test') {
  return criteria.map((criterion) => {
    if (!criterion.marks.includes(mark)) return { ...criterion, result: criterion.marks.some((other) => other !== 'elle') ? 'later' : 'manual', tests: [] };
    const own = tests.filter(({ name, suites }) => [name, ...suites].some((text) => mentions(criterion.id).test(text)));
    const result = ['failed', 'passed', 'skipped'].find((wanted) => own.some((test) => test.result === wanted)) ?? 'missing';
    return { ...criterion, result, tests: own.map((test) => ({ name: test.name, result: test.result })) };
  });
}
