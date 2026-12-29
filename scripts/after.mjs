/** What GitHub knows about a work item whose pull request is merged. `hub` is the repository, see hubOf in github.mjs. */
import { readRequirements } from './documents.mjs';
import { together, unlessMissing } from './github.mjs';
import { DEBT, DEFECT } from './labels.mjs';
import { confirmed, linkOf } from './record.mjs';

/** The workflow that runs on the default branch after every merge, and the one that makes a release. */
export const TESTS = 'post-merge.yml';
export const RELEASE = 'release.yml';

/** Whether a commit is part of another one. */
export const contains = async (hub, holder, commit) => holder === commit || ['ahead', 'identical'].includes((await hub.get(`/compare/${commit}...${holder}`)).status);

/** The last release with the commit its tag points to and the date of that commit, or null before the first one. */
export async function latestRelease(hub) {
  const latest = await unlessMissing(hub.get('/releases/latest'));
  return latest && { tag: latest.tag_name, url: latest.html_url, at: latest.created_at, commit: (await hub.get(`/commits/tags/${encodeURIComponent(latest.tag_name)}`)).sha };
}

/** The runs of a workflow, newest first, or null when the project has no such workflow. */
export const runsOf = (hub, workflow, query) => unlessMissing(hub.all(`/actions/workflows/${workflow}/runs`, query, (page) => page.workflow_runs));

/**
 * What runs of the tests say together. One good run is enough.
 * @param belongs whether a run counts
 * @returns {Promise<{ state: 'unknown' | 'none' | 'running' | 'passed' | 'failed', url?: string }>} `unknown` when the project has no workflow for them
 */
export async function verdict(runs, belongs = () => true) {
  if (!runs) return { state: 'unknown' };
  for (const [state, wanted] of [
    ['passed', ({ conclusion }) => conclusion === 'success'],
    ['running', ({ status }) => status !== 'completed'],
    ['failed', ({ status, conclusion }) => status === 'completed' && !['success', 'cancelled', 'skipped', 'stale'].includes(conclusion)],
  ]) for (const run of runs.filter(wanted)) if (await belongs(run)) return { state, url: run.html_url };
  return { state: 'none' };
}

/** The open issues that hold up a release, whoever opened them, with the work item each one names. A title from anybody else is not passed on, because it is read by an agent. */
export async function listRecords(hub) {
  const known = [hub.owner.toLowerCase(), 'github-actions[bot]'];
  const lists = await together([DEFECT, DEBT].map(({ name }) => hub.all('/issues', { state: 'open', labels: name })));
  return lists.flatMap((issues, i) => issues.filter((issue) => !issue.pull_request).map(({ number, title, html_url: url, body, user }) => ({
    number, title: known.includes(user.login.toLowerCase()) ? title : 'a record somebody else opened', url, label: [DEFECT, DEBT][i].name, item: linkOf(body),
  })));
}

/** The criteria only the user can check that nobody has checked in this commit. */
export const unchecked = ({ number, record }, commit) => (confirmed(record, commit) ? [] : readRequirements(record.requirements ?? '', number).criteria.filter(({ marks }) => marks.includes('manual')));

/**
 * How far the release of a merged commit is.
 * @param production whether a release goes on to production, which the same workflow does
 * @returns {Promise<{ state: 'none' | 'running' | 'waiting' | 'failed' | 'lost' | 'done', tag?: string, url?: string, out: boolean }>} `out` when the release itself exists, `waiting` when the user has to agree on GitHub, `lost` when nothing shows how production went
 */
export async function releaseOf(hub, branch, { sha, at }, production) {
  const last = await latestRelease(hub);
  const out = Boolean(last) && await contains(hub, last.commit, sha);
  if (out && !production) return { state: 'done', tag: last.tag, url: last.url, out };
  const runs = await runsOf(hub, RELEASE, { branch, created: `${at}..*` }) ?? [];
  const run = out ? runs.find(({ display_title: title }) => title === last.tag) : runs[0];
  if (!run) return out ? { state: 'lost', tag: last.tag, url: last.url, out } : { state: 'none', out };
  const state = run.status === 'waiting' ? 'waiting' : run.status !== 'completed' ? 'running' : run.conclusion !== 'success' ? 'failed' : out ? 'done' : 'none';
  return { state, tag: run.display_title, url: run.html_url, out };
}

/**
 * @param pull the merged pull request of the item, as readPull in work.mjs returns it
 * @param rules the settings the workflows go by
 * @returns what `stageOf` needs from then on. `others` are the records that belong to other items, `release` is null for an item that needs none
 */
export async function readAfter(hub, branch, { number, record }, { merged }, { release }) {
  const runs = await runsOf(hub, TESTS, { branch, created: `${merged.at}..*` });
  const [tests, records, out] = await together([
    // Another merge may have come a moment earlier, and its run a moment later.
    verdict(runs, (run) => contains(hub, run.head_sha, merged.sha)), listRecords(hub),
    release.enabled && ['feature', 'fix'].includes(record.state.type) ? releaseOf(hub, branch, merged, release.production) : null,
  ]);
  const own = records.filter(({ item }) => item === number);
  return {
    tests, defects: own.filter(({ label }) => label === DEFECT.name), debts: own.filter(({ label }) => label === DEBT.name), others: records.filter(({ item }) => item !== number),
    manual: unchecked({ number, record }, merged.sha).map(({ id }) => id), release: out,
  };
}
