/** Reads and checks the two documents of a work item, and writes the card that asks for their approval. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { versionOf } from './record.mjs';

/** The headings a document of a normal job has. The role texts name the same ones. */
export const HEADINGS = {
  requirements: ['Amaç ve kullanıcılar', 'Bugünkü davranış', 'Gereksinimler', 'Kabul kriterleri', 'İş kuralları', 'Güvenlik', 'Performans', 'Veri', 'Dış entegrasyonlar', 'Eşzamanlılık', 'Uyumluluk', 'Hata ve sınır durumları', 'Kısıtlar', 'Varsayımlar', 'Açık sorular', 'Riskler', 'Kapsam dışı', 'Bitiş tanımı'],
  design: ['Etkilenen parçalar', 'Seçenekler ve kararlar', 'Arayüz ve veri değişikliği', 'Geçiş ve geri alma', 'Görevler', 'Bağımlılık etkisi', 'Doküman etkisi', 'Risk düzeyi'],
};
/** The heading each kind of entry is written under. Elsewhere an entry is only mentioned. */
const HOMES = { REQ: 'Gereksinimler', AC: 'Kabul kriterleri', BR: 'İş kuralları' };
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
  return marks ? { level: marks.length, name: name.replace(/^\d+[.)]\s*/, '').toLocaleLowerCase('tr') } : null;
};

/** The lines below a heading, up to the next one of the same or a higher level. The title of the document may have the name of a section. */
function section(lines, name) {
  const found = lines.flatMap((line, at) => (heading(line)?.name === name.toLocaleLowerCase('tr') ? [{ at, level: heading(line).level }] : []));
  const start = found.find(({ level }) => level > 1) ?? found[0];
  if (!start) return [];
  const end = lines.findIndex((line, i) => i > start.at && heading(line)?.level <= start.level);
  return lines.slice(start.at + 1, end < 0 ? lines.length : end);
}

/** What stands under a heading of a document. */
export const textUnder = (text, name) => section(linesOf(text), name).join('\n');

/** How many points a section makes. "yok" is none, also with a reason in brackets. A text without a list is one. */
function count(lines) {
  const items = lines.map((line) => /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line)?.[1]).filter(Boolean);
  const texts = items.length ? items : [lines.join(' ').trim()].filter(Boolean);
  return texts.filter((text) => !/^yok\s*(\([^()]*\))?[^\p{L}\p{N}]*$/iu.test(text)).length;
}

const entriesIn = (lines) => lines.flatMap((line) => {
  const [, id, kind, item, rest] = /^\s*[-*+]\s+\**((REQ|AC|BR)-(\d+)-\d+)\b(.*)$/.exec(line) ?? [];
  return id ? [{ id, kind, item: Number(item), rest }] : [];
});

function missingHeadings(lines, wanted) {
  const found = new Set(lines.map((line) => heading(line)?.name));
  const missing = wanted.filter((name) => !found.has(name.toLocaleLowerCase('tr')));
  return missing.length ? [`Eksik başlıklar: ${missing.join(', ')}`] : [];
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
  if (ids.length === 0) problems.push(`Hiç gereksinim yok. Biçimi: "- REQ-${number}-1 ..."`);
  for (const { id, item } of entries) if (item !== number) problems.push(`${id} başka bir işin numarasını taşıyor; bu iş #${number}`);
  for (const id of new Set(entries.map((entry) => entry.id).filter((id, i, all) => all.indexOf(id) !== i))) problems.push(`${id} iki kez yazılmış`);
  for (const { id, kind } of entriesIn(lines)) if (!entries.some((entry) => entry.id === id)) problems.push(`${id} "${HOMES[kind]}" başlığı altında yazılmamış`);
  const covered = new Set();
  const criteria = of('AC').map(({ id, rest }) => ({
    id, requirements: rest.match(/REQ-\d+-\d+/g) ?? [], marks: [...rest.matchAll(/\[(test|post-merge|elle)\]/g)].map(([, mark]) => mark),
    text: rest.replace(/\([^()]*REQ-\d+-\d+[^()]*\)|REQ-\d+-\d+|\[(test|post-merge|elle)\]/g, '').replace(/^[\s*:.,-]+/, '').trim(),
  }));
  for (const { id, requirements: named, marks } of criteria) {
    named.forEach((name) => covered.add(name));
    if (named.length === 0) problems.push(`${id} bir gereksinim göstermiyor, örneğin (REQ-${number}-1)`);
    for (const name of named.filter((wanted) => !ids.includes(wanted))) problems.push(`${id}, olmayan ${name} gereksinimini gösteriyor`);
    if (marks.length === 0) problems.push(`${id} nasıl doğrulanacağını söylemiyor: [test], [post-merge] veya [elle]`);
  }
  for (const id of ids.filter((name) => !covered.has(name))) problems.push(`${id} için kabul kriteri yok`);
  const points = (name) => count(section(lines, name));
  return { problems, ids, criteria, counts: { requirements: ids.length, criteria: criteria.length, rules: of('BR').length, assumptions: points('Varsayımlar'), risks: points('Riskler'), questions: points('Açık sorular') } };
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
  const problems = Object.entries(VALUES).filter(([key]) => !values[key]).map(([key, allowed]) => `Tasarımın en başında, "---" satırları arasında "${key}: ${allowed.join(' | ')}" olmalı`);
  if (small && values.size === 'normal') problems.push('Küçük iş kartı için tasarımda size: small yazmalı');
  if (!small && values.size === 'small') problems.push('Tasarımda size: small yazıyor. Küçük işin kartı: aw card <no> small');
  if (values.size === 'small' && values.risk === 'high') problems.push('Riskli iş küçük olamaz');
  const lines = linesOf(body);
  if (!small) problems.push(...missingHeadings(lines, HEADINGS.design));
  const tasks = small ? lines : section(lines, 'Görevler');
  const named = new Set(tasks.join('\n').match(/REQ-\d+-\d+/g));
  for (const id of ids.filter((wanted) => !named.has(wanted))) problems.push(`${id} hiçbir görevde geçmiyor`);
  for (const id of [...named].filter((name) => !ids.includes(name))) problems.push(`Görevlerdeki ${id} gereksinimlerde yok`);
  const titles = tasks.filter((line) => heading(line) || /^\*\*[^*]+\*\*:?\s*$/.test(line)).length;
  return { problems, ...values, tasks: (small ? 0 : titles) || count(tasks.filter((line) => !heading(line))) };
}

/** What the design says about the job, and which version of the documents says so. */
export const planOf = ({ requirements, design }, number) => ({ ...readDesign(design ?? '', readRequirements(requirements ?? '', number).ids), version: versionOf({ requirements, design }) });

/** The shortest documents that pass as a small job. */
export const example = (number) => ({
  requirements: `## Gereksinimler\n\n- REQ-${number}-1 Tek cümlelik gereksinim.\n\n## Kabul kriterleri\n\n- AC-${number}-1 (REQ-${number}-1) [test] Durum, işlem ve görülecek sonuç.\n\n## Varsayımlar\n\nyok\n\n## Açık sorular\n\nyok\n\n## Riskler\n\nyok\n`,
  design: `---\nsize: small\nrisk: normal\ndocs: no\n---\n\n## Görevler\n\n- Değişen dosya, yapılacak iş, testi ve bitiş koşulu (REQ-${number}-1).\n`,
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

export const APPROVE = 'Onayla';
/** The documents each card asks for. */
export const KINDS = { requirements: ['requirements'], design: ['design'], small: ['requirements', 'design'] };

/** The question for the user. All numbers come from the documents, not from the main session. */
export function card({ kind, number, title, url, requirements, design }) {
  const { counts } = requirements;
  const some = (amount, name) => (amount ? `${amount} ${name}` : `${name} yok`);
  const wanted = `${some(counts.requirements, 'gereksinim')}, ${some(counts.criteria, 'kabul kriteri')}, ${some(counts.assumptions, 'varsayım')}, ${some(counts.risks, 'risk')}, ${some(counts.questions, 'açık soru')}`;
  const planned = design && `${some(design.tasks, 'görev')}, risk ${design.risk === 'high' ? 'yüksek' : 'normal'}, doküman ${design.docs === 'yes' ? 'güncellenecek' : 'etkilenmiyor'}`;
  const { header, ask, facts, next } = {
    requirements: { header: 'Gereksinim', ask: 'gereksinimleri onaylıyor musun?', facts: `${wanted}.`, next: 'Tasarıma başlanır.' },
    design: { header: 'Tasarım', ask: 'tasarımı onaylıyor musun?', facts: `${planned}.`, next: 'Dal açılır ve kodlama başlar.' },
    small: {
      header: 'Küçük iş', ask: 'küçük iş olarak gereksinimi ve tasarımı birlikte onaylıyor musun?', next: 'Dal açılır ve kodlama başlar.',
      facts: `${wanted}, ${planned}. Ayrı analyst, designer ve tester çalışmaz, testleri coder yazar. CI, Codex incelemesi ve birleştirme koşulları değişmez.`,
    },
  }[kind];
  return {
    question: `#${number} "${title}": ${ask} ${facts} Tam metin: ${url}`, header, multiSelect: false,
    options: [{ label: APPROVE, description: `${next} Metin sonradan değişirse yeni kart gelir.` }, { label: 'Değişiklik istiyorum', description: 'Neyin değişeceğini yazarsın, hiçbir şey başlamaz.' }],
  };
}
