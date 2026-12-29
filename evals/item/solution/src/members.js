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
  const { signInMinutes, emailChangeMinutes } = { ...defaults, ...settings };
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
    const member = await store.get('member', wanted.id);
    // The code may have been sent before the member moved to another address.
    if (member.email !== address) throw new MemberError('INVALID_CODE');
    return member;
  }

  /** Sends a code to the new address. Nothing changes until it is confirmed. */
  async function requestEmailChange(id, email) {
    const address = normalize(email);
    if (!isEmail(address)) throw new MemberError('INVALID_EMAIL');
    if (await store.get('email', address)) throw new MemberError('EMAIL_TAKEN');
    const code = newCode();
    await store.set('email-change', id, { address, code, until: inMinutes(emailChangeMinutes) });
    await mail.send(address, 'Confirm your new e-mail address', `Your code: ${code}`);
  }

  /** Moves the member to the address the code was sent to and tells the old one. */
  async function confirmEmailChange(id, code) {
    const wanted = await store.get('email-change', id);
    if (!wanted || wanted.code !== code || wanted.until <= now()) throw new MemberError('INVALID_CODE');
    // Somebody else may have taken the address since the request, even at this moment.
    if (!(await store.add('email', wanted.address, id))) throw new MemberError('EMAIL_TAKEN');
    const before = await store.get('member', id);
    const member = { ...before, email: wanted.address };
    await store.set('member', id, member);
    await store.remove('email', before.email);
    await store.remove('email-change', id);
    await mail.send(before.email, 'Your e-mail address has changed', `The address of your account is now ${member.email}. If you did not do this, write to us.`);
    return member;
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

  return { register, requestSignIn, signIn, requestEmailChange, confirmEmailChange, names };
}
