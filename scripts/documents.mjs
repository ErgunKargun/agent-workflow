/** Reads and checks the two documents of a work item, and writes the card that asks for their approval. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { versionOf } from './record.mjs';
import { documentQuestion } from './spoken.mjs';

/** The headings a document of a normal job has. The role texts name the same ones. */
export const HEADINGS = {
  requirements: ['Goal and users', 'Behaviour today', 'Requirements', 'Acceptance criteria', 'Business rules', 'Security', 'Performance', 'Data', 'Outside services', 'Simultaneous use', 'Compatibility', 'Errors and edge cases', 'Constraints', 'Assumptions', 'Open questions', 'Risks', 'Out of scope', 'Definition of done'],
  design: ['Affected parts', 'Options and decisions', 'Interface and data changes', 'Migration and rollback', 'Tasks', 'Dependencies', 'Documentation', 'Risk level'],
};
/** The heading each kind of entry is written under. Elsewhere an entry is only mentioned. */
const HOMES = { REQ: 'Requirements', AC: 'Acceptance criteria', BR: 'Business rules' };
const VALUES = { size: ['small', 'normal'], risk: ['normal', 'high'], docs: ['yes', 'no'] };

/** The lines that count: examples in code blocks are none. */
function linesOf(text) {
  let fence = null;
  return text.replace(/\r\n?/g, '\n').split('\n').filter((line) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = null;
      return false;
    }
    fence = mark ?? null;
    return !mark;
  });
}

const heading = (line) => {
  const [, marks, name] = /^(#{1,6})\s+(.+?)[\s#]*$/.exec(line) ?? [];
  return marks ? { level: marks.length, name: name.replace(/^\d+[.)]\s*/, '').toLowerCase() } : null;
};

/** The lines below a heading, up to the next one of the same or a higher level. The title of the document may have the name of a section. */
function section(lines, name) {
  const found = lines.flatMap((line, at) => (heading(line)?.name === name.toLowerCase() ? [{ at, level: heading(line).level }] : []));
  const start = found.find(({ level }) => level > 1) ?? found[0];
  if (!start) return [];
  const end = lines.findIndex((line, i) => i > start.at && heading(line)?.level <= start.level);
  return lines.slice(start.at + 1, end < 0 ? lines.length : end);
}

/** What stands under a heading of a document. */
export const textUnder = (text, name) => section(linesOf(text), name).join('\n');

/** How many points a section makes. "none" is no point, also with a reason in brackets. A text without a list is one. */
function count(lines) {
  const items = lines.map((line) => /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line)?.[1]).filter(Boolean);
  const texts = items.length ? items : [lines.join(' ').trim()].filter(Boolean);
  return texts.filter((text) => !/^none\s*(\([^()]*\))?[^\p{L}\p{N}]*$/iu.test(text)).length;
}

const entriesIn = (lines) => lines.flatMap((line) => {
  const [, id, kind, item, rest] = /^\s*[-*+]\s+\**((REQ|AC|BR)-(\d+)-\d+)\b(.*)$/.exec(line) ?? [];
  return id ? [{ id, kind, item: Number(item), rest }] : [];
});

function missingHeadings(lines, wanted) {
  const found = new Set(lines.map((line) => heading(line)?.name));
  const missing = wanted.filter((name) => !found.has(name.toLowerCase()));
  return missing.length ? [`Missing headings: ${missing.join(', ')}`] : [];
}

/**
 * @param number the number of the work item, which every entry carries
 * @param options.small a small job may leave out headings
 * @returns {{ problems: string[], ids: string[], criteria: { id: string, requirements: string[], marks: string[], text: string }[], counts: Record<string, number> }}
 */
export function readRequirements(text, number, { small = false } = {}) {
  const lines = linesOf(text);
  const problems = small ? [] : missingHeadings(lines, HEADINGS.requirements);
  const of = (kind) => entriesIn(section(lines, HOMES[kind])).filter((entry) => entry.kind === kind);
  const entries = Object.keys(HOMES).flatMap(of);
  const ids = of('REQ').map(({ id }) => id);
  if (ids.length === 0) problems.push(`There is no requirement. The form: "- REQ-${number}-1 ..."`);
  for (const { id, item } of entries) if (item !== number) problems.push(`${id} carries the number of another item; this one is #${number}`);
  for (const id of new Set(entries.map((entry) => entry.id).filter((id, i, all) => all.indexOf(id) !== i))) problems.push(`${id} is written twice`);
  for (const { id, kind } of entriesIn(lines)) if (!entries.some((entry) => entry.id === id)) problems.push(`${id} does not stand under the heading "${HOMES[kind]}"`);
  const covered = new Set();
  const criteria = of('AC').map(({ id, rest }) => ({
    id, requirements: rest.match(/REQ-\d+-\d+/g) ?? [], marks: [...rest.matchAll(/\[(test|post-merge|manual)\]/g)].map(([, mark]) => mark),
    text: rest.replace(/\([^()]*REQ-\d+-\d+[^()]*\)|REQ-\d+-\d+|\[(test|post-merge|manual)\]/g, '').replace(/^[\s*:.,-]+/, '').trim(),
  }));
  for (const { id, requirements: named, marks } of criteria) {
    named.forEach((name) => covered.add(name));
    if (named.length === 0) problems.push(`${id} names no requirement, for example (REQ-${number}-1)`);
    for (const name of named.filter((wanted) => !ids.includes(wanted))) problems.push(`${id} names the requirement ${name}, which does not exist`);
    if (marks.length === 0) problems.push(`${id} does not say how it is checked: [test], [post-merge] or [manual]`);
  }
  for (const id of ids.filter((name) => !covered.has(name))) problems.push(`${id} has no acceptance criterion`);
  const points = (name) => count(section(lines, name));
  return { problems, ids, criteria, counts: { requirements: ids.length, criteria: criteria.length, rules: of('BR').length, assumptions: points('Assumptions'), risks: points('Risks'), questions: points('Open questions') } };
}

/**
 * @param ids the requirements the design has to answer
 * @param options.small whether the card is asked for as a small job
 * @returns {{ problems: string[], size?: string, risk?: string, docs?: string, tasks: number }}
 */
export function readDesign(text, ids, { small = false } = {}) {
  const [, header = '', body = text] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text) ?? [];
  const values = Object.fromEntries(Object.entries(VALUES).map(([key, allowed]) => {
    const value = new RegExp(`^${key}:\\s*(\\S+)\\s*$`, 'm').exec(header)?.[1];
    return [key, allowed.includes(value) ? value : undefined];
  }));
  const problems = Object.entries(VALUES).filter(([key]) => !values[key]).map(([key, allowed]) => `The design must begin with "${key}: ${allowed.join(' | ')}" between "---" lines`);
  if (small && values.size === 'normal') problems.push('For the card of a small job the design must say size: small');
  if (!small && values.size === 'small') problems.push('The design says size: small. The card of a small job: aw card <no> small');
  if (values.size === 'small' && values.risk === 'high') problems.push('A risky job cannot be small');
  const lines = linesOf(body);
  if (!small) problems.push(...missingHeadings(lines, HEADINGS.design));
  const tasks = small ? lines : section(lines, 'Tasks');
  const named = new Set(tasks.join('\n').match(/REQ-\d+-\d+/g));
  for (const id of ids.filter((wanted) => !named.has(wanted))) problems.push(`${id} is in none of the tasks`);
  for (const id of [...named].filter((name) => !ids.includes(name))) problems.push(`${id} is in the tasks but not in the requirements`);
  const titles = tasks.filter((line) => heading(line) || /^\*\*[^*]+\*\*:?\s*$/.test(line)).length;
  return { problems, ...values, tasks: (small ? 0 : titles) || count(tasks.filter((line) => !heading(line))) };
}

/** What the design says about the job, and which version of the documents says so. */
export const planOf = ({ requirements, design }, number) => ({ ...readDesign(design ?? '', readRequirements(requirements ?? '', number).ids), version: versionOf({ requirements, design }) });

/** The shortest documents that pass as a small job. */
export const example = (number) => ({
  requirements: `## Requirements\n\n- REQ-${number}-1 The requirement in one sentence.\n\n## Acceptance criteria\n\n- AC-${number}-1 (REQ-${number}-1) [test] Situation, action and the result that can be seen.\n\n## Assumptions\n\nnone\n\n## Open questions\n\nnone\n\n## Risks\n\nnone\n`,
  design: `---\nsize: small\nrisk: normal\ndocs: no\n---\n\n## Tasks\n\n- File that changes, what to do, its test and when it is done (REQ-${number}-1).\n`,
});

export const pathOf = (number, name) => `.agentic/work/${number}/${name}.md`;

/** The text of a document in a working copy, or null when it is not there. */
export function readDocument(root, number, name) {
  try {
    return readFileSync(join(root, pathOf(number, name)), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** The documents each card asks for. */
export const KINDS = { requirements: ['requirements'], design: ['design'], small: ['requirements', 'design'] };

/** The question for the user. All numbers come from the documents, not from the main session. */
export const card = ({ kind, requirements, ...item }) => documentQuestion(kind, { ...item, counts: requirements.counts });
