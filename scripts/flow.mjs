/** The steps of a work item from the approval to its end. Each one looks for what an interrupted try has left before it makes something. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { checkOut, commitFiles, list, look, openChanges, push, requireClean, requireIdle } from './branches.mjs';
import { KINDS, pathOf, readDocument } from './documents.mjs';
import { attempt, commitOf, currentBranch, fileAt, git, KEEP_IGNORED, locate } from './git.mjs';
import { api, placeOf } from './github.mjs';
import { allowed } from './globs.mjs';
import { DEBT, DEFECT } from './labels.mjs';
import { checkPages } from './pages.mjs';
import { closeRecord } from './portfolio.mjs';
import { checkHeadings, markReady, pullOf, pullsOf } from './pulls.mjs';
import { approvals, fingerprint } from './record.mjs';
import { alone, readRun } from './runs.mjs';
import { changeWork, readFacts, readStage, readWork, syncRuns, unchanged } from './work.mjs';

const MINUTE = 60_000;
const DOCUMENTS = KINDS.small;

/** "Change the e-mail" becomes "change-the-e-mail", and Turkish letters lose their marks. Long titles lose whole words. */
export const slug = (title) => title.toLocaleLowerCase('tr').replaceAll('ı', 'i').normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').replace(/^(.{1,40})(-.*)?$/, '$1').slice(0, 40);

export function branchName({ number, title, record: { state: { type } } }) {
  const name = slug(title);
  return `${type}/${type === 'feature' ? 'REQ-' : ''}${number}${name && `-${name}`}`;
}

/** How texts compare with the documents of a record: "same", "missing" or "other". Documents the record does not have are left out. */
const compare = ({ record }, read) => Object.fromEntries(DOCUMENTS.filter((name) => record[name] !== null).map((name) => {
  const text = read(name);
  return [name, text == null ? 'missing' : fingerprint(text) === fingerprint(record[name]) ? 'same' : 'other'];
}));
const onDisk = (root, work) => compare(work, (name) => readDocument(root, work.number, name));
/** The paths of the documents that are not "same", or only of those in a certain state. */
const pathsOf = ({ number }, states, wanted) => Object.entries(states).filter(([, state]) => (wanted ? state === wanted : state !== 'same')).map(([name]) => pathOf(number, name));

function write(root, { number, record }, name) {
  const path = join(root, pathOf(number, name));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${record[name]}\n`);
}

/** Switches the working copy. Git does not replace files it does not know, so drafts that say the same as the record make room and come back from there. */
async function switchTo(root, work, name, args) {
  const drafts = Object.entries(onDisk(root, work)).filter(([document, state]) => state === 'same' && git(root, ['ls-files', '--error-unmatch', '--', pathOf(work.number, document)]) === null);
  for (const [document] of drafts) rmSync(join(root, pathOf(work.number, document)));
  try {
    await attempt(root, `Could not switch to ${name}`, ['switch', '--quiet', KEEP_IGNORED, ...args]);
  } catch (error) {
    for (const [document] of drafts) write(root, work, document);
    throw error;
  }
}

/**
 * Checks out the branch of an item.
 * @param earlier what the branch was used for before, as the record has it. As long as nothing came after that, the branch goes on from the merged state
 */
async function openBranch(project, work, branch, earlier) {
  const { root } = project;
  const { name, main } = branch;
  await checkOut(project, branch, (args) => switchTo(root, work, name, args));
  if (!earlier || branch.own('HEAD') === 0 || commitOf(root, 'HEAD') !== earlier.head) return;
  // The merge has squashed these commits. One more takes over the content of the default branch, so nothing is rewritten and nothing comes twice.
  const next = git(root, ['commit-tree', `${main}^{tree}`, '-p', 'HEAD', '-p', main, '-m', `chore: continue ${name} from the merged state`])?.trim();
  if (!next) throw new Error('The commit could not be made. Are user.name and user.email set in Git?');
  await attempt(root, `${name} could not be moved to the present default branch`, ['merge', '--quiet', '--ff-only', KEEP_IGNORED, next]);
}

/** The item as it is now, if it is still open. */
export async function openWork(project, number) {
  const work = await syncRuns(project, number);
  if (!work.open) throw new Error(`#${number} is closed.`);
  return work;
}

/** The item as it is now, if its code may be worked on. */
export async function approvedWork(project, number) {
  const work = await openWork(project, number);
  const { blocked } = work.record.state;
  const given = approvals(work.record);
  if (blocked) throw new Error(`#${number} is on hold: ${blocked} If the user wants to go on: aw block ${number}`);
  if (!given.requirements || !given.design) throw new Error(`#${number} needs a valid approval of both documents. State: aw status ${number}`);
  return work;
}

/** The branch of an item, if this copy shows it. */
function ownBranch({ root }, { number, record: { state: { branch } } }) {
  if (branch && currentBranch(locate(root)) === branch) return branch;
  throw new Error(`The branch of #${number} is not checked out in this copy: aw ${branch ? 'resume' : 'start'} ${number}`);
}

/**
 * Gives an item its branch and writes that down.
 * @returns what is new in the record. `earlier` says how far an earlier use of the branch went: its last pull request and its last commit
 */
async function assign(project, work, { name, isUsed, tip }, fixes) {
  const { number } = work;
  const pulls = await pullsOf(project, name);
  // A session that may only push to one branch uses it again. Then nothing may be on it that is not merged. A merge that squashes leaves no trace of that in Git.
  if (isUsed && !pulls.some((pull) => pull.merged_at && pull.head.sha === tip)) throw new Error(`Branch ${name} exists already and has commits that are not merged. Give another name: aw ${fixes ? `fix ${number} ${fixes.number}` : `start ${number}`} <branch>`);
  const given = { branch: name, earlier: pulls.length ? { pull: Math.max(...pulls.map((pull) => pull.number)), head: tip } : undefined, ...(fixes && { fixes }) };
  await changeWork(project, number, (now) => ({ ...unchanged(work, now), state: { ...now.state, ...given } }));
  return given;
}

/**
 * Opens the branch of an approved item and commits the approved documents there. Called again, it brings changed documents to the branch.
 * Whoever calls it is `alone` in the working copy.
 * @param work the item as the caller has seen it
 * @param wanted a name for the branch, for sessions that may only push to a certain one
 * @param fixes for an item that is merged and gets another branch: the issue it is about, see `fix` in repair.mjs
 * @returns the name of the branch
 */
export async function startOn(project, work, wanted, fixes) {
  const { root } = project;
  const { number, record: { state: before } } = work;
  const known = fixes ? null : before.branch;
  if (known && wanted && wanted !== known) throw new Error(`The branch of #${number} is ${known}. An item has one branch only.`);
  requireClean(root);
  const other = pathsOf(work, onDisk(root, work), 'other');
  if (other.length) throw new Error(`${list(other)} in this copy is not the approved text. If the change is needed, get it approved, otherwise delete the file.`);

  const branch = await look(project, known ?? wanted ?? branchName(work));
  requireIdle(project, branch.name);
  // The record comes first. When the connection breaks after it, the next try knows whose branch it finds.
  const { earlier } = known ? before : await assign(project, work, branch, fixes);
  await openBranch(project, work, branch, earlier);
  for (const [name, state] of Object.entries(onDisk(root, work))) if (state !== 'same') write(root, work, name);
  const paths = DOCUMENTS.map((name) => pathOf(number, name));
  await attempt(root, 'The documents could not be added', ['add', '--', ...paths]);
  if (git(root, ['diff', '--cached', '--quiet', '--', ...paths]) === null) await attempt(root, 'The documents could not be committed', ['commit', '--quiet', '-m', `docs: add the approved documents of #${number}`, '--', ...paths]);
  await push(root, branch.name);
  return branch.name;
}

export const start = alone(async (project, number, wanted) => startOn(project, await approvedWork(project, number), wanted));

/**
 * Takes an item over into this session: its branch and its documents.
 * @param session the id of this session, or undefined in a terminal
 * @returns {Promise<{ work: object, notes: string[] }>} `notes` say what was left as it is
 */
export const resume = alone(async (project, session, number, { takeover = false } = {}) => {
  const { root, folder } = project;
  const work = await openWork(project, number);
  const mine = ({ id }) => session !== undefined && readRun(folder, id)?.session === session;
  const elsewhere = work.record.state.runs.find((r) => r.minutes === null && Date.now() - r.startedAt < 30 * MINUTE && !mine(r));
  if (elsewhere && !takeover) throw new Error(`${elsewhere.role} seems to be at work on #${number} in another session (${elsewhere.env === 'cloud' ? 'cloud' : 'computer'}, started ${Math.round((Date.now() - elsewhere.startedAt) / MINUTE)} minutes ago). If the user wants this session to take over: aw resume ${number} --takeover`);
  const notes = [];
  const { branch: name, earlier } = work.record.state;
  const changed = name ? openChanges(root) : [];
  if (changed.length) notes.push(`Branch ${name} was not updated, because this copy has changes that are not committed: ${list(changed)}. Ask the user what to do with them.`);
  else if (name) {
    const [branch, pull] = [await look(project, name), await pullOf(project, work)];
    // What is left to do for a merged item is about the default branch. No branch is checked out there, so nothing can be added to it by mistake.
    if (pull?.state === 'merged') {
      requireIdle(project);
      await switchTo(root, work, project.defaultBranch, ['--detach', branch.main]);
    } else if (branch.exists) await openBranch(project, work, branch, earlier);
  }
  for (const [document, state] of Object.entries(onDisk(root, work))) {
    if (state === 'missing') write(root, work, document);
    if (state === 'other') notes.push(`${pathOf(number, document)} differs from the text in the record and was left alone. If it is the new text, get it approved: aw card ${number} ${document}. If the one in the record counts, delete the file and run aw resume ${number}.`);
  }
  return { work, notes };
});

/**
 * Commits the documentation of an item once it is in order: every changed file the documentation role may write, also what an earlier try has left.
 * @returns {Promise<{ files: string[], problems: string[] }>} with problems nothing was committed
 */
export const commitDocs = alone(async (project, number) => {
  const { root, config } = project;
  ownBranch(project, await approvedWork(project, number));
  const files = openChanges(root).filter((path) => allowed(config.agents.documentation.write, path));
  const { problems } = await checkPages(root, files);
  if (files.length && problems.length === 0) await commitFiles(root, files, `docs: update the documentation of #${number}`);
  return { files, problems };
});

const PREFIX = { feature: 'feat', fix: 'fix', chore: 'chore', docs: 'docs' };

/**
 * Pushes the branch and opens its pull request as a draft, or updates the open one.
 * @param text the description; an open pull request keeps its own when this is empty
 * @param ready opens it for the review, once every role that is needed has done its work
 */
export const openPull = alone(async (project, number, { title, text = '', ready = false }) => {
  const { root } = project;
  const work = await approvedWork(project, number);
  const { type, fixes } = work.record.state;
  const branch = ownBranch(project, work);
  checkHeadings(text);
  const { pull, missing: roles } = await readFacts(project, work);
  if (pull?.state === 'merged') throw new Error(`Pull request #${pull.number} is merged: ${pull.url}`);
  if (pull?.state === 'closed') throw new Error(`Pull request #${pull.number} was closed without a merge: ${pull.url}. The user decides whether it is opened again.`);
  if (ready) {
    if (roles.length) throw new Error(`The pull request was not opened for review, these roles have not finished with the approved documents: ${roles.join(', ')}`);
    const changed = openChanges(root);
    const docs = changed.some((path) => allowed(project.config.agents.documentation.write, path));
    if (changed.length) throw new Error(`The pull request was not opened for review, there are changes that are not committed: ${list(changed)}.${docs ? ` To check and commit the documentation: aw docs ${number}` : ''}`);
    const other = pathsOf(work, compare(work, (name) => fileAt(root, 'HEAD', pathOf(number, name))));
    if (other.length) throw new Error(`The pull request was not opened for review, the branch lacks the approved text: ${list(other)}. To add it: aw start ${number}`);
  }
  if (!pull && !text) throw new Error('The description of the pull request is empty. Give it on standard input.');
  await push(root, branch);

  const { path, options } = placeOf(project);
  // The gate finds the work item by this line. A description that lost it gets it back.
  const body = text.trim() || (pull && !pull.linked ? pull.body ?? '' : null);
  const about = `Work item: #${number}${fixes ? `\nCorrects record: #${fixes.number}` : ''}`;
  const content = { ...(body !== null && { body: `${about}\n\n${body}\n` }), ...(title && { title }) };
  if (pull) {
    if (Object.keys(content).length) await api('PATCH', `${path}/pulls/${pull.number}`, content, options);
    if (ready && pull.draft) await markReady(project, pull.number);
    return { number: pull.number, url: pull.url, found: true };
  }
  const kind = fixes ? { [DEFECT.name]: 'fix', [DEBT.name]: 'docs' }[fixes.label] : PREFIX[type];
  const opened = await api('POST', `${path}/pulls`, { title: `${kind}: ${work.title}`, ...content, head: branch, base: project.defaultBranch, draft: !ready }, options).catch((error) => {
    throw error.status === 422 && /draft/i.test(error.message) ? new Error(`This repository cannot have draft pull requests; for private ones that depends on the GitHub plan. The branch was pushed. Open the pull request when the roles are done: aw pr ${number} ready`) : error;
  });
  return { number: opened.number, url: opened.html_url, found: false };
});

/** How many minutes a review may take to start. */
const START = 15;

/**
 * Waits as long as GitHub is at work. It looks once a minute and gives up after half an hour without news, or sooner when no review starts.
 * @param read says how things stand: `stage`, `waitsFor`, `why` and `noReview`
 */
export async function wait(read, { pause = () => sleep(MINUTE), times = 30 } = {}) {
  let last = await read();
  for (let unchanged = 0; last.waitsFor === 'github' && unchanged < (last.noReview ? Math.min(START, times) : times);) {
    await pause();
    const now = await read().catch((error) => { if (!error.passing) throw error; return last; });
    unchanged = now.stage === last.stage && now.why === last.why ? unchanged + 1 : 0;
    last = now;
  }
  return last;
}

/** Closes an item once nothing is left to do for it, with a summary for the user. */
export async function finish(project, number, summary) {
  const work = await readWork(project, number);
  if (!work.open) return;
  const { stage, why, next, portfolio } = await readStage(project, work);
  if (stage !== 'COMPLETED') throw new Error(`#${number} was not closed, it is at the stage ${stage}. ${why}${next ? ` Next step: ${next}` : ''}\nTo give an item up: aw cancel ${number}`);
  if (!summary) throw new Error('A short summary is needed. Give it on standard input.');
  // Its pull request is merged. GitHub closes no issue of another repository by itself.
  if (portfolio?.record) await closeRecord(project, portfolio.record);
  await changeWork(project, number, (now) => ({ ...unchanged(work, now), summary }), { state: 'closed', state_reason: 'completed' });
}

/** Gives an item up. Its branch stays, so nothing is lost. */
export async function cancel(project, number) {
  const { path, options } = placeOf(project);
  const work = await readWork(project, number);
  const { branch = null } = work.record?.state ?? {};
  const pull = await pullOf(project, work);
  if (pull?.state === 'open') await api('PATCH', `${path}/pulls/${pull.number}`, { state: 'closed' }, options);
  if (work.open) await api('PATCH', `${path}/issues/${number}`, { state: 'closed', state_reason: 'not_planned' }, options);
  return { branch, pull: pull?.state === 'open' ? pull.number : null };
}
