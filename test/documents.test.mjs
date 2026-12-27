import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { card, HEADINGS, readDesign, readRequirements } from '../scripts/documents.mjs';

const fill = (headings, texts) => headings.map((name) => `## ${name}\n\n${texts[name] ?? 'yok'}\n`).join('\n');
const REQUIREMENTS = fill(HEADINGS.requirements, {
  Gereksinimler: '- REQ-12-1 Kullanıcı e-posta adresini değiştirebilir.\n- **REQ-12-2** Eski adrese bilgi gider.',
  'Kabul kriterleri': '- AC-12-1 (REQ-12-1) [test] Geçersiz adres reddedilir.\n- AC-12-2 (REQ-12-1, REQ-12-2) [post-merge] Mesaj gider.\n- AC-12-3 (REQ-12-2) [elle] Metin okunur.',
  'İş kuralları': '- BR-12-1 Bir adres en çok bir hesapta bulunur.',
  Varsayımlar: '1. Giriş adı değişmez.\n2. Mesaj Türkçedir.\n   - ayrıntı',
  Riskler: 'Eski oturumlar açık kalabilir.',
  'Açık sorular': '- Yok.',
});
const DESIGN = `---\nsize: normal\nrisk: high\ndocs: yes\n---\n\n${fill(HEADINGS.design, { Görevler: '### 1. Adres\n\nREQ-12-1\n\n- a\n- b\n\n### 2. Mesaj\n\nREQ-12-2' })}`;
const problems = (text, options = {}) => readRequirements(text, 12, options).problems;

test('counts what a requirements document holds', () => {
  assert.deepEqual(readRequirements(REQUIREMENTS, 12), {
    problems: [], ids: ['REQ-12-1', 'REQ-12-2'], counts: { requirements: 2, criteria: 3, rules: 1, assumptions: 2, risks: 1, questions: 0 },
  });
  assert.equal(readRequirements(REQUIREMENTS.replace('- Yok.', 'Hangi dil?'), 12).counts.questions, 1);
});

test('names every gap between requirements and criteria', () => {
  for (const [from, to, expected] of [
    ['REQ-12-2** Eski', 'REQ-13-2** Eski', /REQ-13-2.*#12/], ['- BR-12-1', '- AC-12-1 (REQ-12-1) [test] x\n- BR-12-1', /AC-12-1.*iki kez/], ['(REQ-12-1) [test]', '[test]', /AC-12-1.*gereksinim göstermiyor/],
    ['(REQ-12-1) [test]', '(REQ-12-9) [test]', /AC-12-1.*olmayan REQ-12-9/], ['[test]', '', /AC-12-1.*\[test\], \[post-merge\] veya \[elle\]/], ['- BR-12-1', '- REQ-12-3 x\n- BR-12-1', /REQ-12-3 için kabul kriteri yok/],
    ['## Riskler', '## Tehlikeler', /Eksik başlıklar: Riskler/],
  ]) {
    const found = problems(REQUIREMENTS.replace(from, to));
    assert.ok(found.some((line) => expected.test(line)), `${expected}: ${found.join(' | ')}`);
  }
  assert.match(problems('yarın yazarım').join('\n'), /Hiç gereksinim yok/);
  // The numbering of headings and their letter case make no difference.
  assert.deepEqual(problems(REQUIREMENTS.replace('## İş kuralları', '### 5. İŞ KURALLARI')), []);
});

test('a small job needs its entries but not every heading', () => {
  const short = '## Gereksinimler\n- REQ-12-1 x\n## Kabul kriterleri\n- AC-12-1 (REQ-12-1) [test] y';
  assert.match(problems(short).join(), /Eksik başlıklar/);
  assert.deepEqual(problems(short, { small: true }), []);
  const small = '---\nsize: small\nrisk: normal\ndocs: no\n---\nTek satır değişir (REQ-12-1).';
  assert.deepEqual(readDesign(small, ['REQ-12-1'], { small: true }), { problems: [], size: 'small', risk: 'normal', docs: 'no', tasks: 1 });
});

test('ignores examples in code blocks', () => {
  const example = '```text\n- REQ-99-1 örnek\n## Riskler\n```\n\n~~~\n- AC-99-1 örnek\n~~~\n\n';
  assert.deepEqual(problems(REQUIREMENTS.replace('## Performans', `${example}## Performans`)), []);
  assert.match(problems(REQUIREMENTS.replace('## Riskler', '```\n## Riskler\n```')).join(), /Eksik başlıklar: Riskler/);
});

test('the design covers every requirement', () => {
  const ids = ['REQ-12-1', 'REQ-12-2'];
  assert.deepEqual(readDesign(DESIGN, ids), { problems: [], size: 'normal', risk: 'high', docs: 'yes', tasks: 2 });
  assert.deepEqual(readDesign(DESIGN.replaceAll('\n', '\r\n'), ids).problems, []);
  assert.match(readDesign(DESIGN, [...ids, 'REQ-12-3']).problems.join(), /REQ-12-3 hiçbir görevde geçmiyor/);
  assert.match(readDesign(DESIGN.replace('REQ-12-2', 'REQ-12-2 REQ-12-7'), ids).problems.join(), /REQ-12-7.*gereksinimlerde yok/);
  assert.match(readDesign(DESIGN.replace('## Risk düzeyi', ''), ids).problems.join(), /Eksik başlıklar: Risk düzeyi/);
  for (const [from, to] of [['size: normal', 'size: big'], ['risk: high\n', ''], ['docs: yes', 'docs: maybe']]) assert.match(readDesign(DESIGN.replace(from, to), ids).problems.join(), new RegExp(`${from.split(':')[0]}: .*olmalı`));
  assert.match(readDesign(DESIGN.slice(4), ids).problems.join(), /size: /);
});

test('a risky job is never small', () => {
  const small = DESIGN.replace('size: normal', 'size: small');
  assert.match(readDesign(small, ['REQ-12-1', 'REQ-12-2'], { small: true }).problems.join(), /küçük olamaz/);
  // The card and the document must agree about the size.
  assert.match(readDesign(small.replace('risk: high', 'risk: normal'), ['REQ-12-1', 'REQ-12-2']).problems.join(), /aw card <no> small/);
  assert.match(readDesign(DESIGN, ['REQ-12-1', 'REQ-12-2'], { small: true }).problems.join(), /size: small/);
});

test('the card says what is approved and what is left out', () => {
  const requirements = readRequirements(REQUIREMENTS, 12);
  const base = { number: 12, title: 'E-posta', url: 'https://github.com/o/r/issues/12', requirements };
  const first = card({ ...base, kind: 'requirements' });
  assert.equal(first.question, '#12 "E-posta": gereksinimleri onaylıyor musun? 2 gereksinim, 3 kabul kriteri, 2 varsayım, 1 risk, açık soru yok. Tam metin: https://github.com/o/r/issues/12');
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
