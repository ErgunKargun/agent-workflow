/** The approval of the two documents of a work item: from the draft on disk to the record, and what a role needs of it. */
import { card, example, KINDS, pathOf, planOf, readDesign, readDocument, readRequirements } from './documents.mjs';
import { ROLES } from './config.mjs';
import { currentBranch, git, locate } from './git.mjs';
import { changeSession, focusOf, readSession } from './project.mjs';
import { pullOf } from './pulls.mjs';
import { approvals, approve, fingerprint } from './record.mjs';
import { isSending, readRuns } from './runs.mjs';
import { failures } from './stage.mjs';
import { changeWork, entryOf, readWork, syncRuns } from './work.mjs';

/** The texts a card stands for. A design answers certain requirements, so its card stands for those as well. */
const printsOf = (record, kind) => Object.fromEntries(KINDS[kind === 'design' ? 'small' : kind].map((name) => [name, record[name] === null ? null : fingerprint(record[name])]));
/** Whether an answer to the card still means the texts in the record. */
const stands = (record, { kind, prints }) => JSON.stringify(printsOf(record, kind)) === JSON.stringify(prints) && (kind !== 'design' || approvals(record).requirements);

/** The card for the texts that are in the record now. */
function cardOf({ number, title, url, record }, kind) {
  const small = kind === 'small';
  const requirements = readRequirements(record.requirements, number, { small });
  return card({ kind, number, title, url, requirements, design: kind === 'requirements' ? null : readDesign(record.design, requirements.ids, { small }) });
}

/** Checks the drafts and puts them into the record. Returns null when these texts are approved already. */
async function prepare(project, { number }, kind) {
  const names = KINDS[kind];
  const small = kind === 'small';
  const texts = { requirements: readDocument(project.root, number, 'requirements'), design: readDocument(project.root, number, 'design') };
  const absent = names.filter((name) => texts[name] === null).map((name) => pathOf(number, name));
  if (absent.length) throw new Error([`Write this first: ${absent.join(', ')}`, ...(small ? Object.entries(example(number)).map(([name, text]) => `\nExample of ${name}.md for a small job:\n\n${text}`) : [])].join('\n'));
  const requirements = readRequirements(texts.requirements ?? '', number, { small });
  const problems = [
    ...(names.includes('requirements') ? requirements.problems.map((problem) => `requirements.md: ${problem}`) : []),
    ...(names.includes('design') ? readDesign(texts.design, requirements.ids, { small }).problems.map((problem) => `design.md: ${problem}`) : []),
  ];
  if (problems.length) throw new Error(`No card yet, the document has to be corrected first:\n- ${problems.join('\n- ')}`);

  const work = await changeWork(project, number, (record) => {
    if (kind === 'design' && !approvals({ ...record, requirements: texts.requirements }).requirements) throw new Error(`The requirements as they stand now are not approved. First: aw card ${number} requirements`);
    return { ...record, ...Object.fromEntries(names.map((name) => [name, texts[name]])) };
  });
  const given = approvals(work.record);
  return names.every((name) => given[name]) ? null : { about: { number, mark: `#${number}`, prints: printsOf(work.record, kind) }, question: cardOf(work, kind) };
}

/** A card for documents, see CARDS in cards.mjs. */
export const documentCard = (kind) => ({
  prepare: (project, wanted) => prepare(project, wanted, kind),

  async show(project, { number, prints }) {
    const work = await readWork(project, number);
    return work.record && stands(work.record, { kind, prints }) ? { question: cardOf(work, kind) } : { refused: `The text in the record of #${number} has changed since the card was prepared. Prepare it again: aw card ${number} ${kind}` };
  },

  async approve(project, { number, prints }) {
    await changeWork(project, number, (record) => {
      if (!stands(record, { kind, prints })) throw new Error('the text has changed while the card was open');
      return approve(record, KINDS[kind], new Date().toISOString());
    });
    return `The approval is in the record of #${number} (${KINDS[kind].map((name) => `${name}.md`).join(' and ')}). Next step: aw status ${number}`;
  },

  again: ({ number }) => `aw card ${number} ${kind}`,
  decline: ({ number }) => `#${number} was not approved. Put what the user wrote into the document, then prepare a new card. Nothing starts before the approval.`,
});

/** Whether a working copy shows the default branch with a commit in it and nothing of its own. */
const shows = (place, base, commit) => git(place.root, ['merge-base', '--is-ancestor', commit, 'HEAD']) !== null && git(place.root, ['rev-list', '--count', 'HEAD', '--not', `refs/remotes/origin/${base}`])?.trim() === '0';

/** How often each role failed in a row, see `failures` in stage.mjs. */
const failuresOf = ({ config }, runs, retried = {}) => Object.fromEntries(Object.keys(config.agents).map((role) => [role, failures(runs, role, retried[role])]));

/**
 * What a session works on, as far as the start of a role depends on it.
 * @returns null when nothing is selected, `{ problem }` when the item cannot be read, `{ portfolio, gone, sending }` or `{ refactor, current }` when the session is on one of these instead
 */
async function selected(project, session, place, current) {
  const known = readSession(project, session);
  // No record on GitHub counts the failures there, so the runs of this computer do.
  const failed = (key) => failuresOf(project, readRuns(project.folder).filter((run) => run[key] === known[key]).map((run) => entryOf(run)), known.retried);
  if (known?.portfolio) return { portfolio: known.portfolio, gone: locate(known.portfolio)?.root !== known.portfolio, sending: isSending(project.folder), failures: failed('portfolio') };
  if (known?.refactor) return { refactor: known.refactor, current, failures: failed('refactor') };
  if (!known?.work) return null;
  const number = known.work;
  try {
    const work = await syncRuns(project, number);
    const { open, record } = work;
    const { branch, blocked, runs, retried } = record.state;
    const small = planOf(record, number).size === 'small';
    if (small !== Boolean(known.small)) changeSession(project, session, { small });
    const pull = await pullOf(project, work);
    const merged = pull?.state === 'merged';
    const differs = (name) => record[name] === null || fingerprint(readDocument(place.root, number, name) ?? '') !== fingerprint(record[name]);
    return {
      number, open, blocked, branch, current, merged, shown: merged && shows(place, project.defaultBranch, pull.merge_commit_sha), approvals: approvals(record), differs: KINDS.small.filter(differs),
      failures: failuresOf(project, runs, retried), small,
    };
  } catch (error) {
    return { problem: error.message };
  }
}

/**
 * Everything checkStart in policy.mjs wants to know. A role that may not start anyway costs no request.
 * @param place the working copy the role would work in
 * @returns also `on`, what the session is on now. The role that starts belongs to that, whatever the session turns to until then
 */
export async function readStart(project, session, place, role) {
  const { config, errors, folder } = project;
  const possible = errors.length === 0 && role !== 'orchestrator' && ROLES.includes(role) && config.agents[role].enabled;
  const branch = currentBranch(place);
  const work = possible ? await selected(project, session, place, branch) : null;
  return { config, errors, role, runs: readRuns(folder), root: place.root, now: Date.now(), branch, on: focusOf(project, session), work };
}
