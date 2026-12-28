import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMembers } from '../src/members.js';
import { createStore } from '../src/store.js';

function setup() {
  const sent = [];
  const clock = { now: 1_000_000 };
  const members = createMembers({ store: createStore(), mail: { send: async (to, subject, text) => { sent.push({ to, subject, text }); } }, now: () => clock.now });
  return { members, sent, clock, code: () => /\d{6}/.exec(sent.at(-1).text)[0] };
}
const fails = (code) => (error) => error.code === code;

test('an address belongs to one member, however it is written', async () => {
  const { members } = setup();
  const { email } = await members.register({ name: 'Ayşe', email: ' Ayse@Example.com ' });
  assert.equal(email, 'ayse@example.com');
  await assert.rejects(members.register({ name: 'Ali', email: 'AYSE@example.com' }), fails('EMAIL_TAKEN'));
  await assert.rejects(members.register({ name: 'Ali', email: 'ali' }), fails('INVALID_EMAIL'));
});

test('a member signs in with the code from the message, once', async () => {
  const { members, code } = setup();
  const { id } = await members.register({ name: 'Ayşe', email: 'ayse@example.com' });
  await members.requestSignIn('Ayse@example.com');
  const sent = code();
  assert.equal((await members.signIn('ayse@example.com', sent)).id, id);
  await assert.rejects(members.signIn('ayse@example.com', sent), fails('INVALID_CODE'));
});

test('a sign-in code ends after ten minutes', async () => {
  const { members, clock, code } = setup();
  await members.register({ name: 'Ayşe', email: 'ayse@example.com' });
  await members.requestSignIn('ayse@example.com');
  clock.now += 10 * 60_000;
  await assert.rejects(members.signIn('ayse@example.com', code()), fails('INVALID_CODE'));
});

test('nobody learns whether an address is registered', async () => {
  const { members, sent } = setup();
  assert.equal(await members.requestSignIn('nobody@example.com'), undefined);
  assert.deepEqual(sent, []);
});

test('the list shows names in order and leaves out unknown members', async () => {
  const { members } = setup();
  const { id: b } = await members.register({ name: 'Bora', email: 'b@example.com' });
  const { id: a } = await members.register({ name: 'Ada', email: 'a@example.com' });
  assert.deepEqual(await members.names([b, 'gone', a]), ['Ada', 'Bora']);
});
