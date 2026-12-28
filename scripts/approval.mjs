/** The way from a draft on disk to an approval in the record. `aw card` prepares the card; only the hooks show it and write the answer down. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APPROVE, card, example, KINDS, pathOf, readDesign, readRequirements } from './documents.mjs';
import { ROLES } from './config.mjs';
import { currentBranch } from './git.mjs';
import { changeSession, readSession } from './project.mjs';
import { approvals, approve, fingerprint } from './record.mjs';
import { readRuns } from './runs.mjs';
import { failures } from './stage.mjs';
import { changeWork, planOf, readWork, syncRuns } from './work.mjs';

/** The text of a document in a working copy, or null when it is not there. */
export function readDocument(root, number, name) {
  try {
    return readFileSync(join(root, pathOf(number, name)), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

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

/**
 * Checks the drafts, puts them into the record and gets the card ready.
 * @param session the id of the session that will show it
 * @returns the card, or null when these texts are approved already
 */
export async function prepareCard(project, session, number, kind) {
  const names = KINDS[kind];
  const small = kind === 'small';
  const texts = { requirements: readDocument(project.root, number, 'requirements'), design: readDocument(project.root, number, 'design') };
  const absent = names.filter((name) => texts[name] === null).map((name) => pathOf(number, name));
  if (absent.length) throw new Error([`Önce yazılmalı: ${absent.join(', ')}`, ...(small ? Object.entries(example(number)).map(([name, text]) => `\nKüçük işte ${name}.md örneği:\n\n${text}`) : [])].join('\n'));
  const requirements = readRequirements(texts.requirements ?? '', number, { small });
  const problems = [
    ...(names.includes('requirements') ? requirements.problems.map((problem) => `requirements.md: ${problem}`) : []),
    ...(names.includes('design') ? readDesign(texts.design, requirements.ids, { small }).problems.map((problem) => `design.md: ${problem}`) : []),
  ];
  if (problems.length) throw new Error(`Kart hazırlanmadı, önce belge düzelmeli:\n- ${problems.join('\n- ')}`);

  const work = await changeWork(project, number, (record) => {
    if (kind === 'design' && !approvals({ ...record, requirements: texts.requirements }).requirements) throw new Error(`Gereksinimlerin bugünkü metni onaylı değil. Önce: aw card ${number} requirements`);
    return { ...record, ...Object.fromEntries(names.map((name) => [name, texts[name]])) };
  });
  const given = approvals(work.record);
  if (names.every((name) => given[name])) return null;
  changeSession(project, session, { card: { number, kind, prints: printsOf(work.record, kind) } });
  return cardOf(work, kind);
}

/** Options that would make the user believe that something was approved. */
const asksForApproval = ({ options }) => options?.some(({ label }) => /onayl|approv/i.test(label));

/**
 * Puts the card that `aw card` prepared in the place of the one the main session wrote.
 * @param id the tool call that shows the card
 * @returns {Promise<{ refused?: string, questions?: object[] } | null>} null for a question that is not about an approval
 */
export async function showCard(project, session, id, questions) {
  if (!questions.some(asksForApproval)) return null;
  const ready = readSession(project, session)?.card;
  if (!ready) return { refused: 'Onay kartını aw hazırlar: aw card <no> <requirements | design | small>. Bu soru bir onay kartı değilse seçeneğin adında "onayla" geçmesin.' };
  if (questions.length > 1 || !new RegExp(`#${ready.number}\\b`).test(questions[0].question)) return { refused: `Hazırlanan kart #${ready.number} için. Onu tek soru olarak, aw card çıktısındaki gibi göster.` };
  const work = await readWork(project, ready.number);
  if (!work.record || !stands(work.record, ready)) return { refused: `#${ready.number} kaydındaki metin kart hazırlandıktan sonra değişmiş. Yeniden hazırla: aw card ${ready.number} ${ready.kind}` };
  const question = cardOf(work, ready.kind);
  changeSession(project, session, { shown: { ...ready, id, question: question.question } });
  return { questions: [question] };
}

/**
 * Writes an approval into the record, if the user gave one for a text that is still the same.
 * @returns {Promise<string | null>} what the main session should know, or null when this was no approval card
 */
export async function takeAnswer(project, session, id, { answers, annotations } = {}) {
  const { shown } = readSession(project, session) ?? {};
  if (shown?.id !== id) return null;
  const { number, kind, question } = shown;
  if (answers?.[question] !== APPROVE || annotations?.[question]?.notes?.trim()) {
    changeSession(project, session, { shown: undefined, card: undefined });
    return `#${number} için onay verilmedi. Kullanıcının yazdığını belgeye işle, sonra yeni kart hazırla. Onay gelmeden hiçbir şey başlamaz.`;
  }
  changeSession(project, session, { shown: undefined });
  try {
    await changeWork(project, number, (record) => {
      if (!stands(record, shown)) throw new Error('metin, kart açıkken değişmiş');
      return approve(record, KINDS[kind], new Date().toISOString());
    });
  } catch (error) {
    return `#${number} için verilen onay kaydedilemedi: ${error.message}. Kullanıcıya söyle ve kartı yeniden göster: aw card ${number} ${kind}`;
  }
  changeSession(project, session, { card: undefined });
  return `Onay #${number} kaydına yazıldı (${KINDS[kind].map((name) => `${name}.md`).join(' ve ')}). Sıradaki adım: aw status ${number}`;
}

/**
 * The work item of a session as far as the start of a role depends on it.
 * @returns null when none is selected, `{ problem }` when it cannot be read
 */
async function selected(project, session, place, current) {
  const known = readSession(project, session);
  if (!known?.work) return null;
  const number = known.work;
  try {
    const { open, record } = await syncRuns(project, number);
    const { branch, blocked, runs, retried } = record.state;
    const small = planOf(record, number).size === 'small';
    if (small !== Boolean(known.small)) changeSession(project, session, { small });
    const differs = (name) => record[name] === null || fingerprint(readDocument(place.root, number, name) ?? '') !== fingerprint(record[name]);
    return {
      number, open, blocked, branch, current, approvals: approvals(record), differs: KINDS.small.filter(differs),
      failures: Object.fromEntries(Object.keys(project.config.agents).map((role) => [role, failures(runs, role, retried[role])])), small,
    };
  } catch (error) {
    return { problem: error.message };
  }
}

/**
 * Everything checkStart in policy.mjs wants to know. A role that may not start anyway costs no request.
 * @param place the working copy the role would work in
 */
export async function readStart(project, session, place, role) {
  const { config, errors, folder } = project;
  const possible = errors.length === 0 && role !== 'orchestrator' && ROLES.includes(role) && config.agents[role].enabled;
  const branch = currentBranch(place);
  return { config, errors, role, runs: readRuns(folder), root: place.root, now: Date.now(), branch, work: possible ? await selected(project, session, place, branch) : null };
}
