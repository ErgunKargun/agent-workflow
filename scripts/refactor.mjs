/** The work of the refactor role: a branch and a pull request of its own. No item stands behind it, so nothing here touches one, and the user merges it. */
import { checkOut, look, requireClean } from './branches.mjs';
import { commitOf, currentBranch, git, locate } from './git.mjs';
import { all, placeOf } from './github.mjs';
import { focus, readSession } from './project.mjs';
import { checkHeadings, findPull, readReview, sendPull } from './pulls.mjs';
import { alone, lastRun, unfinished } from './runs.mjs';
import { refactorStep } from './stage.mjs';
import { GATE } from './work.mjs';

/** The first line of the description. It tells these pull requests from all others, and it names no item, so the gate leaves the merge to the user. */
const MARK = 'Refactor: behaviour stays the same. No work item stands behind it, the user merges it.';
const same = (a, b) => a?.toLowerCase() === b.toLowerCase();

/** The open pull request of the role, or null. Whatever anybody else opened does not count. */
async function findOpen(project) {
  const { path, repository, owner, options } = placeOf(project);
  const pulls = await all(`${path}/pulls`, { state: 'open' }, options);
  return pulls.find(({ user, head, body }) => same(user?.login, owner) && same(head.repo?.full_name, repository) && /^Refactor: /.test(body ?? '')) ?? null;
}

/**
 * Where the refactoring stands.
 * @returns {Promise<{ pull: { number: number, title: string, url: string, branch: string } | null, waitsFor: string | null, why: string, next: string }>}
 */
export async function readRefactor(project) {
  const found = await findOpen(project);
  if (!found) return { pull: null, waitsFor: null, why: 'There is no open refactoring pull request.', next: 'aw refactor start' };
  const { number, title, html_url: url, head: { ref: branch }, draft } = found;
  return { pull: { number, title, url, branch }, ...refactorStep({ number, draft, ...(!draft && await readReview(project, found)) }, { ...GATE, checks: project.rules.checks }) };
}

/** Whether a pull request is about what is on a branch. A name that is used again still has its old ones. */
const isOn = (root, { tip, own }) => ({ state, head: { sha } }) => state === 'open' || (tip !== null && git(root, ['merge-base', '--is-ancestor', sha, tip]) !== null && own(sha) > 0);

/**
 * Opens a branch for the next refactoring. While the last one is still open there is no next one, and its branch is taken up instead.
 * So is that of one that was broken off before its pull request, also on another day.
 * @param name for a session that may only push to a certain branch
 * @param scheduled whether a schedule started this. Then the settings have to know of one, and it leaves alone what waits for somebody else
 * @returns the branch and whether something broken off goes on there, with what readRefactor says
 */
export const startRefactor = alone(async (project, session, { name, scheduled = false } = {}) => {
  const { root, config: { agents: { refactor: { enabled, mode } } }, environment, folder } = project;
  if (!enabled) throw new Error('The refactor role is off, so nothing starts. The user can switch it on: aw config set agents.refactor.enabled true');
  if (scheduled && mode !== 'scheduled') throw new Error('The settings know of no schedule for refactoring, so a scheduled run does nothing. The user stops the task on claude.ai/code/routines.');
  if (!readSession(project, session)) throw new Error('A refactoring is only done in an open session.');
  const state = await readRefactor(project);
  const { pull, waitsFor, why, next } = state;
  if (scheduled && pull && waitsFor !== 'orchestrator') throw new Error(`The last refactoring pull request is still open, and no new one begins before it is finished: ${pull.url}\n${why} ${next}`);
  requireClean(root);

  /** Whether a branch has commits of a refactoring that never got a pull request. Others that are not merged may belong to a feature. */
  const wasBrokenOff = async (branch) => branch.isUsed && Boolean(lastRun(folder, (run) => run.refactor === branch.name)) && !await findPull(project, branch.name, isOn(root, branch));
  const last = !pull && !name && lastRun(folder, (run) => run.refactor);
  let branch = last && await look(project, last.refactor);
  let goesOn = branch && await wasBrokenOff(branch);
  if (!goesOn) {
    branch = await look(project, pull?.branch ?? name ?? `${environment === 'cloud' ? 'claude/refactor-' : 'refactor/'}${new Date().toISOString().slice(0, 10)}`);
    goesOn = !pull && await wasBrokenOff(branch);
  }
  if (!pull && branch.isUsed && !goesOn) throw new Error(`Branch ${branch.name} has commits of other work. Give another name: aw refactor start <branch>`);
  await checkOut(project, branch);
  // Nobody is there to ask in a scheduled run, so it works as the settings say.
  focus(project, session, { refactor: branch.name, ...(scheduled && { chosen: true }) });
  return { branch: branch.name, goesOn, ...state };
});

/**
 * Sends the finished refactoring to the review.
 * @param text the description; an open pull request keeps its own when this is empty
 */
export const sendRefactor = alone(async (project, session, { title, text }) => {
  const { root, folder, defaultBranch: base } = project;
  const name = readSession(project, session)?.refactor;
  if (!name || currentBranch(locate(root)) !== name) throw new Error('No refactoring branch is checked out in this copy. First: aw refactor start');
  const branch = await look(project, name);
  const pull = await findPull(project, name, isOn(root, branch));
  if (pull && pull.state !== 'open') throw new Error(`Pull request #${pull.number} was ${pull.state === 'merged' ? 'merged' : 'closed without a merge'}: ${pull.url}. For a new refactoring: aw refactor start`);
  const run = lastRun(folder, (found) => found.refactor === name);
  // Without a run on this computer there may still be something to do: what an earlier session has pushed.
  if (run ? unfinished(run) : pull?.head.sha !== commitOf(root, 'HEAD')) throw new Error(`The refactoring was not sent, the role ${unfinished(run)}`);
  requireClean(root);
  if (branch.own('HEAD') === 0) throw new Error('The branch has no commit to send. If the role found nothing worth a change, tell the user.');
  checkHeadings(text);
  const words = text || (pull?.body ?? '').replaceAll('\r\n', '\n').replace(/^Refactor: .*\n+/, '').trim();
  if (!words) throw new Error('The description of the pull request is empty. Give it on standard input.');
  if (!pull && !title) throw new Error('A title is needed: aw refactor pr <title>');
  return sendPull(project, { folder: root, branch: name, base, pull, title: title && `refactor: ${title.replace(/^refactor: */i, '')}`, body: `${MARK}\n\n${words}\n` });
});
