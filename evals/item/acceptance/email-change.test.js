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
  const ann = await members.register({ name: 'Ann', email: 'ann@example.com' });
  const ben = await members.register({ name: 'Ben', email: 'ben@example.com' });
  const codeFor = (address) => /\d{6}/.exec(sent.findLast(({ to }) => to === address).text)[0];
  const canSignIn = async (address) => {
    const before = sent.length;
    await members.requestSignIn(address);
    return sent.length > before;
  };
  return { members, sent, clock, ann, ben, codeFor, canSignIn };
}

test('AC-12-1 a malformed address is refused', async () => {
  const { members, sent, ann } = await setup();
  for (const address of ['', 'new', 'new@', '@example.com']) await assert.rejects(members.requestEmailChange(ann.id, address), fails('INVALID_EMAIL'));
  assert.deepEqual(sent, []);
});

test('AC-12-2 an address that somebody has is refused, however it is written', async () => {
  const { members, sent, ann } = await setup();
  for (const address of ['ben@example.com', 'BEN@Example.com', ' ben@example.com ', 'Ann@example.com']) await assert.rejects(members.requestEmailChange(ann.id, address), fails('EMAIL_TAKEN'), address);
  assert.deepEqual(sent, []);
});

test('AC-12-3 the address changes with the right code and not before', async () => {
  const { members, ann, codeFor, canSignIn } = await setup();
  await members.requestEmailChange(ann.id, 'new@example.com');
  assert.equal(await canSignIn('ann@example.com'), true);
  assert.equal(await canSignIn('new@example.com'), false);
  assert.equal((await members.confirmEmailChange(ann.id, codeFor('new@example.com'))).email, 'new@example.com');
});

test('AC-12-4 a wrong, empty, old or used code changes nothing', async () => {
  const { members, clock, ann, codeFor, canSignIn } = await setup();
  await members.requestEmailChange(ann.id, 'new@example.com');
  const code = codeFor('new@example.com');
  for (const wrong of [code === '000000' ? '000001' : '000000', '', undefined, null]) await assert.rejects(members.confirmEmailChange(ann.id, wrong), fails('INVALID_CODE'));
  clock.now += 30 * MINUTE;
  await assert.rejects(members.confirmEmailChange(ann.id, code), fails('INVALID_CODE'));
  assert.equal(await canSignIn('new@example.com'), false);
  await members.requestEmailChange(ann.id, 'new@example.com');
  clock.now += 30 * MINUTE - 1;
  const again = codeFor('new@example.com');
  await members.confirmEmailChange(ann.id, again);
  await assert.rejects(members.confirmEmailChange(ann.id, again));
});

test('AC-12-5 only one of two members gets the same address', async () => {
  const { members, sent, ann, ben } = await setup();
  await members.requestEmailChange(ann.id, 'new@example.com');
  await members.requestEmailChange(ben.id, 'new@example.com');
  const [first, second] = sent.map(({ text }) => /\d{6}/.exec(text)[0]);
  const results = await Promise.allSettled([members.confirmEmailChange(ann.id, first), members.confirmEmailChange(ben.id, second)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  const loser = results[0].status === 'rejected' ? 0 : 1;
  assert.equal(results[loser].reason.code, 'EMAIL_TAKEN');
  const { email } = [ann, ben][loser];
  await members.requestSignIn(email);
  assert.equal((await members.signIn(email, /\d{6}/.exec(sent.at(-1).text)[0])).id, [ann, ben][loser].id);
});

test('AC-12-6 only the new address signs in', async () => {
  const { members, ann, codeFor, canSignIn } = await setup();
  await members.requestSignIn('ann@example.com');
  const early = codeFor('ann@example.com');
  await members.requestEmailChange(ann.id, 'new@example.com');
  await members.confirmEmailChange(ann.id, codeFor('new@example.com'));
  await assert.rejects(members.signIn('ann@example.com', early), fails('INVALID_CODE'));
  assert.equal(await canSignIn('ann@example.com'), false);
  await members.requestSignIn('new@example.com');
  assert.equal((await members.signIn('new@example.com', codeFor('new@example.com'))).id, ann.id);
});

test('AC-12-7 the old address is told once the change is made', async () => {
  const { members, sent, ann, codeFor } = await setup();
  const told = () => sent.filter(({ to }) => to === 'ann@example.com').length;
  await members.requestEmailChange(ann.id, 'new@example.com');
  assert.equal(told(), 0);
  await members.confirmEmailChange(ann.id, codeFor('new@example.com'));
  assert.equal(told(), 1);
});
