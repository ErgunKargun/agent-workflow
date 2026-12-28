import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMembers } from '../../src/members.js';
import { createStore } from '../../src/store.js';

const MINUTE = 60_000;
const fails = (code) => (error) => error.code === code;

async function setup() {
  const sent = [];
  const clock = { now: 1_000_000 };
  const members = createMembers({ store: createStore(), mail: { send: async (to, subject, text) => { sent.push({ to, text }); } }, now: () => clock.now });
  const ayse = await members.register({ name: 'Ayşe', email: 'ayse@example.com' });
  const ali = await members.register({ name: 'Ali', email: 'ali@example.com' });
  const codeFor = (address) => /\d{6}/.exec(sent.findLast(({ to }) => to === address).text)[0];
  const canSignIn = async (address) => {
    const before = sent.length;
    await members.requestSignIn(address);
    return sent.length > before;
  };
  return { members, sent, clock, ayse, ali, codeFor, canSignIn };
}

test('AC-12-1 a malformed address is refused', async () => {
  const { members, sent, ayse } = await setup();
  for (const address of ['', 'yeni', 'yeni@', '@example.com']) await assert.rejects(members.requestEmailChange(ayse.id, address), fails('INVALID_EMAIL'));
  assert.deepEqual(sent, []);
});

test('AC-12-2 an address that somebody has is refused, however it is written', async () => {
  const { members, sent, ayse } = await setup();
  for (const address of ['ali@example.com', 'ALI@Example.com', ' ali@example.com ', 'Ayse@example.com']) await assert.rejects(members.requestEmailChange(ayse.id, address), fails('EMAIL_TAKEN'), address);
  assert.deepEqual(sent, []);
});

test('AC-12-3 the address changes with the right code and not before', async () => {
  const { members, ayse, codeFor, canSignIn } = await setup();
  await members.requestEmailChange(ayse.id, 'yeni@example.com');
  assert.equal(await canSignIn('ayse@example.com'), true);
  assert.equal(await canSignIn('yeni@example.com'), false);
  assert.equal((await members.confirmEmailChange(ayse.id, codeFor('yeni@example.com'))).email, 'yeni@example.com');
});

test('AC-12-4 a wrong, empty, old or used code changes nothing', async () => {
  const { members, clock, ayse, codeFor, canSignIn } = await setup();
  await members.requestEmailChange(ayse.id, 'yeni@example.com');
  const code = codeFor('yeni@example.com');
  for (const wrong of [code === '000000' ? '000001' : '000000', '', undefined, null]) await assert.rejects(members.confirmEmailChange(ayse.id, wrong), fails('INVALID_CODE'));
  clock.now += 30 * MINUTE;
  await assert.rejects(members.confirmEmailChange(ayse.id, code), fails('INVALID_CODE'));
  assert.equal(await canSignIn('yeni@example.com'), false);
  await members.requestEmailChange(ayse.id, 'yeni@example.com');
  clock.now += 30 * MINUTE - 1;
  const again = codeFor('yeni@example.com');
  await members.confirmEmailChange(ayse.id, again);
  await assert.rejects(members.confirmEmailChange(ayse.id, again));
});

test('AC-12-5 only one of two members gets the same address', async () => {
  const { members, sent, ayse, ali } = await setup();
  await members.requestEmailChange(ayse.id, 'yeni@example.com');
  await members.requestEmailChange(ali.id, 'yeni@example.com');
  const [first, second] = sent.map(({ text }) => /\d{6}/.exec(text)[0]);
  const results = await Promise.allSettled([members.confirmEmailChange(ayse.id, first), members.confirmEmailChange(ali.id, second)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  const loser = results[0].status === 'rejected' ? 0 : 1;
  assert.equal(results[loser].reason.code, 'EMAIL_TAKEN');
  const { email } = [ayse, ali][loser];
  await members.requestSignIn(email);
  assert.equal((await members.signIn(email, /\d{6}/.exec(sent.at(-1).text)[0])).id, [ayse, ali][loser].id);
});

test('AC-12-6 only the new address signs in', async () => {
  const { members, ayse, codeFor, canSignIn } = await setup();
  await members.requestSignIn('ayse@example.com');
  const early = codeFor('ayse@example.com');
  await members.requestEmailChange(ayse.id, 'yeni@example.com');
  await members.confirmEmailChange(ayse.id, codeFor('yeni@example.com'));
  await assert.rejects(members.signIn('ayse@example.com', early), fails('INVALID_CODE'));
  assert.equal(await canSignIn('ayse@example.com'), false);
  await members.requestSignIn('yeni@example.com');
  assert.equal((await members.signIn('yeni@example.com', codeFor('yeni@example.com'))).id, ayse.id);
});

test('AC-12-7 the old address is told once the change is made', async () => {
  const { members, sent, ayse, codeFor } = await setup();
  const told = () => sent.filter(({ to }) => to === 'ayse@example.com').length;
  await members.requestEmailChange(ayse.id, 'yeni@example.com');
  assert.equal(told(), 0);
  await members.confirmEmailChange(ayse.id, codeFor('yeni@example.com'));
  assert.equal(told(), 1);
});
