/** Looks at everything the workflow needs and names what is missing. It changes nothing. */
import { claudeProblems, claudeVersion, installedPlugins } from './claude.mjs';
import { codexProblems } from './codex.mjs';
import { defaults, resolve } from './config.mjs';
import { git } from './git.mjs';
import { api, placeOf, repositoryOf, together, unlessMissing } from './github.mjs';
import { compareClaude } from './init.mjs';
import { siteFor } from './portfolio.mjs';
import { missingSkills } from './skills.mjs';
import { actionsIn, readWorkflows, ruleProblems, workflowProblems } from './workflows.mjs';

/** Why roles with these settings cannot run. Every pair of model and effort is looked at once. */
export async function modelProblems(roles) {
  const pairs = (provider) => [...new Map(roles.filter((r) => r.provider === provider).map(({ model, effort }) => [`${model} ${effort}`, { model, effort }])).values()];
  const [claude, codex] = [pairs('anthropic'), pairs('openai')];
  return (await Promise.all([claude.length ? claudeProblems(claude) : [], codex.length ? codexProblems(codex) : []])).flat();
}

const atLeast = (version, wanted) => version.localeCompare(wanted, 'en', { numeric: true }) >= 0;
const version = (name, found, wanted, fix) => ({ name: `${name} ${found ?? ''}`.trim(), problems: found && atLeast(found, wanted) ? [] : [`at least ${wanted} is needed. ${fix}`] });

async function github(root) {
  const repository = root && repositoryOf(root);
  try {
    const [{ login }, about] = await together([api('GET', 'user'), ...(repository ? [api('GET', `repos/${repository}`)] : [])]);
    if (!repository) return { name: `GitHub (${login})`, problems: root ? ['the origin of this project is not on GitHub; work items, pull requests and merging do not work'] : [] };
    const [owner] = repository.split('/');
    return { name: `GitHub (${repository})`, isPrivate: about.private, problems: owner.toLowerCase() === login.toLowerCase() ? [] : [`gh works with the account ${login}, but only the owner of the repository, ${owner}, can open work items. To change the account: gh auth switch`] };
  } catch (error) {
    return { name: 'GitHub', problems: [`${error.message}. To log in: gh auth login`] };
  }
}

function project(root, found) {
  if (!found) return { name: 'Project settings', problems: ['the agent system is not installed in this folder. To install it: aw init'] };
  return { name: `Project settings${found.source ? `: ${found.source}` : ''}`, problems: found.notice ? [found.notice] : found.errors };
}

function protection(root) {
  try {
    // The effort is compared whenever a role starts; these two decide whether another model may step in.
    const wrong = [...compareClaude(root).missing, ...compareClaude(root).other].filter(([key]) => key !== 'effortLevel');
    return wrong.map(([key, value]) => `.claude/settings.json must have ${key} = ${JSON.stringify(value)}. If it is missing, aw init adds it`);
  } catch (error) {
    return [error.message];
  }
}

/** Reads something from GitHub and judges it. GitHub answers 403 when the plan of the repository or the key does not cover it; `note` says so. */
const judged = (path, name, judge, note) => api('GET', path).then((found) => ({ name, problems: judge(found) }), (error) => (error.status === 403 ? { name, problems: [], note } : { name, problems: [error.message] }));

/** Whether the site of the owner can be read, if this project is shown there. A release does not need it, so it is never a mistake. */
async function portfolio(project) {
  try {
    const site = await siteFor(project);
    return site ? [await api('GET', placeOf(site).path).then(() => ({ name: 'Portfolio', problems: [] }))] : [];
  } catch (error) {
    return [{ name: 'Portfolio', problems: [], note: `the site could not be read, so versions cannot be shown there: ${error.message}. In the cloud that repository has to be added to the session, on the computer the login of gh has to cover it. If this project shall not be shown there: portfolio.enabled = false` }];
  }
}

/** Whether these actions are there in the versions the workflows name. GitHub says so only when it runs them, and then nothing merges. */
async function versions(used) {
  const [source, name] = ['repos/ErgunKargun/agent-workflow', 'Action versions'];
  try {
    // A session in the cloud may not be allowed to read this repository. That must not look like an action that is missing.
    await api('GET', source);
    const found = await together(used.map((action) => {
      const [path, ref] = action.split('@');
      return unlessMissing(api('GET', `${source}/contents${path}/action.yml`, { ref }));
    }));
    const missing = used.filter((_, i) => !found[i]).map((action) => `agent-workflow${action}`);
    return { name, problems: missing.length ? [`Not in the version that is written there: ${missing.join(', ')}. The workflows need a version that has these actions; until "v1" moves on, that is the newest commit of "master".`] : [] };
  } catch (error) {
    return { name, problems: [], note: `could not be read. ${error.message}` };
  }
}

/** Whether GitHub has the actions, protects the default branch and scans the code. */
function onGitHub(root, branch, { checks }, { files, isPrivate }) {
  const path = `repos/${repositoryOf(root)}`;
  const scanned = Object.values(files).some((text) => /uses:\s*github\/codeql-action\/analyze@/.test(text));
  const used = [...new Set(Object.values(files).flatMap((text) => actionsIn(text)))];
  return Promise.all([
    ...(used.length ? [versions(used)] : []),
    judged(`${path}/rules/branches/${encodeURIComponent(branch)}`, `Protection of ${branch}`, (rules) => {
      const problems = ruleProblems(rules, checks);
      return problems.length ? [...problems, 'aw ruleset prints the rules. The user imports them on GitHub: Settings > Rulesets > New ruleset > Import a ruleset.'] : [];
    }, 'GitHub offers no rules for this repository; private ones need a paid plan. Only the hooks and the gate protect the branch'),
    isPrivate ? { name: 'CodeQL', problems: [], note: 'runs in personal accounts only for public repositories, so no code is scanned here' }
      : judged(`${path}/code-scanning/default-setup`, 'CodeQL', ({ state }) => (scanned || state === 'configured' ? [] : ['The code is not scanned. The user switches it on: on GitHub under Settings > Advanced Security > CodeQL analysis > Set up > Default']),
        'its state cannot be read with this login. On GitHub "CodeQL analysis" should be on under Settings > Advanced Security'),
  ]);
}

/** A skill only gives advice, so one that is missing is no fault. */
async function skills(config) {
  const plugins = await installedPlugins();
  const missing = plugins && missingSkills(config, plugins);
  return { name: 'Skills', problems: [], ...(!plugins ? { note: 'the installed plugins could not be read' } : missing.length && { note: `${missing.join(', ')} not installed in the reviewed version, the roles work without. How to install: aw skills` }) };
}

/** @returns {Promise<{ name: string, problems: string[], note?: string }[]>} in the order in which they should be put right. `note` says why something could not be judged */
export async function examine({ root, found }) {
  const { config, errors } = found?.config ? found : resolve({ project: { version: 1 } });
  // A role with a wrong value is reported by the settings themselves.
  const roles = Object.entries(config.agents).filter(([role, settings]) => settings.enabled && !errors.some((error) => error.includes(`agents.${role}`))).map(([, settings]) => settings);
  const names = (provider) => [...new Set(roles.filter((r) => r.provider === provider).map(({ model, effort }) => `${model} ${effort}`))].join(', ');
  const [claude, hub, claudeModels, codexModels, advice] = await Promise.all([
    claudeVersion(), github(root), modelProblems(roles.filter((r) => r.provider === 'anthropic')), modelProblems(roles.filter((r) => r.provider === 'openai')), skills(config),
  ]);
  const files = found?.config ? readWorkflows(root, found.commit) : {};
  const rules = errors.length ? defaults : found?.rules;
  const remote = found?.commit && hub.problems.length === 0 ? (await Promise.all([onGitHub(root, found.defaultBranch, rules, { files, isPrivate: hub.isPrivate }), portfolio({ ...found, rules })])).flat() : [];
  return [
    version('Node', process.versions.node, '22.0.0', 'https://nodejs.org'),
    version('Git', /\d+(\.\d+)+/.exec(git(process.cwd(), ['--version']) ?? '')?.[0], '2.29.0', 'https://git-scm.com'),
    version('Claude Code', claude, '2.1.345', 'To update: claude update'),
    hub,
    project(root, found),
    ...(found?.config ? [{ name: 'Model protection', problems: protection(root) }, { name: 'Workflows', problems: workflowProblems(files, rules) }] : []),
    ...remote,
    { name: `Claude models, with a real call (${names('anthropic')})`, problems: claudeModels },
    ...(names('openai') ? [{ name: `Codex models, only from the account and the list (${names('openai')})`, problems: codexModels }] : []),
    advice,
  ];
}
