import { randomInt, randomUUID } from 'node:crypto';
import { defaults } from './settings.js';

export class MemberError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const normalize = (email) => String(email ?? '').trim().toLowerCase();
const isEmail = (address) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);
const newCode = () => String(randomInt(1_000_000)).padStart(6, '0');

/**
 * @param store see store.js
 * @param mail its `send(to, subject, text)` delivers a message
 * @param settings changes some of the values in settings.js
 * @param now the time in milliseconds
 */
export function createMembers({ store, mail, settings = {}, now = Date.now }) {
  const { signInMinutes } = { ...defaults, ...settings };
  const inMinutes = (minutes) => now() + minutes * 60_000;

  async function register({ name, email }) {
    const address = normalize(email);
    if (!isEmail(address)) throw new MemberError('INVALID_EMAIL');
    const member = { id: randomUUID(), name, email: address };
    if (!(await store.add('email', address, member.id))) throw new MemberError('EMAIL_TAKEN');
    await store.set('member', member.id, member);
    return member;
  }

  /** Answers the same for an address that nobody has, so that nobody learns who is a member. */
  async function requestSignIn(email) {
    const address = normalize(email);
    const id = await store.get('email', address);
    if (!id) return;
    const code = newCode();
    await store.set('sign-in', address, { id, code, until: inMinutes(signInMinutes) });
    await mail.send(address, 'Your sign-in code', `Your sign-in code: ${code}`);
  }

  async function signIn(email, code) {
    const address = normalize(email);
    const wanted = await store.get('sign-in', address);
    if (!wanted || wanted.code !== code || wanted.until <= now()) throw new MemberError('INVALID_CODE');
    await store.remove('sign-in', address);
    return store.get('member', wanted.id);
  }

  /** The names of these members for a list. */
  async function names(ids) {
    const found = [];
    for (const id of ids) {
      const member = await store.get('member', id);
      if (member != undefined) found.push(member.name);
    }
    return found.sort();
  }

  return { register, requestSignIn, signIn, names };
}
