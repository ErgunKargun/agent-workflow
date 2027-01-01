/** The registry of third-party skills: which ones were reviewed, who may use them and when. */
import { readFileSync } from 'node:fs';

export const SKILLS = JSON.parse(readFileSync(new URL('../skills.json', import.meta.url), 'utf8'));
/** Programs that a skill brings along although nobody could review them. */
export const BLOCKED = Object.values(SKILLS).flatMap(({ blocked = [] }) => blocked);
/** What stands in the registry for a review, in the words of the user. */
const RESULTS = { passed: 'passed', limited: 'limited', open: 'not done', rejected: 'not used' };
/** The marketplace of this repository. It installs the commit that was reviewed, and only the folder of the skill. */
const OWN = 'agent-workflow';

/** Whether its review allows to switch a skill on. */
export const isReviewed = (name) => ['passed', 'limited'].includes(SKILLS[name].review.result);
const isOn = ({ skills }, name) => skills?.[name] === true;

/** The skills that are on for a role, with the condition under which it uses them. */
export const skillsOf = (config, role) => Object.entries(SKILLS).flatMap(([name, { when }]) => (isOn(config, name) && when[role] ? [{ name, when: when[role] }] : []));

/** Why a role may not load a skill, or null. For one that is not registered the usual permissions count. */
export function skillProblem(config, role, name = '') {
  // Whichever plugin brings it: "ponytail:ponytail" and "another:ponytail" are the same skill.
  const known = name.split(':').find((part) => Object.hasOwn(SKILLS, part));
  if (!known || skillsOf(config, role).some((skill) => skill.name === known)) return null;
  if (!isReviewed(known)) return `The skill ${known} is not used: ${SKILLS[known].review.notes}`;
  if (!isOn(config, known)) return `The skill ${known} is off in this project. The user can switch it on: aw config set skills.${known} true`;
  return `The skill ${known} is not meant for the ${role} role. Who uses it when: aw skills ${known}`;
}

/** Stands for the plugins where none are used: outside of Claude Code every program reads the files that skill-files.mjs brings. */
export const BROUGHT = 'brought';

/**
 * How a skill is installed.
 * @param plugins what installedPlugins in claude.mjs returned, or BROUGHT
 * @returns `ready` is true when the reviewed version is there, and null when that could not be read
 */
function installation(name, plugins) {
  if (plugins === BROUGHT) return { ready: true, text: 'aw brings its files' };
  if (!plugins) return { ready: null, text: 'not readable' };
  const { commit, version, marketplace } = SKILLS[name];
  const all = plugins.filter(({ id }) => id.split('@')[0] === name);
  const found = all.filter(({ enabled }) => enabled);
  if (found.length === 0) return { ready: false, text: all.length ? 'installed, but switched off in Claude Code' : 'not installed' };
  // Claude Code names what our marketplace installs after its commit.
  const other = found.find((plugin) => (marketplace ? plugin.version !== version : !plugin.version?.startsWith(commit.slice(0, 12))));
  if (other) return { ready: false, text: `installed, but not the reviewed version: ${other.id} ${other.version}` };
  return { ready: true, text: found.length > 1 ? `installed (${found.length} times: ${found.map(({ id }) => id).join(', ')})` : 'installed' };
}

/** The skills that are on, but not installed as they were reviewed. */
export const missingSkills = (config, plugins) => Object.keys(SKILLS).filter((name) => isOn(config, name) && installation(name, plugins).ready === false);

/** The commands that install these skills on a computer. Adding a marketplace that is there already leaves its old list, so that is renewed as well. */
export const installCommands = (names, plugins) => [
  ...(names.some((name) => !SKILLS[name].marketplace) ? [`claude plugin marketplace add ErgunKargun/${OWN}`, `claude plugin marketplace update ${OWN}`] : []),
  ...names.map((name) => {
    const id = `${name}@${SKILLS[name].marketplace ?? OWN}`;
    const here = plugins.find((plugin) => plugin.id === id);
    return `claude plugin ${!here ? 'install' : here.enabled ? 'update' : 'enable'} ${id}`;
  }),
];

/** The registry as rows for a table: name, state, roles, review, installation. */
export const skillRows = (config, plugins) => Object.entries(SKILLS).map(([name, { when, review }]) => [name, isOn(config, name) ? 'on' : 'off', Object.keys(when).join(', ') || '—', RESULTS[review.result], installation(name, plugins).text]);

/** Everything the registry holds about one skill, line by line. */
export function describe(name, config, plugins) {
  const { source, path, commit, version, license, when, blocked, review } = SKILLS[name];
  return [
    `${name}: ${isOn(config, name) ? 'on' : 'off'}, ${installation(name, plugins).text}`,
    `Source: ${source}${path && path !== '.' ? `, folder ${path}` : ''}`,
    `Reviewed commit: ${commit}${version ? ` (${version})` : ''}${license ? `, license ${license}` : ''}`,
    `Review (${review.date}): ${RESULTS[review.result]}. ${review.notes}`,
    ...Object.entries(when).map(([role, text]) => `- ${role}: ${text}`),
    ...(blocked ? [`Program that is not run: ${blocked.join(', ')}`] : []),
  ];
}
