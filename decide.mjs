import { planOf, readDesign } from './scripts/documents.mjs';
import { allowed } from './scripts/globs.mjs';
import { DEBT } from './scripts/labels.mjs';
import { approvals, fingerprint } from './scripts/record.mjs';

/**
 * Paths that define the rules themselves, with the exceptions of the scanners. An agent must not loosen its own gate, so a person merges these.
 * Letter case makes no difference, because it makes none on Windows and macOS.
 */
const PROTECTED = [
  /^\.github\//i, /(^|\/)AGENTS(\.override)?\.md$/i, /(^|\/)CLAUDE\.md$/i, /^LICENSE/i, /(^|\/)\.claude\//i, /^\.agentic\/config\.json$/i,
  /(^|\/)\.gitleaks(\.toml|ignore)$/i, /(^|\/)osv-scanner\.toml$/i,
];
/** GitHub lists no more files of a pull request than this. */
const LISTED = 3_000;
const GREEN = new Set(['success', 'skipped', 'neutral']);
const CLEAN = /didn['’]t find any major issues/i;

/** The commit a reviewer's text is about, as a (possibly short) SHA. */
export const reviewedCommit = (body) => /reviewed commit:?\W{0,8}([0-9a-f]{7,40})\b/i.exec(body ?? '')?.[1]?.toLowerCase() ?? null;

const SUMMARY = /^<!-- codex-pull-request-review-summary -->\s*<!-- codex-review-state:v1 (\{.*\}) -->/;

/** What the summary of an automatic review says. One without findings posts no verdict text, only this. */
function summaryOf(body) {
  const state = SUMMARY.exec(body ?? '')?.[1];
  if (!state) return null;
  try {
    return JSON.parse(state).code_review ?? null;
  } catch {
    return null; // An unreadable state is not a verdict, so the gate keeps waiting.
  }
}

/** Puts the answers of GitHub's REST API about one pull request into the form the rules below work with. */
export function describe({ pull, repository, checks, statuses, comments, reviews, files, unresolvedThreads }) {
  const latest = new Map(reviews.filter((r) => r.state !== 'COMMENTED' && r.user).map((r) => [r.user.login, r.state]));
  return {
    head: pull.head.sha, branch: pull.head.ref, draft: pull.draft, sameRepository: pull.head.repo?.full_name.toLowerCase() === repository.toLowerCase(), labels: pull.labels.map((l) => l.name),
    checks: [...checks, ...statuses.map((s) => ({ name: s.context, status: s.state === 'pending' ? 'in_progress' : 'completed', conclusion: s.state === 'success' ? 'success' : 'failure' }))],
    notes: [
      ...comments.map((c) => ({ author: c.user?.login, commit: null, body: c.body })),
      ...reviews.map((r) => ({ author: r.user?.login, commit: r.commit_id, body: r.body })),
    ],
    files: files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)), isCut: files.length >= LISTED,
    unresolvedThreads, changesRequested: [...latest.values()].includes('CHANGES_REQUESTED'),
  };
}

/** Whether the reviewer found the latest commit clean, whether it is looking at it now, and how many commits it has looked at. */
export function reviewOf(notes, head, reviewer) {
  const own = notes.filter((n) => n.author === reviewer);
  const rounds = new Set(own.map((n) => n.commit ?? reviewedCommit(n.body)).filter(Boolean).map((sha) => sha.slice(0, 7))).size;
  const latest = own.map((n) => summaryOf(n.body)).filter((review) => review?.commit_sha === head);
  const clean = latest.some((review) => review.status === 'completed' && review.has_any_findings === false) || own.filter((n) => CLEAN.test(n.body ?? '')).some((n) => {
    const sha = reviewedCommit(n.body) ?? n.commit;
    return sha !== null && sha !== undefined && head.startsWith(sha);
  });
  return { clean, running: latest.some((review) => review.status === 'running'), rounds };
}

/** The check that stands in the way, or null. One that failed comes before one that has not finished. */
export function openCheck(checks, required) {
  const red = checks.find((c) => c.status === 'completed' && !GREEN.has(c.conclusion));
  if (red) return { name: red.name, failed: true, reason: 'is not green' };
  const absent = required.find((name) => !checks.some((c) => c.name === name));
  if (absent !== undefined) return { name: absent, failed: false, reason: 'has not run' };
  const running = checks.find((c) => c.status !== 'completed');
  if (running) return { name: running.name, failed: false, reason: 'is not green' };
  const skipped = required.find((name) => !checks.some((c) => c.name === name && c.conclusion === 'success'));
  return skipped === undefined ? null : { name: skipped, failed: true, reason: 'has not passed' };
}

/** A changed file that sets the rules, if there is one. */
export const ruleFile = (files) => files.find((f) => PROTECTED.some((p) => p.test(f)));

/**
 * Why no approved work item stands behind a pull request, or null.
 * @param item null when the pull request names none, else its number, whether that is `known` as a work item, `open`, its `record` and
 *   `documents` as they are on the branch
 * @returns {{ code: string, reason: string } | null}
 */
export function itemProblem({ item, branch }) {
  const no = (code, reason) => ({ code, reason });
  if (!item) return no('none', 'it belongs to no work item');
  const { number, known, open, record, documents } = item;
  if (!known) return no('other', `#${number} is not a work item`);
  if (!record) return no('unreadable', `the record of #${number} cannot be read`);
  const { blocked, branch: own } = record.state;
  if (!open) return no('closed', `#${number} is closed`);
  if (blocked) return no('blocked', `#${number} is blocked`);
  if (own !== branch) return no('branch', own ? `#${number} is worked on in the branch ${own}` : `#${number} has no branch`);
  const given = approvals(record);
  if (!given.requirements || !given.design) return no('unapproved', `the documents of #${number} are not approved`);
  const other = ['requirements', 'design'].find((name) => fingerprint(documents[name] ?? '') !== fingerprint(record[name]));
  return other ? no('documents', `${other}.md on the branch is not the approved text`) : null;
}

/**
 * Says that the documentation an approved item asks for is missing in its pull request, or null.
 * @param item with `debt` when somebody has written down that it follows later
 * @param documentation the paths that count as documentation
 */
export function docsProblem({ item: { record, debt }, files }, documentation) {
  const { fixes } = record.state;
  // A correction after the merge follows a pull request that has settled this already, unless it is there to pay the debt.
  const wanted = fixes ? fixes.label === DEBT.name : readDesign(record.design, []).docs !== 'no' && !debt;
  return wanted && !files.some((file) => allowed(documentation, file)) ? { code: 'docs', reason: 'documentation is asked for, but none was changed' } : null;
}

/** The runs that count for an item. A correction after the merge is a new round: what the roles did before it says nothing about it. */
export const roundOf = ({ runs, fixes }) => (fixes ? runs.filter(({ startedAt }) => startedAt >= fixes.since) : runs);

/**
 * The roles whose last run has to be a success before the pull request may be reviewed. A run that worked with an earlier version of the documents says nothing about the work now.
 * @param plan as `planOf` returns it. What cannot be read there asks for more roles, not for fewer
 * @param fixes the issue a merged item is corrected for, or undefined. A debt of documentation needs nobody else, a defect no new documentation
 */
export function neededRoles({ size, risk, docs, version }, runs, fixes) {
  const documentation = fixes ? fixes.label === DEBT.name : docs !== 'no';
  const code = fixes?.label === DEBT.name ? [] : ['coder', ...(size === 'small' ? [] : ['tester']), ...(risk === 'normal' ? [] : ['security', 'reviewer'])];
  const wanted = [...code, ...(documentation ? ['documentation'] : [])];
  const done = (role) => {
    const last = runs.filter((run) => run.role === role).sort((a, b) => a.startedAt - b.startedAt).at(-1);
    return last?.minutes != null && !last.failed && last.version === version;
  };
  return wanted.filter((role) => !done(role));
}

/** Those roles for an item. `debt` says that its documentation follows later. */
export function missingRoles({ number, record, debt }) {
  const plan = planOf(record, number);
  return neededRoles({ ...plan, docs: debt ? 'no' : plan.docs }, roundOf(record.state), record.state.fixes);
}

/** Says that an approved item still needs work of a role, or null. The user can have approved something else since the pull request was opened for review. */
export function rolesProblem({ item }) {
  const missing = missingRoles(item);
  return missing.length ? { code: 'roles', reason: `these roles have not finished with the approved documents of #${item.number}: ${missing.join(', ')}` } : null;
}

/**
 * Decides whether a pull request may be merged. Anything unknown means "wait".
 * @param pr as `describe` returns it; `item` is only looked at when it is there
 * @returns {{ action: 'merge' | 'wait' | 'ask', reason: string }}
 */
export function decide(pr, { reviewer, checks, maxRounds, documentation }) {
  const wait = (reason) => ({ action: 'wait', reason });
  const ask = (reason) => ({ action: 'ask', reason });
  if (pr.draft) return wait('draft');
  if (!pr.sameRepository) return wait('the branch is in a fork');
  if (pr.labels.includes('hold')) return wait('the "hold" label is set');

  const check = openCheck(pr.checks, checks);
  if (check) return wait(`the check "${check.name}" ${check.reason}`);
  const { clean, rounds } = reviewOf(pr.notes, pr.head, reviewer);
  if (!clean) {
    if (rounds >= maxRounds) return ask(`${rounds} review rounds without a clean result`);
    return wait('no clean review of the latest commit');
  }
  if (pr.unresolvedThreads > 0) return wait(`${pr.unresolvedThreads} review threads are open`);
  if (pr.changesRequested) return wait('a reviewer asked for changes');
  const problem = pr.item === undefined ? null : itemProblem(pr) ?? docsProblem(pr, documentation) ?? rolesProblem(pr);
  if (problem && !['none', 'other'].includes(problem.code)) return wait(problem.reason);
  const file = ruleFile(pr.files);
  if (file) return ask(`${file} sets the rules of this workflow`);
  if (pr.isCut) return ask('GitHub does not list every file it changes, and one of the others may set the rules');
  if (problem) return ask(problem.reason);
  return { action: 'merge', reason: 'clean review and green checks' };
}
