import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { card, example, HEADINGS, readDesign, readRequirements } from '../scripts/documents.mjs';

const fill = (headings, texts) => headings.map((name) => `## ${name}\n\n${texts[name] ?? 'none'}\n`).join('\n');
const REQUIREMENTS = fill(HEADINGS.requirements, {
  Requirements: '- REQ-12-1 A user can change the e-mail address.\n- **REQ-12-2** The old address is told.',
  'Acceptance criteria': '- AC-12-1 (REQ-12-1) [test] A wrong address is refused.\n- AC-12-2 (REQ-12-1, REQ-12-2) [post-merge] The message is sent.\n- AC-12-3 (REQ-12-2) [manual] The text is read.',
  'Business rules': '- BR-12-1 An address belongs to one account at most.',
  Assumptions: '1. The login name stays.\n2. The message is in English.\n   - a detail',
  Risks: 'Old sessions may stay open.',
  'Open questions': '- None.',
});
const DESIGN = `---\nsize: normal\nrisk: high\ndocs: yes\n---\n\n${fill(HEADINGS.design, { Tasks: '### 1. Address\n\nREQ-12-1\n\n- a\n- b\n\n### 2. Message\n\nREQ-12-2' })}`;
const problems = (text, options = {}) => readRequirements(text, 12, options).problems;

test('counts what a requirements document holds', () => {
  const { criteria, ...found } = readRequirements(REQUIREMENTS, 12);
  assert.deepEqual(criteria.map(({ id }) => id), ['AC-12-1', 'AC-12-2', 'AC-12-3']);
  assert.deepEqual(found, {
    problems: [], ids: ['REQ-12-1', 'REQ-12-2'], counts: { requirements: 2, criteria: 3, rules: 1, assumptions: 2, risks: 1, questions: 0 },
  });
  const questions = (text) => readRequirements(REQUIREMENTS.replace('- None.', text), 12).counts.questions;
  assert.deepEqual(['Which language?', '- Which language?\n- Which colour?', 'none', 'none (all are answered).', 'None of the errors is shown; what then?', 'none (answered). But one: which language?'].map(questions), [1, 2, 0, 0, 1, 1]);
});

test('names every gap between requirements and criteria', () => {
  for (const [from, to, expected] of [
    ['REQ-12-2** The old', 'REQ-13-2** The old', /REQ-13-2.*#12/], ['- AC-12-3', '- AC-12-1 (REQ-12-1) [test] x\n- AC-12-3', /AC-12-1.*twice/], ['(REQ-12-1) [test]', '[test]', /AC-12-1.*names no requirement/],
    ['(REQ-12-1) [test]', '(REQ-12-9) [test]', /AC-12-1.*REQ-12-9, which does not exist/], ['[test]', '', /AC-12-1.*\[test\], \[post-merge\] or \[manual\]/], ['- **REQ-12-2', '- REQ-12-3 x\n- **REQ-12-2', /REQ-12-3 has no acceptance criterion/],
    ['## Risks', '## Tehlikeler', /Missing headings: Risks/],
  ]) {
    const found = problems(REQUIREMENTS.replace(from, to));
    assert.ok(found.some((line) => expected.test(line)), `${expected}: ${found.join(' | ')}`);
  }
  assert.match(problems('I will write this tomorrow').join('\n'), /There is no requirement/);
  // The numbering of headings and their letter case make no difference.
  assert.deepEqual(problems(REQUIREMENTS.replace('## Business rules', '### 5. BUSINESS RULES')), []);
});

test('an entry counts under its own heading, elsewhere it is only mentioned', () => {
  const mention = REQUIREMENTS.replace('## Definition of done\n', "## Definition of done\n\n- AC-12-1 to AC-12-3 pass.\n- REQ-12-1 is out.\n");
  assert.deepEqual(readRequirements(mention, 12), readRequirements(REQUIREMENTS, 12));
  assert.match(problems(REQUIREMENTS.replace('## Definition of done\n', '## Definition of done\n\n- AC-12-4 (REQ-12-1) [test] A forgotten criterion.\n')).join(), /AC-12-4 does not stand under the heading "Acceptance criteria"/);
  // The title of the document is no section.
  assert.deepEqual(readRequirements(`# Requirements\n\n${mention}`, 12), readRequirements(REQUIREMENTS, 12));
});

test('a small job needs its entries but not every heading', () => {
  const short = '## Requirements\n- REQ-12-1 x\n## Acceptance criteria\n- AC-12-1 (REQ-12-1) [test] y';
  assert.match(problems(short).join(), /Missing headings/);
  assert.deepEqual(problems(short, { small: true }), []);
  const small = '---\nsize: small\nrisk: normal\ndocs: no\n---\nOne line changes (REQ-12-1).';
  assert.deepEqual(readDesign(small, ['REQ-12-1'], { small: true }), { problems: [], size: 'small', risk: 'normal', docs: 'no', tasks: 1 });
});

test('the example for a small job passes as one', () => {
  const { requirements, design } = example(7);
  const { problems, ids, counts } = readRequirements(requirements, 7, { small: true });
  assert.deepEqual([problems, ids, counts], [[], ['REQ-7-1'], { requirements: 1, criteria: 1, rules: 0, assumptions: 0, risks: 0, questions: 0 }]);
  assert.deepEqual(readDesign(design, ids, { small: true }), { problems: [], size: 'small', risk: 'normal', docs: 'no', tasks: 1 });
});

test('ignores examples in code blocks', () => {
  const example = '```text\n- REQ-99-1 example\n## Risks\n- one\n- two\n```\n\n~~~\n- AC-99-1 example\n~~~\n\n';
  assert.deepEqual(readRequirements(REQUIREMENTS.replace('## Performance', `${example}## Performance`), 12), readRequirements(REQUIREMENTS, 12));
  assert.match(problems(REQUIREMENTS.replace('## Risks', '```\n## Risks\n```')).join(), /Missing headings: Risks/);
});

test('the design covers every requirement', () => {
  const ids = ['REQ-12-1', 'REQ-12-2'];
  assert.deepEqual(readDesign(DESIGN, ids), { problems: [], size: 'normal', risk: 'high', docs: 'yes', tasks: 2 });
  assert.deepEqual(readDesign(DESIGN.replaceAll('\n', '\r\n'), ids).problems, []);
  // However the tasks are set apart, the card tells how many there are.
  for (const tasks of ['**T1: Address (coder)**\n- REQ-12-1\n- a\n\n**T2: Message**\n- REQ-12-2', '1. Address (REQ-12-1)\n   - a\n2. Message (REQ-12-2)']) assert.equal(readDesign(DESIGN.replace(/### 1\.[^]*?REQ-12-2/, tasks), ids).tasks, 2);
  assert.match(readDesign(DESIGN, [...ids, 'REQ-12-3']).problems.join(), /REQ-12-3 is in none of the tasks/);
  assert.match(readDesign(DESIGN.replace('REQ-12-2', 'REQ-12-2 REQ-12-7'), ids).problems.join(), /REQ-12-7.*not in the requirements/);
  assert.match(readDesign(DESIGN.replace('## Risk level', ''), ids).problems.join(), /Missing headings: Risk level/);
  for (const [from, to] of [['size: normal', 'size: big'], ['risk: high\n', ''], ['docs: yes', 'docs: maybe']]) assert.match(readDesign(DESIGN.replace(from, to), ids).problems.join(), new RegExp(`must begin with "${from.split(':')[0]}: `));
  assert.match(readDesign(DESIGN.slice(4), ids).problems.join(), /size: /);
});

test('a risky job is never small', () => {
  const small = DESIGN.replace('size: normal', 'size: small');
  assert.match(readDesign(small, ['REQ-12-1', 'REQ-12-2'], { small: true }).problems.join(), /cannot be small/);
  // The card and the document must agree about the size.
  assert.match(readDesign(small.replace('risk: high', 'risk: normal'), ['REQ-12-1', 'REQ-12-2']).problems.join(), /aw card <no> small/);
  assert.match(readDesign(DESIGN, ['REQ-12-1', 'REQ-12-2'], { small: true }).problems.join(), /size: small/);
});

test('the card says what is approved and what is left out', () => {
  const requirements = readRequirements(REQUIREMENTS, 12);
  const base = { number: 12, title: 'E-mail', url: 'https://github.com/o/r/issues/12', requirements };
  const first = card({ ...base, kind: 'requirements' });
  assert.equal(first.question, '#12 "E-mail": gereksinimleri onaylıyor musun? 2 gereksinim, 3 kabul kriteri, 2 varsayım, 1 risk, açık soru yok. Tam metin: https://github.com/o/r/issues/12');
  assert.deepEqual(first.options.map((o) => o.label), ['Onayla', 'Değişiklik istiyorum']);
  assert.equal(first.multiSelect, false);
  assert.match(card({ ...base, kind: 'requirements', requirements: { ...requirements, counts: { ...requirements.counts, questions: 2 } } }).question, /2 açık soru/);
  assert.match(card({ ...base, kind: 'design', design: readDesign(DESIGN, requirements.ids) }).question, /tasarımı onaylıyor musun\? 2 görev, risk yüksek, doküman güncellenecek\./);
  assert.match(card({ ...base, kind: 'small', design: { tasks: 1, risk: 'normal', docs: 'no' } }).question, /birlikte onaylıyor musun\?.*Ayrı analyst, designer ve tester çalışmaz/);
  for (const kind of ['requirements', 'design', 'small']) assert.ok(card({ ...base, kind, design: { tasks: 1 } }).header.length <= 12);
});

test('the roles are told the same headings and values that are checked', () => {
  const role = (name) => readFileSync(new URL(`../roles/${name}.md`, import.meta.url), 'utf8');
  assert.ok(role('analyst').includes(HEADINGS.requirements.join(', ')));
  assert.ok(role('designer').includes(HEADINGS.design.join(', ')));
});
