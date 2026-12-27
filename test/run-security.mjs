/** Runs the security action with stand-ins in the place of the programs it would download. */
import { fileURLToPath } from 'node:url';
import { secure } from '../actions/security/secure.mjs';

const standIn = (name) => [process.execPath, fileURLToPath(new URL('fake-scanner.mjs', import.meta.url)), name];
await secure({ osv: standIn('osv'), gitleaks: standIn('gitleaks') });
