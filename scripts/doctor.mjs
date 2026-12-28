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
const version = (name, found, wanted, fix) => ({ name: `${name} ${found ?? ''}`.trim(), problems: found && atLeast(found, wanted) ? [] : [`en az ${wanted} gerekli. ${fix}`] });

async function github(root) {
  const repository = root && repositoryOf(root);
  try {
    const [{ login }, about] = await together([api('GET', 'user'), ...(repository ? [api('GET', `repos/${repository}`)] : [])]);
    if (!repository) return { name: `GitHub (${login})`, problems: root ? ['bu projenin origin adresi GitHub\'da değil; iş kaydı, PR ve birleştirme çalışmaz'] : [] };
    const [owner] = repository.split('/');
    return { name: `GitHub (${repository})`, isPrivate: about.private, problems: owner.toLowerCase() === login.toLowerCase() ? [] : [`gh ${login} hesabıyla çalışıyor, ama yalnızca deponun sahibi ${owner} iş açabilir. Hesabı değiştirmek için: gh auth switch`] };
  } catch (error) {
    return { name: 'GitHub', problems: [`${error.message}. Giriş için: gh auth login`] };
  }
}

function project(root, found) {
  if (!found) return { name: 'Proje ayarı', problems: ['bu klasörde ajan sistemi kurulu değil. Kurmak için: aw init'] };
  return { name: `Proje ayarı${found.source ? `: ${found.source}` : ''}`, problems: found.notice ? [found.notice] : found.errors };
}

function protection(root) {
  try {
    // The effort is compared whenever a role starts; these two decide whether another model may step in.
    const wrong = [...compareClaude(root).missing, ...compareClaude(root).other].filter(([key]) => key !== 'effortLevel');
    return wrong.map(([key, value]) => `.claude/settings.json içinde ${key} = ${JSON.stringify(value)} olmalı. Eksikse aw init ekler`);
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
    return site ? [await api('GET', placeOf(site).path).then(() => ({ name: 'Portföy', problems: [] }))] : [];
  } catch (error) {
    return [{ name: 'Portföy', problems: [], note: `site okunamadı, sürümler orada gösterilemez: ${error.message}. Bulutta o depo oturuma eklenmeli, bilgisayarda gh girişi onu kapsamalı. Bu proje orada gösterilmeyecekse: portfolio.enabled = false` }];
  }
}

/** Whether these actions are there in the versions the workflows name. GitHub says so only when it runs them, and then nothing merges. */
async function versions(used) {
  const [source, name] = ['repos/ErgunKargun/agent-workflow', 'Action sürümleri'];
  try {
    // A session in the cloud may not be allowed to read this repository. That must not look like an action that is missing.
    await api('GET', source);
    const found = await together(used.map((action) => {
      const [path, ref] = action.split('@');
      return unlessMissing(api('GET', `${source}/contents${path}/action.yml`, { ref }));
    }));
    const missing = used.filter((_, i) => !found[i]).map((action) => `agent-workflow${action}`);
    return { name, problems: missing.length ? [`Yazılan sürümde bulunmuyor: ${missing.join(', ')}. İş akışlarına bu action'ları içeren bir sürüm yazılmalı; "v1" ilerleyene kadar bu, "master" dalının son commit'idir.`] : [] };
  } catch (error) {
    return { name, problems: [], note: `okunamadı. ${error.message}` };
  }
}

/** Whether GitHub has the actions, protects the default branch and scans the code. */
function onGitHub(root, branch, { checks }, { files, isPrivate }) {
  const path = `repos/${repositoryOf(root)}`;
  const scanned = Object.values(files).some((text) => /uses:\s*github\/codeql-action\/analyze@/.test(text));
  const used = [...new Set(Object.values(files).flatMap((text) => actionsIn(text)))];
  return Promise.all([
    ...(used.length ? [versions(used)] : []),
    judged(`${path}/rules/branches/${encodeURIComponent(branch)}`, `${branch} dalının koruması`, (rules) => {
      const problems = ruleProblems(rules, checks);
      return problems.length ? [...problems, 'Kural dosyasını aw ruleset yazar. Kullanıcı onu GitHub\'da Settings > Rulesets > New ruleset > Import a ruleset ile içe aktarır.'] : [];
    }, 'GitHub bu depoda kural sunmuyor; özel depoda ücretli plan ister. Dalı yalnızca kancalar ve kapı korur'),
    isPrivate ? { name: 'CodeQL', problems: [], note: 'kişisel hesapta yalnızca herkese açık depoda çalışır, burada kod taranmaz' }
      : judged(`${path}/code-scanning/default-setup`, 'CodeQL', ({ state }) => (scanned || state === 'configured' ? [] : ['Kod taranmıyor. Kullanıcı açar: GitHub\'da Settings > Advanced Security > CodeQL analysis > Set up > Default']),
        'durumu bu girişle okunamıyor. GitHub\'da Settings > Advanced Security altında "CodeQL analysis" açık olmalı'),
  ]);
}

/** A skill only gives advice, so one that is missing is no fault. */
async function skills(config) {
  const plugins = await installedPlugins();
  const missing = plugins && missingSkills(config, plugins);
  return { name: 'Beceriler', problems: [], ...(!plugins ? { note: 'kurulu eklentiler okunamadı' } : missing.length && { note: `${missing.join(', ')} incelenen sürümde kurulu değil, roller onsuz çalışır. Nasıl kurulacağı: aw skills` }) };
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
    version('Claude Code', claude, '2.1.345', 'Güncellemek için: claude update'),
    hub,
    project(root, found),
    ...(found?.config ? [{ name: 'Model koruması', problems: protection(root) }, { name: 'İş akışları', problems: workflowProblems(files, rules) }] : []),
    ...remote,
    { name: `Claude modelleri, gerçek çağrıyla (${names('anthropic')})`, problems: claudeModels },
    ...(names('openai') ? [{ name: `Codex modelleri, yalnızca hesap ve listeden (${names('openai')})`, problems: codexModels }] : []),
    advice,
  ];
}
