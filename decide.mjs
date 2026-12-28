/** Paths that define the rules themselves. An agent must not loosen its own gate, so a person merges these. */
const PROTECTED = [/^\.github\//, /(^|\/)AGENTS(\.override)?\.md$/, /(^|\/)CLAUDE\.md$/, /^LICENSE/];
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
    head: pull.head.sha, draft: pull.draft, sameRepository: pull.head.repo?.full_name.toLowerCase() === repository.toLowerCase(), labels: pull.labels.map((l) => l.name),
    checks: [...checks, ...statuses.map((s) => ({ name: s.context, status: s.state === 'pending' ? 'in_progress' : 'completed', conclusion: s.state === 'success' ? 'success' : 'failure' }))],
    notes: [
      ...comments.map((c) => ({ author: c.user?.login, commit: null, body: c.body })),
      ...reviews.map((r) => ({ author: r.user?.login, commit: r.commit_id, body: r.body })),
    ],
    files: files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)),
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
 * Decides whether a pull request may be merged. Anything unknown means "wait".
 * @returns {{ action: 'merge' | 'wait' | 'ask', reason: string }}
 */
export function decide(pr, { reviewer, requiredCheck, maxRounds }) {
  const wait = (reason) => ({ action: 'wait', reason });
  const ask = (reason) => ({ action: 'ask', reason });
  if (pr.draft) return wait('draft');
  if (!pr.sameRepository) return wait('the branch is in a fork');
  if (pr.labels.includes('hold')) return wait('the "hold" label is set');

  const check = openCheck(pr.checks, [requiredCheck]);
  if (check) return wait(`the check "${check.name}" ${check.reason}`);
  const { clean, rounds } = reviewOf(pr.notes, pr.head, reviewer);
  if (!clean) {
    if (rounds >= maxRounds) return ask(`${rounds} review rounds without a clean result`);
    return wait('no clean review of the latest commit');
  }
  if (pr.unresolvedThreads > 0) return wait(`${pr.unresolvedThreads} review threads are open`);
  if (pr.changesRequested) return wait('a reviewer asked for changes');
  const file = ruleFile(pr.files);
  if (file) return ask(`${file} sets the rules of this workflow`);
  return { action: 'merge', reason: 'clean review and green checks' };
}
