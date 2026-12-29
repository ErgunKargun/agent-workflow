/** The record of a work item as it stands in the body of a GitHub issue. Everything here is pure. */
import { createHash } from 'node:crypto';

/**
 * What a new record holds. `approvals` name the text they were given for, so a changed text ends them by itself.
 * `v` also stands for the headings and marks of the documents. Whoever changes them raises it, because an older reader would find no criteria in a new document and take it for done.
 */
export const EMPTY = { v: 2, type: 'feature', branch: null, approvals: {}, runs: [], retried: {}, blocked: null };

const TITLES = { request: 'Request', requirements: 'Requirements', design: 'Design', summary: 'Summary' };
const SECTIONS = Object.keys(TITLES);
const MARK = /^\s*<!-- (\/?agent-workflow:[^\n]*?) -->\s*$/;
/** GitHub refuses more than 65,536 characters. */
const LIMIT = 65_000;

/** Line endings, spaces at the end of a line and empty lines around the text say nothing, and github.com changes some of them. */
const plain = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');

export const fingerprint = (text) => createHash('sha256').update(plain(text)).digest('hex');

/** A short name for what the two documents say together, or null when one is missing. A run carries it, because its result is only good for the text it worked with. */
export const versionOf = ({ requirements, design }) => (requirements == null || design == null ? null : fingerprint(fingerprint(requirements) + fingerprint(design)).slice(0, 12));

/** The text of the issue. */
export function render(record) {
  const lines = [`<!-- agent-workflow:state ${JSON.stringify(record.state).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')} -->`, '> agent-workflow keeps this record. If the text below is changed by hand, its approval ends.'];
  for (const name of SECTIONS.filter((section) => record[section] != null)) {
    const text = plain(record[name]);
    if (text.split('\n').some((line) => MARK.test(line))) throw new Error(`${TITLES[name]} contains a mark of the record itself (<!-- agent-workflow:... -->). Change that line.`);
    lines.push('', `# ${TITLES[name]}`, `<!-- agent-workflow:${name} -->`, '', text, '', `<!-- /agent-workflow:${name} -->`);
  }
  const body = `${lines.join('\n')}\n`;
  if (body.length > LIMIT) throw new Error(`Together the two documents are longer than GitHub allows (${body.length} characters, at most ${LIMIT}). Split the item into smaller ones.`);
  return body;
}

/** @returns the record, or null when the text is none, is damaged or comes from a version that is not known here */
export function parse(body) {
  const lines = plain(body ?? '').split('\n');
  const marks = lines.map((line, at) => ({ at, name: MARK.exec(line)?.[1] })).filter(({ name }) => name);
  const [first, ...rest] = marks;
  if (first?.at !== 0 || !first.name.startsWith('agent-workflow:state ')) return null;
  let state;
  try {
    state = JSON.parse(first.name.slice('agent-workflow:state '.length));
  } catch {
    return null;
  }
  if (state?.v !== EMPTY.v || !Array.isArray(state.runs) || !state.approvals || typeof state.approvals !== 'object' || Array.isArray(state.approvals)) return null;
  const record = { state, request: null, requirements: null, design: null, summary: null };
  let next = 0; // Sections come in a fixed order and each at most once.
  for (let i = 0; i < rest.length; i += 2) {
    const [start, end] = [rest[i], rest[i + 1]];
    const at = SECTIONS.findIndex((name) => start.name === `agent-workflow:${name}`);
    if (at < next || end?.name !== `/agent-workflow:${SECTIONS[at]}`) return null;
    record[SECTIONS[at]] = plain(lines.slice(start.at + 1, end.at).join('\n'));
    next = at + 1;
  }
  return record;
}

/** The work item a pull request or another issue names in its text, or null. */
export const linkOf = (text) => Number(/^Work item: #([1-9]\d*)\s*$/m.exec(text ?? '')?.[1]) || null;

/**
 * The items whose documentation may follow later, from the open issues that are marked with this debt.
 * Anybody can open an issue and change its text, so only what the owner of the repository opened counts, as with work items.
 */
export const owed = (issues, owner) => issues.filter(({ user, pull_request: pull }) => !pull && user?.login?.toLowerCase() === owner.toLowerCase()).map(({ body }) => linkOf(body));

/** A work item, or null for any other issue. Only what the owner of the repository opened counts. `record` is null when it cannot be read. */
export function toWork({ number, title, body, html_url: url, state, state_reason: reason, user, pull_request: pull }, owner) {
  if (pull || user?.login?.toLowerCase() !== owner.toLowerCase() || !body?.includes('<!-- agent-workflow:')) return null;
  return { number, title, url, open: state === 'open', done: reason === 'completed', record: parse(body) };
}

/**
 * The pull request of an item: the merged one, else the open one, else the last that was closed. Undefined while there is none.
 * A session that may only push to one branch uses it for one item after the other. So the branch may have older ones, and newer ones that came after the merge.
 * @param pulls every pull request of its branch
 */
export function ownPull({ state: { earlier } }, pulls) {
  const own = pulls.filter(({ number }) => number > (earlier?.pull ?? 0)).sort((a, b) => b.number - a.number);
  return own.findLast((pull) => pull.merged_at) ?? own.find((pull) => pull.state === 'open') ?? own[0];
}

/** Which documents have an approval that was given for the text they hold now. */
export function approvals({ state, requirements, design }) {
  const given = state.approvals;
  const first = requirements !== null && given.requirements?.sha256 === fingerprint(requirements);
  // A design answers certain requirements. When they change, it has to be looked at again.
  return { requirements: first, design: first && design !== null && given.design?.sha256 === fingerprint(design) && given.design.requirements === given.requirements.sha256 };
}

/** Whether the user has checked the criteria no test covers, in this commit and as the requirements say today. */
export const confirmed = ({ state: { manual }, requirements }, commit) => Boolean(manual) && requirements !== null && manual.commit === commit && manual.sha256 === fingerprint(requirements);

/** The record with the approval of its present documents. */
export function approve(record, documents, at) {
  const given = documents.map((name) => [name, { sha256: fingerprint(record[name]), ...(name === 'design' && { requirements: fingerprint(record.requirements) }), at }]);
  return { ...record, state: { ...record.state, approvals: { ...record.state.approvals, ...Object.fromEntries(given) } } };
}
