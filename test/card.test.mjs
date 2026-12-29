import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprint } from '../scripts/record.mjs';
import { contextOf, hooked, item, MAIN } from './support.mjs';

/** What the main session writes; the user must never see it. */
const own = (question = '#12 hazır, onaylıyor musun?', labels = ['Onayla', 'Hayır']) => ({ question, header: 'Onay', multiSelect: false, options: labels.map((label) => ({ label, description: '' })) });
const shows = (hook, questions, id = 'call-1') => hook('PreToolUse', { ...MAIN, tool_name: 'AskUserQuestion', tool_use_id: id, tool_input: { questions, answers: { [questions[0].question]: 'Onayla' } } })?.hookSpecificOutput;
const answers = (hook, response, id = 'call-1') => contextOf(hook('PostToolUse', { ...MAIN, tool_name: 'AskUserQuestion', tool_use_id: id, tool_input: {}, tool_response: response }));

/** A project where `aw card` has prepared the card for the requirements. */
function carded(t) {
  const it = hooked(t);
  it.hook('SessionStart', { source: 'startup' });
  const { requirements } = it.prepare({ approved: [], branch: null });
  const ready = () => it.session({ card: { kind: 'requirements', number: 12, mark: '#12', prints: { requirements: fingerprint(requirements) } } });
  ready();
  return { ...it, ready, requirements };
}

test('the card shows what aw prepared, whatever the main session wrote', (t) => {
  const { hook, session, recorded } = carded(t);
  const { permissionDecision, updatedInput } = shows(hook, [own()]);
  assert.equal(permissionDecision, 'ask');
  // An answer the main session filled in is gone as well.
  assert.deepEqual(Object.keys(updatedInput), ['questions']);
  const [{ question, options }] = updatedInput.questions;
  assert.match(question, /^#12 "Item 12": gereksinimleri onaylıyor musun\? 1 gereksinim, 1 kabul kriteri/);
  assert.deepEqual(options.map((o) => o.label), ['Onayla', 'Değişiklik istiyorum']);
  assert.match(answers(hook, { answers: { [question]: 'Onayla' } }), /approval is in the record of #12 \(requirements\.md\).*aw status 12/);
  const { approvals } = recorded().state;
  assert.deepEqual(Object.keys(approvals), ['requirements']);
  assert.ok(Date.now() - Date.parse(approvals.requirements.at) < 60_000);
  assert.deepEqual([session().card, session().shown], [undefined, undefined]);
});

test('an answer counts only for the text it was given to', (t) => {
  const { hook, github, session, recorded, ready, requirements } = carded(t);
  const change = (text) => github.change({ issues: [item(12, { requirements: text })] });
  change(`${requirements}\nanother line`);
  assert.match(shows(hook, [own()]).permissionDecisionReason, /has changed.*aw card 12 requirements/);
  change(requirements);
  const { question } = shows(hook, [own()]).updatedInput.questions[0];
  change(`${requirements}\nanother line`);
  assert.match(answers(hook, { answers: { [question]: 'Onayla' } }), /could not be recorded: the text has changed while the card was open/);
  assert.deepEqual(recorded().state.approvals, {});

  change(requirements);
  for (const response of [{ answers: { [question]: 'Değişiklik istiyorum' } }, { answers: { [question]: 'onaylıyorum, başla' } }, { answers: { 'Başka soru': 'Onayla' } }, { answers: { [question]: 'Onayla' }, annotations: { [question]: { notes: 'ama 2. maddeyi çıkar' } } }, undefined]) {
    ready();
    shows(hook, [own()]);
    assert.match(answers(hook, response), /was not approved/, JSON.stringify(response));
    assert.equal(session().card, undefined);
  }
  // An answer to another question, or to a card that was closed without one, is none.
  ready();
  shows(hook, [own()], 'call-2');
  assert.equal(answers(hook, { answers: { [question]: 'Onayla' } }, 'call-3'), '');
  assert.deepEqual(recorded().state.approvals, {});
});

test('the card of a design stands for the requirements it answers as well', (t) => {
  const { hook, aw, github, prepare, recorded } = hooked(t);
  hook('SessionStart', { source: 'startup' });
  const { requirements, design } = prepare({ approved: ['requirements'], branch: null });
  const ready = () => { const { status, text } = aw('card 12 design'); assert.equal(status, 0, text); };
  const change = (text, approved) => github.change({ issues: [item(12, { requirements: text, design, approved })] });
  const newer = `${requirements}\nanother line`;
  // The user approved newer requirements elsewhere, after this card was made for the old ones.
  ready();
  change(newer, ['requirements']);
  assert.match(shows(hook, [own()]).permissionDecisionReason, /has changed.*aw card 12 design/);
  change(requirements, ['requirements']);
  const { question } = shows(hook, [own()]).updatedInput.questions[0];
  for (const [text, approved] of [[newer, ['requirements']], [requirements, []]]) {
    change(requirements, ['requirements']);
    ready();
    shows(hook, [own()]);
    change(text, approved);
    assert.match(answers(hook, { answers: { [question]: 'Onayla' } }), /could not be recorded: .*changed while the card was open/);
    assert.equal(recorded().state.approvals.design, undefined);
  }
});

test('an approval that GitHub did not take is not lost silently', (t) => {
  const { hook, github, session, recorded } = carded(t);
  const { question } = shows(hook, [own()]).updatedInput.questions[0];
  github.change({ refuse: [{ on: 'PATCH', status: 502, times: 1 }] });
  assert.match(answers(hook, { answers: { [question]: 'Onayla' } }), /could not be recorded.*HTTP 502.*aw card 12 requirements/);
  assert.ok(session().card);
  shows(hook, [own()], 'call-2');
  assert.match(answers(hook, { answers: { [question]: 'Onayla' } }, 'call-2'), /is in the record/);
  assert.ok(recorded().state.approvals.requirements);
});

test('a card that only looks like one is refused, other questions pass', (t) => {
  const { hook, session, github } = carded(t);
  assert.match(shows(hook, [own(), own('Başka?', ['Evet', 'Hayır'])]).permissionDecisionReason, /as the only question/);
  assert.match(shows(hook, [own('#13 hazır, onaylıyor musun?')]).permissionDecisionReason, /is for #12/);
  assert.equal(shows(hook, [own('Eski adrese bilgi gitsin mi?', ['Gitsin', 'Gitmesin'])]), undefined);
  github.change({ refuse: [{ on: 'GET', status: 403 }] });
  assert.match(shows(hook, [own()]).permissionDecisionReason, /HTTP 403/);
  session({ card: undefined });
  for (const label of ['Onayla', 'Onaylıyorum, başla', 'Approve']) assert.match(shows(hook, [own('Başlayayım mı?', [label, 'Hayır'])]).permissionDecisionReason, /aw card/);
});
