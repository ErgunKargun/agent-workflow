import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseSettings, resolve, ROLES } from '../../scripts/config.mjs';
import { instructions } from '../../scripts/agents.mjs';
import { skillsOf, SKILLS, isReviewed } from '../../scripts/skills.mjs';

export function pair(value) {
  const { harness, model } = value ?? {};
  if (![harness, model].every(s => typeof s === 'string' && s.trim() && !/[\r\n]/.test(s))) {
    throw new Error('Choose both harness and model');
  }
  return { harness: harness.trim(), model: model.trim() };
}

export function route(role, session, project, overrides = {}) {
  if (!ROLES.includes(role)) throw new Error('Unknown role');
  const { environment, roles = {} } = session;
  if (!['local', 'cloud'].includes(environment)) throw new Error('Choose local or cloud');
  const coordinator = pair(session.orchestrator);
  const workers = pair(session.workers);
  if (!roles || typeof roles !== 'object' || Array.isArray(roles)) throw new Error('Expected role overrides');
  for (const [name, value] of Object.entries(roles)) {
    if (!ROLES.includes(name) || name === 'orchestrator') throw new Error('Unknown worker role');
    pair(value);
  }
  const { config, errors } = resolve({ project, environment, overrides });
  if (errors.length) throw new Error(errors.join('\n'));
  const limits = config.agents[role];
  if (!limits.enabled) throw new Error('Disabled role');
  const selected = role === 'orchestrator' ? coordinator : Object.hasOwn(roles, role) ? pair(roles[role]) : workers;
  const canLoad = role === 'orchestrator' || limits.tools.includes('Skill');
  const skills = skillsOf(config, role).filter(({ name }) => canLoad && isReviewed(name))
    .map(({ name, when }) => ({ name, when, commit: SKILLS[name].commit, source: SKILLS[name].source }));
  return { role, ...selected, limits, skills, instructions: instructions(role, config) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const path = '.agentic/config.json';
  const project = existsSync(path) ? parseSettings(readFileSync(path, 'utf8')) : { version: 1 };
  console.log(JSON.stringify(route(process.argv[2], JSON.parse(readFileSync(0, 'utf8')), project), null, 2));
}
