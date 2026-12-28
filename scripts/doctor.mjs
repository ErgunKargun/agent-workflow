/** Looks at everything the workflow needs and names what is missing. It changes nothing. */
import { claudeProblems, claudeVersion } from './claude.mjs';
import { codexProblems } from './codex.mjs';
import { resolve } from './config.mjs';
import { git } from './git.mjs';
import { api, repositoryOf, together } from './github.mjs';
import { compareClaude } from './init.mjs';
import { defaults } from './project.mjs';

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
    const [{ login }] = await together([api('GET', 'user'), ...(repository ? [api('GET', `repos/${repository}`)] : [])]);
    if (!repository) return { name: `GitHub (${login})`, problems: root ? ['bu projenin origin adresi GitHub\'da değil; iş kaydı, PR ve birleştirme çalışmaz'] : [] };
    const [owner] = repository.split('/');
    return { name: `GitHub (${repository})`, problems: owner.toLowerCase() === login.toLowerCase() ? [] : [`gh ${login} hesabıyla çalışıyor, ama yalnızca deponun sahibi ${owner} iş açabilir. Hesabı değiştirmek için: gh auth switch`] };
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

/** @returns {Promise<{ name: string, problems: string[] }[]>} in the order in which they should be put right */
export async function examine({ root, found }) {
  const { config: { agents }, errors } = found?.config ? found : resolve({ defaults, project: { version: 1 } });
  // A role with a wrong value is reported by the settings themselves.
  const roles = Object.entries(agents).filter(([role, settings]) => settings.enabled && !errors.some((error) => error.includes(`agents.${role}`))).map(([, settings]) => settings);
  const names = (provider) => [...new Set(roles.filter((r) => r.provider === provider).map(({ model, effort }) => `${model} ${effort}`))].join(', ');
  const [claude, hub, claudeModels, codexModels] = await Promise.all([
    claudeVersion(), github(root), modelProblems(roles.filter((r) => r.provider === 'anthropic')), modelProblems(roles.filter((r) => r.provider === 'openai')),
  ]);
  return [
    version('Node', process.versions.node, '22.0.0', 'https://nodejs.org'),
    version('Git', /\d+(\.\d+)+/.exec(git(process.cwd(), ['--version']) ?? '')?.[0], '2.29.0', 'https://git-scm.com'),
    version('Claude Code', claude, '2.1.345', 'Güncellemek için: claude update'),
    hub,
    project(root, found),
    ...(found?.config ? [{ name: 'Model koruması', problems: protection(root) }] : []),
    { name: `Claude modelleri, gerçek çağrıyla (${names('anthropic')})`, problems: claudeModels },
    ...(names('openai') ? [{ name: `Codex modelleri, yalnızca hesap ve listeden (${names('openai')})`, problems: codexModels }] : []),
  ];
}
