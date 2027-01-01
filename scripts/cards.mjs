/** The cards on which the user decides. `aw` prepares a card; only the hooks show it and do what the answer says. */
import { randomBytes } from 'node:crypto';
import { documentCard } from './approval.mjs';
import { RELEASE, runsOf, unchecked } from './after.mjs';
import { api, hubOf, placeOf, together } from './github.mjs';
import { isTyped } from './harness.mjs';
import { changeSession, readSession } from './project.mjs';
import { pullOf } from './pulls.mjs';
import { fingerprint } from './record.mjs';
import { readRelease, releaseProblems } from './release.mjs';
import { APPROVE, APPROVING, manualQuestion, permissionQuestion, releaseQuestion, typedCard } from './spoken.mjs';
import { changeWork, readWork } from './work.mjs';

/** The criteria of a merged item that only the user can check, or null when none is left. */
async function manualCheck(project, number) {
  const work = await readWork(project, number);
  const pull = await pullOf(project, work);
  if (!work.open || pull?.state !== 'merged') throw new Error(`#${number} is not a merged item that is still open. Only what is merged is checked by hand.`);
  const commit = pull.merge_commit_sha;
  const criteria = unchecked(work, commit);
  if (criteria.length === 0) return null;
  return {
    about: { number, mark: `#${number}`, commit, sha256: fingerprint(work.record.requirements) },
    question: manualQuestion({ number, title: work.title, url: work.url, criteria }),
  };
}

/** The release as it would come out now. Throws with every reason that speaks against it. */
async function releaseCheck(project, { version, commit }) {
  const hub = hubOf(project);
  const [facts, runs] = await together([readRelease(hub, project.defaultBranch), runsOf(hub, RELEASE, { branch: project.defaultBranch })]);
  const running = runs?.find(({ status }) => status !== 'completed');
  const problems = [
    ...releaseProblems(facts, { version, commit }, project.rules),
    ...(!runs ? ['The project has no release.yml that makes the release: aw init'] : []), ...(running ? [`A release is being prepared already: ${running.html_url}`] : []),
  ];
  if (problems.length) throw new Error(`${version} cannot come out:\n- ${problems.join('\n- ')}`);
  const { repository } = placeOf(project);
  const { last, items } = facts;
  const changes = last ? `compare/${encodeURIComponent(last.tag)}...${facts.commit}` : `commits/${facts.commit}`;
  return {
    about: { version, mark: `v${version}`, commit: facts.commit },
    question: releaseQuestion({ version, items, production: project.rules.release.production, url: `https://github.com/${repository}/${changes}` }),
  };
}

/** Lets a check answer the question of `show`: the card, or why there is none any more. */
const shown = async (check, isSame, again) => {
  const found = await check;
  return found && isSame(found.about) ? { question: found.question } : { refused: `Something has changed since the card was prepared. Prepare it again: ${again}` };
};

/**
 * What every kind of card does:
 * - `prepare` checks what will be asked for and returns `{ about, question }`, or null when nothing is left to ask. `about` is kept in the session; its `mark` has to stand in the question
 * - `show` reads everything again and returns `{ question }`, or `{ refused }` when it is not the same any more
 * - `approve` does what the user agreed to and returns what the main session should know
 * - `again` is the command that prepares the card anew, `decline` what to do with any other answer
 */
const CARDS = {
  requirements: documentCard('requirements'), design: documentCard('design'), small: documentCard('small'),

  manual: {
    prepare: (project, { number }) => manualCheck(project, number),
    show: (project, about) => shown(manualCheck(project, about.number), ({ commit, sha256 }) => commit === about.commit && sha256 === about.sha256, CARDS.manual.again(about)),
    async approve(project, { number, commit, sha256 }) {
      await changeWork(project, number, (record) => {
        if (fingerprint(record.requirements ?? '') !== sha256) throw new Error('the requirements have changed while the card was open');
        return { ...record, state: { ...record.state, manual: { sha256, commit, at: new Date().toISOString() } } };
      });
      return `The user's check is in the record of #${number}. Next step: aw status ${number}`;
    },
    again: ({ number }) => `aw card ${number} manual`,
    decline: ({ number }) => `The user did not accept the criteria of #${number}. If they saw a problem, record what they wrote: aw defect ${number} <title>. If they have not tried it yet, show the card again later: aw card ${number} manual`,
  },

  release: {
    prepare: releaseCheck,
    show: (project, about) => shown(releaseCheck(project, about), () => true, CARDS.release.again(about)),
    async approve(project, { version, commit }) {
      await releaseCheck(project, { version, commit });
      const { path, options } = placeOf(project);
      const run = await api('POST', `${path}/actions/workflows/${RELEASE}/dispatches`, { ref: project.defaultBranch, inputs: { version, commit }, return_run_details: true }, options);
      return `v${version} is being prepared${run ? `: ${run.html_url}` : ''}. To wait for the result with one of its items: aw wait <no>`;
    },
    again: ({ version }) => `aw release ${version}`,
    decline: ({ version }) => `v${version} was not released. Do what the user wrote. If they want the release again: aw release ${version}`,
  },

  /** A command that needs the user's yes, in a program whose hook cannot ask. `uses` says how often it may be tried then: in Codex the first try can fail in its sandbox. */
  command: {
    prepare: ({ root }, { command, cwd, uses, reason }) => ({ about: { mark: 'izin', command, cwd, uses }, question: permissionQuestion(reason, command, cwd === root ? null : cwd) }),
    show: () => ({}),
    approve(project, { command, cwd, uses }, session) {
      changeSession(project, session, { granted: { command, cwd, uses } });
      return 'The user agreed. Run the same command again, without any change.';
    },
    again: () => 'run the command again',
  },
};
/** The cards about one work item. */
export const ITEM_CARDS = Object.keys(CARDS).filter((kind) => !['release', 'command'].includes(kind));

/** What the user writes to approve a card. */
const phraseOf = ({ mark, code }) => `${APPROVE} ${mark.replace('#', '')}-${code}`;
const plain = (text) => text.toLowerCase().replace(/["'`*.!]/g, '').replace(/\s+/g, ' ').trim();

/** What the main session does with a card in text form. */
export const SHOW = 'The card is ready. Show the user the text below, all of it and without a change, and end your turn. Only their own next message can approve it.';

/**
 * Gets a card ready for the session that will show it.
 * @returns {Promise<{ question: object } | { text: string } | null>} the question for Claude Code or the text for any other program; null when nothing is left to ask
 */
export async function prepareCard(project, session, kind, wanted) {
  const ready = await CARDS[kind].prepare(project, wanted);
  if (!ready) return null;
  const card = { kind, ...ready.about, ...(isTyped(readSession(project, session)) && { code: randomBytes(2).toString('hex') }) };
  changeSession(project, session, { card });
  return card.code ? { text: typedCard(ready.question, phraseOf(card)) } : { question: ready.question };
}

/** Options that would make the user believe that something was approved. */
const asksForApproval = ({ options: choices }) => choices?.some(({ label }) => APPROVING.test(label));
/** Whether a question is about a card, whose mark is a number such as "#12" or "v1.3.0". */
const names = (question, mark) => new RegExp(`(?<![\\w#])${mark.replaceAll('.', '\\.')}(?!\\w|\\.\\d)`).test(question);

/**
 * Puts the card that `aw` prepared in the place of the one the main session wrote.
 * @param id the tool call that shows the card
 * @returns {Promise<{ refused?: string, questions?: object[] } | null>} null for a question that is not about an approval
 */
export async function showCard(project, session, id, questions) {
  if (!questions.some(asksForApproval)) return null;
  const known = readSession(project, session);
  if (isTyped(known)) return { refused: 'Only what the user writes approves a card here, so no option may be called "approve" or "onayla". Show the text that aw printed and end your turn.' };
  const ready = known?.card;
  if (!ready) return { refused: 'aw prepares the approval card: aw card <no> <requirements | design | small | manual> or aw release <version>. If this question is no approval card, no option may be called "approve" or "onayla".' };
  if (questions.length > 1 || !names(questions[0].question, ready.mark)) return { refused: `The card that is ready is for ${ready.mark}. Show it as the only question, exactly as aw printed it.` };
  const { refused, question } = await CARDS[ready.kind].show(project, ready);
  if (refused) return { refused };
  changeSession(project, session, { shown: { ...ready, id, question: question.question } });
  return { questions: [question] };
}

/**
 * Does what the user agreed to, if that is still what the card showed.
 * @returns {Promise<string | null>} what the main session should know, or null when this was no card of ours
 */
export async function takeAnswer(project, session, id, { answers, annotations } = {}) {
  const { shown: open } = readSession(project, session) ?? {};
  if (open?.id !== id) return null;
  const { kind, question } = open;
  const agreed = answers?.[question] === APPROVE && !annotations?.[question]?.notes?.trim();
  changeSession(project, session, { shown: undefined, ...(!agreed && { card: undefined }) });
  return agreed ? carryOut(project, session, open) : CARDS[kind].decline(open);
}

/** Does what a card is about. When that fails the card stays, so it can be shown again. */
async function carryOut(project, session, card) {
  const { kind, mark } = card;
  try {
    const text = await CARDS[kind].approve(project, card, session);
    changeSession(project, session, { card: undefined });
    return text;
  } catch (error) {
    return `The approval of ${mark} could not be recorded: ${error.message}. Tell the user and show the card again: ${CARDS[kind].again(card)}`;
  }
}

/**
 * Takes an approval that the user typed. It counts only when the turn that prepared the card had ended, because what comes earlier can have been sent by a program of that turn.
 * @returns {Promise<string | null>} what the main session should know, or null when the message has nothing to do with the card
 */
export async function takePhrase(project, session, prompt) {
  const { card } = readSession(project, session) ?? {};
  if (!card?.code) return null;
  const { kind, mark } = card;
  const [phrase, again] = [phraseOf(card), CARDS[kind].again(card)];
  if (plain(prompt) !== plain(phrase)) return APPROVING.test(prompt) ? `This message does not approve the card for ${mark}, which is still open. If the user means to approve it, they have to write exactly: ${phrase}` : null;
  const { refused } = card.waiting ? await CARDS[kind].show(project, card) : { refused: `The approval of ${mark} came before the turn with the card had ended, so it does not count. Prepare the card again, show it and end your turn: ${again}` };
  if (!refused) return carryOut(project, session, card);
  changeSession(project, session, { card: undefined });
  return refused;
}

/** Notes the end of a turn. From now on a message comes from the user, and a permission that was not used is over. */
export function turnEnded(project, session) {
  changeSession(project, session, (known) => {
    const { card, granted } = known ?? {};
    return granted || (card?.code && !card.waiting) ? { granted: undefined, ...(card && { card: { ...card, waiting: true } }) } : null;
  });
}

/** Uses up a permission the user gave for exactly this command in this folder. */
export function isGranted(project, session, { command, cwd }) {
  let isMeant = false;
  // Several hooks can ask at the same moment, so looking and counting are one step.
  changeSession(project, session, (known) => {
    const granted = known?.granted;
    isMeant = granted?.command === command && granted.cwd === cwd && granted.uses > 0;
    return isMeant ? { granted: { ...granted, uses: granted.uses - 1 } } : null;
  });
  return isMeant;
}
