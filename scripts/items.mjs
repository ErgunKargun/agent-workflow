/** The commands of `aw` for work items: what they take and what they print. */
import { listRecords } from './after.mjs';
import { ITEM_CARDS, prepareCard, SHOW } from './cards.mjs';
import { needChoice } from './choose.mjs';
import { bullets, current, input, refuse, say, session, table, WAITS } from './cli.mjs';
import { defaults, ROLES } from './config.mjs';
import { cancel, commitDocs, finish, openPull, resume, start, wait } from './flow.mjs';
import { locate } from './git.mjs';
import { fileOn, hubOf, together } from './github.mjs';
import { checkPages, pagesOf } from './pages.mjs';
import { openUpdate } from './portfolio.mjs';
import { changeSession, focus, readProject, readSession } from './project.mjs';
import { readRefactor } from './refactor.mjs';
import { nextVersion, notesOf, readRelease, releaseProblems } from './release.mjs';
import { complain, fix, owe, test } from './repair.mjs';
import { catchUp, changeWork, createWork, listWork, readStage, readWork, syncRuns } from './work.mjs';

export const USAGE = `  aw new [fix|chore|docs] <title>
                                 opens a work item; reads the summary of the request from standard input
  aw card <no> <requirements|design|small|manual>
                                 checks the document, writes it into the record and prepares the approval card; manual asks
                                 for the criteria of a merged item that only the user can check
  aw start <no> [branch]         opens the branch of an approved item and commits the approved documents
  aw docs [no]                   checks the documentation pages; with the number of an item it commits them if they are in order
  aw pr <no> [title]             pushes the branch and opens or updates the draft pull request; reads the description from standard input
  aw pr <no> ready               opens the pull request for review once the needed roles are done
  aw status [no]                 shows the open items or the stage of one
  aw resume <no>                 takes an item into this session and prepares it to go on
  aw release [version]           shows what the release contains and what holds it up; with a version it prepares the card
  aw wait <no>                   waits until it is no longer the turn of GitHub; gives up when Codex does not start in
                                 15 minutes or nothing happens for half an hour
  aw test                        starts the tests that run after a merge again, on the default branch
  aw fix <no> <record> [branch]  opens the branch that corrects a defect or missing documentation of a merged item
  aw debt <no> <reason>          records documentation that cannot be written now; no release while the record is open
  aw defect <no> <title>         records a defect found by hand in a merged item; reads the description from standard input
  aw usage <no>                  shows the model, the time and the tokens of the roles
  aw block <no> [reason]         puts an item on hold; without a reason it goes on
  aw retry [no] <role>           lets a role try again; without a number for the portfolio and a refactoring
  aw done <no>                   closes a merged item; reads the summary from standard input
  aw cancel <no>                 gives an item up; closes its open pull request as well`;

const numberOf = (text) => (/^#?[1-9]\d*$/.test(text ?? '') ? Number(text.replace('#', '')) : refuse(`The number of a work item is needed.\n${USAGE}`));

/** The number, if this session is on that item. The rules for its roles look at the item of the session. */
function own(project, text) {
  const number = numberOf(text);
  const known = readSession(project, session);
  return known && known.work !== number ? refuse(`This session works on ${known.work ? `#${known.work}` : 'nothing'}. First: aw resume ${number}`) : number;
}

/** From now on this session works on the item. */
function select(project, number) {
  if (readSession(project, session)) focus(project, session, { work: number });
}

/** Prints a card for the main session. Returns false when there is nothing to ask. */
async function offer(project, kind, wanted) {
  if (!readSession(project, session)) refuse('An approval card can only be shown in an open session of Claude Code, Codex or GitHub Copilot.');
  const { question, text } = await prepareCard(project, session, kind, wanted) ?? {};
  if (question) say('The card is ready. Call the AskUserQuestion tool with exactly this:', JSON.stringify({ questions: [question] }, null, 2));
  if (text) say(SHOW, '', text);
  return Boolean(question ?? text);
}

const describe = ({ number, title, url }, { stage, waitsFor, why, next, pull }) => [
  `#${number} ${title}: ${stage}`, why, ...(waitsFor ? [`Waiting for: ${WAITS[waitsFor]}`] : []), ...(next ? [`Next step: ${next}`] : []), `Record: ${url}`, ...(pull ? [`PR: ${pull.url}`] : []),
];

/** Does something for every entry, a few at a time, so that GitHub does not see a flood. */
async function each(entries, action) {
  const done = [];
  for (let i = 0; i < entries.length; i += 4) done.push(...await Promise.all(entries.slice(i, i + 4).map(action)));
  return done;
}

/** What to do when waiting brought nothing. */
export const afterWaiting = (number, { stage, waitsFor, noReview }) => {
  if (stage === 'REVIEWING' && noReview) return `For 15 minutes Codex has not looked at the last commit. If nobody has written \`@codex review\` on the pull request for it, write that once and wait again. If somebody has, stop: aw block ${number} No review by Codex`;
  if (stage === 'REVIEWING') return `Codex has been reviewing for half an hour without a result. Wait once more; if there is still none, stop: aw block ${number} The review by Codex does not end`;
  if (stage === 'MERGED' && waitsFor === 'github') return `For half an hour no test has started. Start them and wait again: aw test, then aw wait ${number}`;
  if (stage === 'READY_TO_MERGE' && waitsFor === 'github') return 'All conditions are met, but for half an hour the gate has not merged. Look at the log of the gate on the Actions page and show the user the reason.';
  if (stage === 'PORTFOLIO_UPDATING' && waitsFor === 'github') return noReview
    ? 'For 15 minutes Codex has not looked at the last commit. If nobody has written `@codex review` on the portfolio pull request for it, write that once and wait again. If somebody has, tell the user; the release does not depend on it.'
    : 'No result for half an hour. Wait once more; if there is still none, tell the user; the release does not depend on it.';
  return waitsFor === 'github' ? 'Nothing has changed for half an hour. If a run is stuck on the Actions page, show it to the user, otherwise wait again.' : null;
};

const amount = (number) => (number ?? 'unknown').toLocaleString('en');

export const commands = {
  async new([first, ...rest]) {
    const typed = ['feature', 'fix', 'chore', 'docs'].includes(first) && rest.length > 0;
    const title = (typed ? rest : [first, ...rest]).join(' ').trim();
    if (!title) refuse(USAGE);
    const project = current();
    needChoice(project);
    const request = await input() || refuse('The summary of the request is empty. Give it on standard input.');
    const { number, url, found } = await createWork(project, { type: typed ? first : 'feature', title, request });
    select(project, number);
    say(found ? `There is already an open item with this title, no new one was opened: #${number}` : `Work item opened: #${number}`, url, `Next step: aw status ${number}`);
  },

  async card([no, kind]) {
    const project = current();
    const number = own(project, no);
    if (!ITEM_CARDS.includes(kind)) refuse(USAGE);
    if (!await offer(project, kind, { number })) say(`#${number}: ${kind === 'manual' ? 'no criterion is left to check by hand' : 'this text is approved already'}. Next step: aw status ${number}`);
  },

  async start([no, branch]) {
    const project = current();
    const number = own(project, no);
    const name = await start(project, number, branch);
    say(`Branch ${name} is ready. The approved documents are committed and pushed.`, `Next step: aw status ${number}`);
  },

  async docs([no]) {
    if (no) {
      const project = current();
      const number = own(project, no);
      const { files, problems } = await commitDocs(project, number);
      if (problems.length) refuse(`No documentation was committed, this has to be corrected first:\n${bullets(problems)}`);
      return say(files.length ? [`Checked and committed: ${files.join(', ')}`, `To push it: aw pr ${number}`] : 'There is no uncommitted documentation. The pages are in order.');
    }
    // This one also runs where no roles are set up, such as in the checks of this repository.
    const { root } = locate(process.cwd()) ?? refuse('This folder is not a Git repository.');
    const { config } = readProject({ dir: root, session }) ?? {};
    const paths = pagesOf(root, (config ?? defaults).agents.documentation.write);
    const { site, problems } = await checkPages(root, paths);
    if (problems.length) refuse(`The documentation has problems:\n${bullets(problems)}`);
    return say(`${site === null ? 'There is no Mintlify site.' : `The Mintlify site in ${site || 'the root folder'} is in order.`} No broken links in the other Markdown files.`);
  },

  async pr([no, ...rest]) {
    const project = current();
    const number = own(project, no);
    const ready = rest.length === 1 && rest[0] === 'ready';
    const pull = await openPull(project, number, { title: ready ? undefined : rest.join(' '), text: await input(), ready });
    say(`PR #${pull.number} ${ready ? 'is open for review' : pull.found ? 'is up to date' : 'was opened as a draft'}: ${pull.url}`, `Next step: aw status ${number}`);
  },

  async status([no]) {
    const project = current();
    if (no) {
      const work = await catchUp(project, await readWork(project, numberOf(no)));
      return say(describe(work, await readStage(project, work)));
    }
    const hub = hubOf(project);
    const [works, records, update, refactor] = await together([listWork(project), listRecords(hub), openUpdate(project), readRefactor(project)]);
    const rows = await each(works, async (found) => {
      const work = await catchUp(project, found);
      const { stage, waitsFor, why } = await readStage(project, work);
      return [`#${work.number} ${work.title.replaceAll('|', '\\|')}`, stage, WAITS[waitsFor], why];
    });
    say(works.length ? table(['Item', 'Stage', 'Waiting for', 'Why'], rows) : 'No open work items.');
    const loose = records.filter(({ item }) => !works.some(({ number }) => number === item));
    if (loose.length) say('', 'Records that hold up a release and belong to no open item. For each of them: aw new fix <title>', bullets(loose.map(({ number, title, url }) => `#${number} ${title}: ${url}`)));
    if (update && !rows.some(([, stage]) => stage === 'PORTFOLIO_UPDATING')) say('', `An update of the portfolio is not finished: #${update.number} (${update.release ?? 'its version cannot be read'}). To go on: aw portfolio`);
    if (refactor.pull) say('', `Refactoring pull request #${refactor.pull.number} is open: ${refactor.pull.url}`, `${refactor.why} ${refactor.next}`);
  },

  async resume([no, option]) {
    const project = current();
    const number = numberOf(no);
    const { work, notes } = await resume(project, session, number, { takeover: option === '--takeover' });
    select(project, number);
    say(describe(work, await readStage(project, work)), ...(notes.length ? ['', bullets(notes)] : []), '', 'Request:', work.record.request ?? 'not readable');
  },

  async wait([no]) {
    const project = current();
    const number = numberOf(no);
    const read = async () => catchUp(project, await readWork(project, number));
    const stage = await wait(async () => readStage(project, await read()));
    say(describe(await read(), stage), afterWaiting(number, stage) ?? []);
  },

  async test() {
    const url = await test(current());
    say(`The tests were started on the default branch${url ? `: ${url}` : '.'}`, 'To wait for their result with an item: aw wait <no>');
  },

  async fix([no, issue, branch]) {
    const project = current();
    const number = own(project, no);
    const record = numberOf(issue);
    const name = await fix(project, number, record, branch);
    say(`Branch ${name} is ready. The work that corrects record #${record} is done there, no new approval is needed.`, `Next step: aw status ${number}`);
  },

  async debt([no, ...rest]) {
    const number = numberOf(no);
    const { number: record, url, found } = await owe(current(), number, rest.join(' ').trim() || refuse('Say why the documentation cannot be written now: aw debt <no> <reason>'));
    say(found ? `#${number} has an open record already: #${record}` : `Record of the missing documentation opened: #${record}`, url, `Next step: aw status ${number}`);
  },

  async defect([no, ...rest]) {
    const number = numberOf(no);
    const title = rest.join(' ').trim() || refuse(USAGE);
    const { number: record, url, found } = await complain(current(), number, title, await input() || refuse('Say on standard input what was done, what was expected and what happened.'));
    say(found ? `There is already an open record of a defect with this title: #${record}` : `Record of the defect opened: #${record}`, url, `Next step: aw fix ${number} ${record}`);
  },

  async release([version]) {
    const project = current();
    if (version) return offer(project, 'release', { version });
    const hub = hubOf(project);
    const facts = await readRelease(hub, project.defaultBranch);
    const { last, commit, items } = facts;
    const next = nextVersion(facts);
    const problems = releaseProblems(facts, { version: next ?? '' }, project.rules);
    const notes = notesOf(await fileOn(hub, 'CHANGELOG.md', commit), next ?? '');
    return say(
      `Last version: ${last?.tag ?? 'none'}. Suggested next: ${next ?? 'none, the user chooses the number'}. With a breaking change the first number goes up; the user decides.`, '',
      items.length ? `Items in it:\n${bullets(items.map(({ number, title, pull }) => `#${number} ${title} (PR #${pull})`))}` : 'No merged item waits for a release.', '',
      ...(problems.length ? [`This has to be done first:\n${bullets(problems)}`] : [`Nothing holds it up. Prepare the card: aw release ${next}`]), '',
      notes ? `Release notes (CHANGELOG.md), together with GitHub's list of pull requests:\n\n${notes}` : 'CHANGELOG.md says nothing about this version; the notes will only be GitHub\'s list of pull requests.',
    );
  },

  async usage([no]) {
    const { number, title, record } = await syncRuns(current(), numberOf(no));
    const { runs } = record.state;
    if (runs.length === 0) return say(`No role has worked on #${number} yet.`);
    const rows = runs.map(({ role, model, effort, minutes, failed, tokens, env }) => [role, model ?? 'unknown', effort ?? 'unknown', env === 'cloud' ? 'cloud' : 'computer', minutes === null ? 'not finished' : `${minutes} min${failed ? ', failed' : ''}`, ...['in', 'cached', 'out'].map((key) => amount(tokens?.[key]))]);
    const read = runs.filter(({ tokens }) => tokens);
    const total = ['in', 'cached', 'out'].map((key) => amount(read.reduce((sum, { tokens }) => sum + tokens[key], 0)));
    return say(`#${number} ${title}`, '', table(['Role', 'Model', 'Effort', 'Where', 'Time', 'In', 'From the cache', 'Out'], rows), '',
      `Tokens that could be read: ${total[0]} in, ${total[1]} from the cache, ${total[2]} out.${read.length < runs.length ? ` ${runs.length - read.length} runs are unknown.` : ''} The main session and the review by Codex on GitHub are not included.`);
  },

  async block([no, ...rest]) {
    const number = numberOf(no);
    const reason = rest.join(' ').trim();
    await changeWork(current(), number, (record) => ({ ...record, state: { ...record.state, blocked: reason ? reason.replace(/([^.!?])$/, '$1.') : null } }));
    say(reason ? `#${number} is on hold. To go on: aw block ${number}` : `#${number} goes on. Next step: aw status ${number}`);
  },

  async retry([no, role = no]) {
    if (!ROLES.slice(1).includes(role)) refuse(`Name a role: ${ROLES.slice(1).join(', ')}`);
    const [project, now] = [current(), { [role]: Date.now() }];
    if (role === no) {
      // Without an item the session counts the tries.
      const { portfolio, refactor, retried } = readSession(project, session) ?? {};
      if (!portfolio && !refactor) refuse(`The number of a work item is needed: aw retry <no> ${role}`);
      changeSession(project, session, { retried: { ...retried, ...now } });
      return say(`${role} can try again.`);
    }
    const number = numberOf(no);
    await changeWork(project, number, (record) => ({ ...record, state: { ...record.state, retried: { ...record.state.retried, ...now } } }));
    return say(`${role} can try again for #${number}. Next step: aw status ${number}`);
  },

  async done([no]) {
    const number = numberOf(no);
    await finish(current(), number, await input());
    say(`#${number} is finished and closed.`);
  },

  async cancel([no]) {
    const number = numberOf(no);
    const { branch, pull } = await cancel(current(), number);
    say(`#${number} was given up.`, ...(pull ? [`Pull request #${pull} is closed.`] : []), ...(branch ? [`Branch ${branch} is still there.`] : []));
  },
};
