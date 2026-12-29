/** Works out where a work item stands from what is on GitHub. Nothing is remembered between two looks, and everything here is pure. */
import { docsProblem, itemProblem, openCheck, reviewOf, ruleFile } from '../decide.mjs';

const byStart = (runs) => [...runs].sort((a, b) => a.startedAt - b.startedAt);

/** How often a role failed since its last success, or since the user said it may go on. */
export function failures(runs, role, since = 0) {
  const own = byStart(runs).filter((run) => run.role === role && run.minutes !== null && run.startedAt >= since);
  return own.length - 1 - own.findLastIndex((run) => !run.failed);
}

const step = (stage, waitsFor, why, next, more) => ({ stage, waitsFor, why, next, ...more });
const rolesFirst = (state, missing) => step('PR_OPEN', 'orchestrator', `${state} These roles have not finished with the approved documents: ${missing.join(', ')}.`, `Start the ${missing[0]} role.`);

/** What is missing before the work on the branch may go on, or null. */
function beforeTheBranch({ number, record, approved, branch, pull }) {
  if (!approved.requirements) {
    if (record.requirements === null) return step('DISCOVERY', 'orchestrator', 'The requirements are not written yet.', `Ask the user what is missing, then start the analyst. If the job is small: aw card ${number} small`);
    return step('DISCOVERY', 'user', 'The requirements as they stand now are not approved.', `aw card ${number} requirements`);
  }
  if (!approved.design) {
    if (record.design === null) return step('REQUIREMENTS_APPROVED', 'orchestrator', 'The requirements are approved, there is no design.', 'Start the designer.');
    return step('DESIGNING', 'user', 'The design as it stands now is not approved.', `aw card ${number} design`);
  }
  return branch || pull ? null : step('DESIGN_APPROVED', 'orchestrator', 'Both approvals are valid, the branch is not open yet.', `aw start ${number}`);
}

/** What the gate asks of the work item before it merges, as a step, or null. The rest of it is looked at before the work on the branch. */
function openForTheGate({ number, record, pull, debt }, documentation) {
  const item = pull.linked ? { number, known: true, open: true, record, documents: pull.documents, debt } : null;
  const problem = itemProblem({ item, branch: record.state.branch }) ?? docsProblem({ item, files: pull.files }, documentation);
  if (!problem) return null;
  if (problem.code === 'none') return step('PR_OPEN', 'orchestrator', `The description of pull request #${pull.number} has no line "Work item: #${number}". The gate does not merge it like this.`, `aw pr ${number}`);
  if (problem.code === 'documents') return step('PR_OPEN', 'orchestrator', 'The documents on the branch are not the approved text.', `aw start ${number}`);
  if (problem.code === 'docs') return step('DOCUMENTING', 'orchestrator', 'The design asks for documentation, the pull request changes none.', `Start the documentation role. If it cannot be done now, record that: aw debt ${number} <reason>`);
  return step('BLOCKED', 'user', `The gate does not merge this item: ${problem.reason}.`, 'Show the user the reason.');
}

/**
 * What the review and the checks of an open pull request still need, as a step, or null.
 * @param missing the roles a work item still needs. The other pull requests belong to none
 */
function openReview(number, pull, { reviewer, checks, maxRounds }, missing = []) {
  const { clean, running, rounds } = reviewOf(pull.notes, pull.head, reviewer);
  const check = openCheck(pull.checks, checks);
  if (!clean && rounds >= maxRounds) return step('CHANGES_REQUESTED', 'user', `${rounds} rounds of review ended without a clean result.`, 'Show the user the open findings and the choices.');
  if (pull.unresolvedThreads > 0) return step('CHANGES_REQUESTED', 'orchestrator', `${pull.unresolvedThreads} review comments are open.`, 'Give the findings to the coder; once they are corrected, answer and resolve them.');
  if (pull.changesRequested) return step('CHANGES_REQUESTED', 'orchestrator', 'A reviewer asked for changes.', 'Give them to the coder.');
  if (check?.failed) return step('CI_VALIDATION', 'orchestrator', `The check "${check.name}" failed.`, 'Find the cause and give it to the role it belongs to.');
  // Their work changes the commit, so a review of this one is no use.
  if (missing.length) return rolesFirst('The pull request is open for review.', missing);
  const latest = pull.head.slice(0, 7);
  if (!clean && running) return step('REVIEWING', 'github', `Codex is reviewing the last commit (${latest}).`, `Wait: aw wait ${number}`);
  // Nothing but a new review helps then, and it may have to be asked for.
  if (!clean) return step('REVIEWING', 'github', `There is no clean review of the last commit (${latest}).`, `Wait: aw wait ${number}`, { noReview: true });
  return check ? step('CI_VALIDATION', 'github', `The check "${check.name}" has not finished.`, `Wait: aw wait ${number}`) : null;
}

function onTheBranch(facts, options) {
  const { number, pull, missing, record: { state: { fixes } } } = facts;
  if (!pull) {
    const role = missing[0] ?? 'coder';
    return fixes
      ? step('IMPLEMENTING', 'orchestrator', `The branch that corrects record #${fixes.number} is there, but no pull request.`, `Start the ${role} role and name record #${fixes.number} in its task; after the first commit: aw pr ${number}`)
      : step('IMPLEMENTING', 'orchestrator', 'There is a branch, but no pull request.', `Start the ${role} role; after the first commit: aw pr ${number}`);
  }
  if (pull.state === 'closed') return step('BLOCKED', 'user', `Pull request #${pull.number} was closed without a merge.`, 'Ask the user: open the pull request again or give the item up?');
  if (pull.draft) {
    return missing.length
      ? rolesFirst('The draft pull request is open.', missing)
      : step('PR_OPEN', 'orchestrator', 'The draft pull request is open and the needed roles are done.', `aw pr ${number} ready`);
  }
  const open = openReview(number, pull, options, missing) ?? openForTheGate(facts, options.documentation);
  if (open) return open;
  const own = (why) => step('READY_TO_MERGE', 'user', `${why} All conditions are met, the merge is up to the user.`, `PR #${pull.number}: ${pull.url}`);
  if (!pull.sameRepository) return own('The branch is in a fork.');
  if (pull.labels.includes('hold')) return own('It has the label "hold".');
  const file = ruleFile(pull.files);
  if (file) return own(`The pull request changes a file that sets the rules (${file}).`);
  if (pull.isCut) return own('The pull request changes more files than GitHub lists; one that sets the rules could be among them.');
  return step('READY_TO_MERGE', 'github', 'The review is clean and the checks are green. The gate will merge.', `Wait: aw wait ${number}`);
}

const numbers = (records) => records.map(({ number }) => `#${number}`).join(', ');

/** What is left of the release of a merged item, or null when it is out. */
function releaseStep({ number, after: { release: { state, tag, url, out } } }, merged) {
  const [wait, stage] = [`Wait: aw wait ${number}`, out ? 'DEPLOYING' : 'RELEASE_READY'];
  if (state === 'done') return null;
  if (state === 'none') return step(stage, 'user', `${merged}, passed its tests and is in no release yet.`, 'The user decides when to release: aw release');
  if (state === 'running') return step(stage, 'github', `${tag} is being prepared: ${url}`, wait);
  if (state === 'waiting') return step(stage, 'user', `${tag} waits for the user's approval on GitHub to go to production: ${url}`, `The user decides on that page with "Review deployments". Then: aw wait ${number}`);
  if (state === 'lost') return step(stage, 'user', `${tag} is out, but it cannot be seen how the deployment to production ended: ${url}`, 'Show the user the release run on the Actions page.');
  return out
    ? step(stage, 'orchestrator', `${tag} is out, but the deployment to production did not finish: ${url}`, 'Look at the log. Show the user the cause and the steps to roll back that the project has written down.')
    : step(stage, 'orchestrator', `${tag} did not come out: ${url}`, 'Look at the log. When the cause is gone: aw release');
}

/** What is left of the portfolio once a release is out, or null. It keeps the item open, never the release. */
function portfolioStep({ number, after: { release: { tag } }, portfolio }, options) {
  if (!portfolio || portfolio.state === 'done') return null;
  const { state, record, pull, problem } = portfolio;
  const now = (...rest) => step('PORTFOLIO_UPDATING', ...rest);
  const skip = 'If the user does not want this version in the portfolio: aw portfolio skip <reason>';
  if (state === 'none') return now('orchestrator', `${tag} is out and not in the portfolio yet.`, `aw portfolio. ${skip}`);
  if (state === 'open') return now('orchestrator', `${tag} is out, its update of the portfolio is not finished: #${record.number}.${record.failure ? ` Last try: ${record.failure}` : ''}`, `Go on: aw portfolio. ${skip}`);
  if (state === 'unknown') return now('orchestrator', `${tag} is out, but the portfolio could not be read: ${problem}`, `In the cloud the portfolio repository has to be added to the session, on the computer gh has to be able to read it. ${skip}`);
  if (state === 'closed') return now('user', `The portfolio pull request was closed without a merge: ${pull.url}`, 'Ask the user: prepare it again (aw portfolio), or not show this version in the portfolio (aw portfolio skip <reason>)?');
  const open = openReview(number, pull, { ...options, checks: [] });
  if (!open) {
    const passed = [...new Set(pull.checks.filter(({ conclusion }) => conclusion === 'success').map(({ name }) => name))];
    return passed.length
      ? now('user', `The portfolio pull request is ready, the merge is up to the user: ${pull.url}. Checks that passed there: ${passed.join(', ')}`, 'The merge publishes the site.')
      : now('user', `The review of the portfolio pull request is clean, but no check has passed there. Whether the site builds is unknown: ${pull.url}`, 'Tell the user; the merge is up to them, and it publishes the site.');
  }
  return now(open.waitsFor, `Portfolio pull request ${pull.url}: ${open.why}`, open.waitsFor === 'orchestrator' ? 'Prepare the copy: aw portfolio. The coder corrects it, then: aw portfolio send' : open.next, { noReview: open.noReview });
}

/** What the open pull request of a refactoring still needs. No approved item stands behind it, so its merge is up to the user. */
export function refactorStep(pull, options) {
  const now = (waitsFor, why, next, more) => ({ waitsFor, why, next, ...more });
  const again = 'Go back to its branch: aw refactor start. The refactor role corrects it, then: aw refactor pr';
  if (pull.draft) return now('orchestrator', 'Sending new commits was broken off.', again);
  const open = openReview(pull.number, pull, options);
  if (!open) return now('user', 'The review is clean and the checks are green. The merge is up to the user.', 'The user decides whether to merge or to close it.');
  return now(open.waitsFor, open.why, { orchestrator: again, github: 'Wait: aw refactor wait', user: open.next }[open.waitsFor], { noReview: open.noReview });
}

/** What comes after the merge, up to the end of the item. */
function afterTheMerge(facts, options) {
  const { number, pull, after: { tests, defects, debts, others, manual, release } } = facts;
  const [wait, merged] = [`Wait: aw wait ${number}`, `Pull request #${pull.number} is merged`];
  if (tests.state === 'unknown') return step('MERGED', 'orchestrator', `${merged}, but the project has no post-merge.yml that runs the later tests.`, 'Add the file: aw init. The tests start once the pull request that adds it is merged.');
  if (tests.state === 'none') return step('MERGED', 'github', `${merged}, the later tests have not started yet.`, wait);
  if (tests.state === 'running') return step('POST_MERGE_TESTING', 'github', `${merged}, the later tests are running: ${tests.url}`, wait);
  if (defects.length) return step('POST_MERGE_TESTING', 'orchestrator', `A defect found after the merge is open: ${numbers(defects)}.`, `Find the cause. To correct it: aw fix ${number} ${defects[0].number}. If the environment caused it, start the tests again: aw test`);
  if (tests.state === 'failed') return step('POST_MERGE_TESTING', 'orchestrator', `The tests after the merge failed: ${tests.url} No defect is recorded for this item${others.length ? `, there are other records: ${numbers(others)}` : ''}.`, 'Look at the log of the run. When the cause is gone: aw test');
  if (debts.length) return step('DOCUMENTING', 'orchestrator', `A record of missing documentation is open: ${numbers(debts)}.`, `aw fix ${number} ${debts[0].number}`);
  if (manual.length) return step('RELEASE_READY', 'user', `The tests passed. Only criteria that the user has to check are left: ${manual.join(', ')}.`, `Explain how to try them, then: aw card ${number} manual`);
  return (release && (releaseStep(facts, merged) ?? portfolioStep(facts, options))) ?? step('COMPLETED', 'orchestrator', `${merged}, the later tests passed${release ? `, ${release.tag} is out` : ''}.`, `aw done ${number}`);
}

/**
 * @param facts what was read just now:
 *   `open` and `done` from the issue, `record` (null when unreadable), `approved` for each document, `failed` the role whose tries are used up,
 *   `branch` whether it is on GitHub, `pull` the pull request or null, `missing` the roles that still have to work,
 *   `debt` whether its documentation is written down as missing. An open `pull` says whether it is `linked` to the item and holds the `documents` of its branch.
 *   For a merged one `after` holds what readAfter in after.mjs returns, and `portfolio` what readPortfolio in portfolio.mjs returns once the release is out
 * @returns {{ stage: string, waitsFor: 'user' | 'orchestrator' | 'github' | null, why: string, next: string | null }}
 */
export function stageOf(facts, options) {
  const { number, open, done, record, failed, pull } = facts;
  if (!open) return step('COMPLETED', null, done ? 'The item is finished.' : 'The issue was closed.', null);
  if (!record) return step('BLOCKED', 'user', 'The record in the issue cannot be read. As the approvals are unknown, nothing starts.', 'Restore the last good text from the edit history of the issue.');
  if (record.state.blocked) return step('BLOCKED', 'user', record.state.blocked, `When the reason is gone: aw block ${number}`);
  if (pull?.state === 'merged') return afterTheMerge(facts, options);
  if (failed) return step('FAILED', 'user', `The ${failed} role has used up its tries.`, `Show the user the evidence and the choices. To go on: aw retry ${number} ${failed}`);
  return beforeTheBranch(facts) ?? onTheBranch(facts, options);
}
