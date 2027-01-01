/** The settings: how the layers combine and what each field may hold. */
import { readFileSync } from 'node:fs';
import { isReviewed, SKILLS } from './skills.mjs';

const { cloud: IN_CLOUD, ...EVERYWHERE } = JSON.parse(readFileSync(new URL('../defaults.json', import.meta.url), 'utf8'));
/** The settings of a project that says nothing. */
export const defaults = {
  ...EVERYWHERE,
  skills: Object.fromEntries(Object.entries(SKILLS).map(([name, { enabled }]) => [name, enabled])),
};

/** Whose program runs a role: Claude Code, Codex or GitHub Copilot. */
const PROVIDERS = ['anthropic', 'openai', 'github'];
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const APPROVALS = ['requirements', 'design'];
/** Approvals the owner asked for. A project may ask for more, never for fewer. */
const NEEDED = { designer: ['requirements'], coder: APPROVALS, tester: APPROVALS };

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const oneOf = (...values) => (value) => values.includes(value) || `must be one of: ${values.join(', ')}`;
const flag = (value) => typeof value === 'boolean' || 'must be true or false';
const whole = (min, max) => (value) => (Number.isInteger(value) && value >= min && value <= max) || `must be a whole number from ${min} to ${max}`;
// An empty list would give a role every tool. A role never starts another agent.
const tools = (value) => (Array.isArray(value) && value.length > 0 && value.every((v) => /^[A-Za-z][\w*-]*$/.test(v) && !['Agent', 'Task'].includes(v))) || 'must be a list of tool names that is not empty and does not contain Agent';
const texts = (value) => (Array.isArray(value) && value.every((v) => typeof v === 'string' && v !== '')) || 'must be a list of texts';
// Without a name nothing would have to pass.
const names = (value) => (texts(value) === true && value.length > 0) || 'must be a list with the name of at least one check';

function model(value, { provider }) {
  // Only full names: an alias such as "opus" moves to a newer model without anyone asking for it.
  if (provider === 'anthropic') return /^claude-[a-z0-9-]*\d[a-z0-9-]*(\[1m\])?$/.test(value) || 'must be the full name of a Claude model, for example claude-opus-5-6';
  if (provider === 'openai') return /^(?!claude)[a-z][a-z0-9.-]*$/.test(value) || 'must be the full name of a Codex model, for example gpt-6.3-astra';
  // Copilot offers the models of several makers. With "auto" it would choose one itself.
  if (provider === 'github') return /^[a-z][a-z0-9.-]*\d[a-z0-9.-]*$/.test(value) || 'must be the full name of a model of GitHub Copilot, for example gemini-4-neon';
  return true; // The provider itself is reported.
}

function approval(value, _settings, role) {
  if (!Array.isArray(value) || value.some((v) => !APPROVALS.includes(v))) return `may only contain: ${APPROVALS.join(', ')}`;
  if (role === 'refactor' && value.length) return 'must stay empty; no approved item stands behind the refactoring, the user merges its pull request';
  const missing = (NEEDED[role] ?? []).filter((v) => !value.includes(v));
  return missing.length === 0 || `this role cannot do without these approvals: ${missing.join(', ')}`;
}

const MAIN = { provider: oneOf(...PROVIDERS), model, effort: oneOf(...EFFORTS), enabled: (value) => value === true || 'the orchestrator cannot be switched off', write: texts };
const ROLE = {
  provider: oneOf(...PROVIDERS), model, effort: oneOf(...EFFORTS), enabled: flag,
  mode: (value, _settings, role) => oneOf('auto', 'manual', ...(role === 'refactor' ? ['scheduled'] : []))(value),
  schedule: (value, _settings, role) => (role === 'refactor' ? oneOf('weekly', 'monthly')(value) : 'only the refactor role can be scheduled'),
  tools, write: texts, timeoutMinutes: whole(1, 600), retries: whole(0, 5), maxTurns: whole(1, 500), maxCredits: whole(30, 100_000), approval,
};
const FIELDS = { orchestrator: MAIN, analyst: ROLE, designer: ROLE, coder: ROLE, reviewer: ROLE, tester: ROLE, security: ROLE, documentation: ROLE, devops: ROLE, refactor: ROLE };
export const ROLES = Object.keys(FIELDS);
const file = (value) => (typeof value === 'string' && /^[^\s/\\]/.test(value) && !value.split(/[\\/]/).includes('..')) || 'must be the path of a file in the repository';
/** How bad a finding of a scanner can be, from the least to the worst. */
export const LEVELS = ['low', 'medium', 'high', 'critical'];
/** Settings of the whole project. The workflows on GitHub read them too, so they cannot differ by environment. */
const COMMON = {
  checks: names,
  security: { blockAt: oneOf(...LEVELS) },
  release: { enabled: flag, production: flag, rollback: file },
  portfolio: { enabled: flag },
};

/** Whether a setting, named by its path, is one of those. */
export const isCommon = (path) => Object.hasOwn(COMMON, path.split('.')[0]);
const skill = (name) => (value) => (value === true && !isReviewed(name) ? SKILLS[name].review.notes : flag(value));
/** Everything but the roles, whose fields depend on each other. */
const REST = { ...COMMON, skills: Object.fromEntries(Object.keys(SKILLS).map((name) => [name, skill(name)])) };

/** Objects are combined, everything else is replaced. */
function merge(base, extra) {
  if (!isObject(base) || !isObject(extra)) return extra;
  // Built from entries, because assigning a key such as "__proto__" would hide it from the checks.
  return Object.fromEntries([...Object.entries(base), ...Object.entries(extra).map(([key, value]) => [key, Object.hasOwn(base, key) ? merge(base[key], value) : value])]);
}

function restProblems(settings, rules, above = '') {
  return Object.entries(settings).flatMap(([key, value]) => {
    const path = `${above}${key}`;
    if (!Object.hasOwn(rules, key)) return [`${path}: there is no such setting`];
    if (isObject(rules[key])) return isObject(value) ? restProblems(value, rules[key], `${path}.`) : [`${path}: must be an object`];
    const hint = rules[key](value);
    return hint === true ? [] : [`${path}: ${JSON.stringify(value)} is not possible; ${hint}`];
  });
}

function problems(config) {
  const { agents, ...rest } = config;
  const found = restProblems(rest, REST);
  if (rest.release?.enabled === false && rest.release.production === true) found.push('release.production: cannot be on while the release is off');
  if (!isObject(agents)) return [...found, 'agents: must be an object'];
  for (const [role, settings] of Object.entries(agents)) {
    const path = `agents.${role}`;
    if (!Object.hasOwn(FIELDS, role)) found.push(`${path}: there is no such role; the roles: ${ROLES.join(', ')}`);
    else if (!isObject(settings)) found.push(`${path}: must be an object`);
    else {
      for (const [key, value] of Object.entries(settings)) {
        const hint = Object.hasOwn(FIELDS[role], key) ? FIELDS[role][key](value, settings, role) : null;
        if (hint === null) found.push(`${path}.${key}: there is no such setting`);
        else if (hint !== true) found.push(`${path}.${key}: ${JSON.stringify(value)} is not possible; ${hint}`);
      }
      if (settings.mode === 'scheduled' && settings.schedule === undefined) found.push(`${path}.schedule: must be weekly or monthly for a scheduled role`);
    }
  }
  return found;
}

/** What else the defaults say for an environment. Every cloud session is one of Claude Code, so that is where the orchestrator runs there unless the project names a program or a model itself. */
const defaultsFor = (environment, shared) => (environment === 'cloud' && ['provider', 'model'].every((key) => shared.agents?.orchestrator?.[key] === undefined) ? IN_CLOUD : {});

/**
 * Combines the layers: defaults, project, its section for this environment, temporary settings of the open session.
 * With any error no role may start, so the caller must look at `errors` first.
 * @returns {{ config: object, errors: string[] }}
 */
export function resolve({ project, environment, overrides = {} }) {
  if (!isObject(project)) return { config: defaults, errors: ['.agentic/config.json must hold a JSON object'] };
  const { version, local = {}, cloud = {}, ...shared } = project;
  const errors = version === 1 ? [] : [`version: ${JSON.stringify(version) ?? 'not given'}; must be 1`];
  const layered = (name, section) => [defaultsFor(name, shared), shared, isObject(section) ? section : {}, overrides].reduce(merge, defaults);
  const found = {};
  // Both sections are checked everywhere, so a mistake for the cloud does not wait there to be noticed.
  for (const [name, section] of Object.entries({ local, cloud })) {
    if (!isObject(section)) errors.push(`${name}: must be an object`);
    else errors.push(...Object.keys(section).filter(isCommon).map((key) => `${name}.${key}: can only be set for the whole project`));
    found[name] = problems(layered(name, section));
  }
  errors.push(...found.local.filter((e) => found.cloud.includes(e)));
  for (const [name, other] of [['local', 'cloud'], ['cloud', 'local']]) errors.push(...found[name].filter((e) => !found[other].includes(e)).map((e) => `${name}.${e}`));
  return { config: layered(environment, environment === 'cloud' ? cloud : local), errors };
}

/** The settings a file holds. Anything but JSON becomes null, which `resolve` reports as "not an object". */
export function parseSettings(text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/** Returns a copy of the settings with one value changed, named by a path such as "agents.coder.effort". */
export function withValue(settings, path, value) {
  const [key, ...rest] = path.split('.');
  const inner = isObject(settings?.[key]) ? settings[key] : {};
  return { ...settings, [key]: rest.length ? withValue(inner, rest.join('.'), value) : value };
}

/** The settings with this provider, model and effort for these roles. What is not given stays. */
export const withRoles = (settings, roles, wanted) => roles.reduce((all, role) => Object.entries(wanted).reduce((some, [key, value]) => withValue(some, `agents.${role}.${key}`, value), all), settings);

export const valueAt = (settings, path) => path.split('.').reduce((value, key) => value?.[key], settings);

/**
 * Where a value of this environment is kept: in its section when the project has it there, or when only the defaults of the environments differ in it, otherwise in the shared part.
 * In the shared part such a value would turn the defaults of the cloud off and leave it with half of a choice.
 */
export function placeOf(project, environment, path) {
  const { local, cloud, ...shared } = project;
  const differs = valueAt(shared, path) === undefined && valueAt(defaultsFor('cloud', shared), path) !== undefined;
  return differs || valueAt(project[environment], path) !== undefined ? `${environment}.${path}` : path;
}

/** Every single value of the settings with its path, such as ["agents.coder.effort", "high"]. */
export const values = (settings, path = []) => Object.entries(settings).flatMap(([key, value]) => (isObject(value) ? values(value, [...path, key]) : [[[...path, key].join('.'), value]]));

/** The same model may carry a context suffix or the date of its snapshot. */
export function sameModel(a, b) {
  const plain = (name) => name?.replace(/\[1m\]$/, '').replace(/-\d{8}$/, '');
  return a !== undefined && plain(a) === plain(b);
}
