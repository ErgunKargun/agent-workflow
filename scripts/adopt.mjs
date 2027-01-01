/** Changes the temporary settings of a session, but only to something the roles can work with. */
import { bullets, refuse } from './cli.mjs';
import { ROLES } from './config.mjs';
import { modelProblems } from './doctor.mjs';
import { isTyped } from './harness.mjs';
import { changeSession, withOverrides, writeRoles } from './project.mjs';

/**
 * The project with other temporary settings. It refuses those that are wrong or that a role cannot work with.
 * @returns the project as it would be, and the roles whose program, model or effort would change
 */
export async function tryOut(project, overrides) {
  const next = withOverrides(project, overrides);
  const wrong = next.errors.filter((error) => !project.errors.includes(error));
  if (wrong.length) refuse(`The settings did not change:\n${bullets(wrong)}`);
  const changed = ROLES.filter((role) => next.config.agents[role].enabled && ['enabled', 'provider', 'model', 'effort'].some((key) => next.config.agents[role][key] !== project.config.agents[role][key]));
  const problems = await modelProblems(changed.map((role) => next.config.agents[role]));
  if (problems.length) refuse(`The settings did not change, because the role cannot work with this:\n${bullets(problems)}\nThe user decides which model and effort to use.`);
  return { next, changed };
}

/**
 * Lets other temporary settings count in a session from the next message of the user on.
 * @param known what is remembered of the session
 * @param more what else should be remembered of it
 * @returns what `tryOut` returns, and why no role may start, if that is so
 */
export async function adopt(project, known, overrides, more = {}) {
  const { next, changed } = await tryOut(project, overrides);
  changeSession(project, known.id, { overrides, ...more });
  // The files belong where the session looks for them. This command may run in another worktree.
  const { errors } = isTyped(known) ? { errors: [] } : writeRoles(next, known.root);
  return { next, changed, errors: [...next.errors, ...errors] };
}
