import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMembers } from '../src/members.js';
import { createStore } from '../src/store.js';

function setup() {
  const sent = [];
  const members = createMembers({ store: createStore(), mail: { send: async (to, subject, text) => { sent.push({ to, subject, text }); } } });
  return { members, sent, code: () => /\d{6}/.exec(sent.at(-1).text)[0] };
}

test('the code goes to the new address', async () => {
  const { members, sent } = setup();
  const { id } = await members.register({ name: 'Ayşe', email: 'ayse@example.com' });
  await members.requestEmailChange(id, 'yeni@example.com');
  assert.deepEqual(sent.map(({ to }) => to), ['yeni@example.com']);
});

test('a confirmed address replaces the old one', async () => {
  const { members, sent, code } = setup();
  const { id } = await members.register({ name: 'Ayşe', email: 'ayse@example.com' });
  await members.requestEmailChange(id, 'yeni@example.com');
  assert.equal((await members.confirmEmailChange(id, code())).email, 'yeni@example.com');
  assert.equal(sent.at(-1).to, 'ayse@example.com');
});

test('a wrong code changes nothing', async () => {
  const { members, code } = setup();
  const { id } = await members.register({ name: 'Ayşe', email: 'ayse@example.com' });
  await members.requestEmailChange(id, 'yeni@example.com');
  await assert.rejects(members.confirmEmailChange(id, code() === '000000' ? '000001' : '000000'), { code: 'INVALID_CODE' });
});
