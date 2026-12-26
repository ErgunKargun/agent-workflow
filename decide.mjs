/** Paths that define the rules themselves. An agent must not loosen its own gate, so a person merges these. */
const PROTECTED = [/^\.github\//, /(^|\/)AGENTS(\.override)?\.md$/, /(^|\/)CLAUDE\.md$/, /^LICENSE/];
const GREEN = new Set(['success', 'skipped', 'neutral']);
const CLEAN = /didn['’]t find any major issues/i;

/** The commit a reviewer's text is about, as a (possibly short) SHA. */
export const reviewedCommit = (body) => /reviewed commit:?\W{0,8}([0-9a-f]{7,40})\b/i.exec(body ?? '')?.[1]?.toLowerCase() ?? null;

const SUMMARY = /^<!-- codex-pull-request-review-summary -->\s*<!-- codex-review-state:v1 (\{.*\}) -->/;

/** The commit an automatic review found clean. Such a review posts no verdict text, only this state in its summary. */
function cleanInSummary(body) {
  const state = SUMMARY.exec(body ?? '')?.[1];
  if (!state) return null;
  try {
    const review = JSON.parse(state).code_review;
    return review?.status === 'completed' && review.has_any_findings === false ? review.commit_sha : null;
  } catch {
    return null; // An unreadable state is not a verdict, so the gate keeps waiting.
  }
}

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

  const own = pr.checks.filter((c) => c.name === requiredCheck);
  if (!own.length) return wait(`the check "${requiredCheck}" has not run`);
  if (!own.some((c) => c.conclusion === 'success')) return wait(`the check "${requiredCheck}" has not passed`);
  const red = pr.checks.find((c) => c.status !== 'completed' || !GREEN.has(c.conclusion));
  if (red) return wait(`the check "${red.name}" is not green`);

  const notes = pr.notes.filter((n) => n.author === reviewer);
  const rounds = new Set(notes.map((n) => n.commit ?? reviewedCommit(n.body)).filter(Boolean).map((sha) => sha.slice(0, 7))).size;
  const verdicts = notes.filter((n) => CLEAN.test(n.body ?? ''));
  const clean = notes.some((n) => cleanInSummary(n.body) === pr.head) || verdicts.some((n) => {
    const sha = reviewedCommit(n.body) ?? n.commit;
    return sha !== null && sha !== undefined && pr.head.startsWith(sha);
  });
  if (!clean) {
    if (rounds >= maxRounds) return ask(`${rounds} review rounds without a clean result`);
    return wait('no clean review of the latest commit');
  }
  if (pr.unresolvedThreads > 0) return wait(`${pr.unresolvedThreads} review threads are open`);
  if (pr.changesRequested) return wait('a reviewer asked for changes');
  const file = pr.files.find((f) => PROTECTED.some((p) => p.test(f)));
  if (file) return ask(`${file} sets the rules of this workflow`);
  return { action: 'merge', reason: 'clean review and green checks' };
}
