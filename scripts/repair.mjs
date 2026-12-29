/** What can be done about a work item after its merge, when something turned out to be wrong or missing. */
import { runsOf, TESTS } from './after.mjs';
import { approvedWork, openWork, slug, startOn } from './flow.mjs';
import { all, api, hubOf, openIssue, placeOf, unlessMissing } from './github.mjs';
import { DEBT, DEFECT } from './labels.mjs';
import { pullOf } from './pulls.mjs';
import { linkOf, owed } from './record.mjs';
import { alone } from './runs.mjs';

/**
 * Opens a new branch for an item that is merged, to put right what an open issue is about. The approvals still hold, because what is expected has not changed.
 * @param issue the number of an issue with the label "defect" or "docs-debt" that names the item
 * @returns the name of the branch
 */
export const fix = alone(async (project, number, issue, wanted) => {
  const work = await approvedWork(project, number);
  const { branch, fixes } = work.record.state;
  const pull = await pullOf(project, work);
  // An interrupted try left the branch in the record.
  if (fixes?.number === issue && pull?.state !== 'merged') return startOn(project, work, wanted);
  if (pull?.state !== 'merged') throw new Error(`The pull request of #${number} is not merged yet. Correct the defect ${branch ? `on branch ${branch}` : 'on its branch'}.`);
  const { path, options } = placeOf(project);
  const found = await unlessMissing(api('GET', `${path}/issues/${issue}`, {}, options));
  const label = [DEFECT, DEBT].map(({ name }) => name).find((name) => found?.labels.some((other) => other.name === name));
  if (!label || found.state !== 'open' || linkOf(found.body) !== number) throw new Error(`#${issue} is not an open record of a defect or of missing documentation that belongs to #${number}.`);
  const name = slug(work.title);
  return startOn(project, work, wanted ?? `${label === DEFECT.name ? 'fix' : 'docs'}/${issue}${name && `-${name}`}`, { number: issue, label, since: Date.now(), pull: pull.number });
});

/**
 * Opens an issue that holds up the release, or finds the open one.
 * @param isSame whether an open issue about the item is the one that would be opened
 */
async function hold(project, number, label, { title, text, isSame }) {
  const { path, options } = placeOf(project);
  const known = (await all(`${path}/issues`, { state: 'open', labels: label.name }, options)).find((issue) => linkOf(issue.body) === number && isSame(issue));
  if (known) return { number: known.number, url: known.html_url, found: true };
  const issue = await openIssue(project, label, { title, body: `Work item: #${number}\n\n${text}\n\nNo release while this record is open.\n` });
  return { number: issue.number, url: issue.html_url, found: false };
}

/** Writes down that the documentation of an item is missing. It does not hold up the merge. */
export async function owe(project, number, reason) {
  const { title } = await openWork(project, number);
  return hold(project, number, DEBT, {
    title: `Missing documentation: ${title}`, isSame: (issue) => owed([issue], placeOf(project).owner).includes(number),
    text: `The documentation wanted for #${number} was not written: ${reason}\n\nWhat it should say is in the design of the item, under "Documentation".`,
  });
}

/** Writes down what somebody has found in an item that is merged. What a test finds, the workflow after the merge writes down by itself. */
export async function complain(project, number, title, text) {
  const work = await openWork(project, number);
  if (!work.record.state.fixes && (await pullOf(project, work))?.state !== 'merged') throw new Error(`#${number} is not merged yet. A problem found now is corrected on the same branch and needs no record.`);
  return hold(project, number, DEFECT, { title, text, isSame: (issue) => issue.title === title });
}

/** Starts the tests on the default branch again, for example after a service was away. They cover every item that is merged. */
export async function test(project) {
  const { path, options } = placeOf(project);
  const runs = await runsOf(hubOf(project), TESTS, { branch: project.defaultBranch });
  if (!runs) throw new Error(`The project has no ${TESTS}: aw init`);
  const running = runs.find(({ status }) => status !== 'completed');
  if (running) throw new Error(`The tests are running already: ${running.html_url}`);
  const run = await api('POST', `${path}/actions/workflows/${TESTS}/dispatches`, { ref: project.defaultBranch, return_run_details: true }, options);
  return run?.html_url;
}
