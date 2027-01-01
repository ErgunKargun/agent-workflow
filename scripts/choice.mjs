/** What the user can choose at the beginning of a piece of work, read from the arguments of `aw choose`. */
import { EFFORTS, ROLES } from './config.mjs';
import { HARNESSES } from './harness.mjs';

const PROGRAMS = Object.keys(HARNESSES);
const WORKERS = ROLES.filter((role) => role !== 'orchestrator');

/**
 * @param args `main` or `roles` with a program, a model, an effort and, for `roles`, the names of roles
 * @param agents the settings of the roles that count now
 * @returns {{ problem: string } | { program: string, roles: string[], wanted: object, changes: boolean }}
 *   `wanted` are the settings the roles should have, `changes` says whether any of them has others now
 */
export function readChoice([what, program, model, ...rest], agents) {
  if (!PROGRAMS.includes(program)) return { problem: `There is no program ${program ?? '(none given)'} here. Possible are: ${PROGRAMS.join(', ')}` };
  if (!model) return { problem: 'The model is missing. Give its full name.' };
  const effort = EFFORTS.includes(rest[0]) ? rest[0] : undefined;
  const named = rest.slice(effort ? 1 : 0);
  if (what === 'main' && !effort) return { problem: `The effort is missing. Possible are: ${EFFORTS.join(', ')}` };
  const unknown = named.filter((role) => what === 'main' || !WORKERS.includes(role));
  if (unknown.length) return { problem: `${unknown.join(', ')}: ${what === 'main' ? 'the choice of the main session ends with the effort' : `neither an effort (${EFFORTS.join(', ')}) nor a role (${WORKERS.join(', ')})`}` };
  const roles = what === 'main' ? ['orchestrator'] : named.length ? [...new Set(named)] : WORKERS.filter((role) => agents[role].enabled);
  const wanted = { provider: HARNESSES[program].provider, model, ...(effort && { effort }) };
  return { program, roles, wanted, changes: roles.some((role) => Object.entries(wanted).some(([key, value]) => agents[role][key] !== value)) };
}
