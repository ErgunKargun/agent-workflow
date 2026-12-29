/** Makes temporary settings permanent with a pull request, without touching the working copy. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { valueAt, values, withValue } from './config.mjs';
import { attempt, git, ONLY_THIS } from './git.mjs';
import { all, api, repositoryOf } from './github.mjs';
import { SETTINGS, withOverrides } from './project.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (value) => `\`${JSON.stringify(value) ?? 'none'}\``;

/** The tree of a commit with one file changed. It is built in an index of its own. */
function treeWith(root, commit, path, text) {
  const folder = mkdtempSync(join(tmpdir(), 'aw-index-'));
  const step = (args, input) => git(root, args, { input, env: { GIT_INDEX_FILE: join(folder, 'index') } })?.trim() ?? null;
  try {
    const blob = step(['hash-object', '-w', '--stdin'], text);
    const ready = blob && step(['read-tree', commit]) !== null && step(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]) !== null;
    return ready ? step(['write-tree']) : null;
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function push(root, tree, parent, branch, message) {
  if (git(root, ['ls-remote', '--exit-code', 'origin', `refs/heads/${branch}`]) !== null) return;
  const commit = git(root, ['commit-tree', tree, '-p', parent, '-m', message])?.trim();
  if (!commit) throw new Error('The commit could not be made. Are user.name and user.email set in Git?');
  await attempt(root, `${branch} could not be pushed`, ['push', '--quiet', ...ONLY_THIS, 'origin', `${commit}:refs/heads/${branch}`]);
}

/**
 * Opens the pull request, or finds the open one for the same change.
 * @param project read from GitHub just now
 * @returns {Promise<{ url: string, others: string[] }>} `others` are older open pull requests that change the settings too
 */
export async function publish(project) {
  const { root, commit: parent, defaultBranch: base, environment, overrides } = project;
  const repository = repositoryOf(root);
  if (!parent || !repository) throw new Error('The default branch on GitHub could not be read, so no pull request can be opened. For the reason: aw doctor');
  const { config: old } = withOverrides(project, {});
  const changes = values(overrides).filter(([path, value]) => !same(valueAt(old, path), value)).map(([path, value]) => ({
    // A value the project has in the section of this environment would win over one in the shared part.
    path: valueAt(project.project[environment], path) === undefined ? path : `${environment}.${path}`, before: valueAt(old, path), value,
  }));
  if (changes.length === 0) throw new Error('There is no setting to keep: the session has the same as the project.');
  const settings = changes.reduce((all, { path, value }) => withValue(all, path, value), project.project);
  const { errors } = withOverrides({ ...project, project: settings }, {});
  if (errors.length) throw new Error(`The settings of the project would be invalid:\n- ${errors.join('\n- ')}`);

  const tree = treeWith(root, parent, SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
  if (!tree) throw new Error('Git could not prepare the new settings file.');
  // The same change on the same commit gets the same name, so a second try continues where the first one stopped.
  const branch = `chore/agentic-config-${tree.slice(0, 10)}`;
  // A branch of the same name in a fork belongs to somebody else.
  const ours = ({ head }) => head.repo?.full_name.toLowerCase() === repository.toLowerCase() && head.ref.startsWith('chore/agentic-config-');
  const open = (await all(`repos/${repository}/pulls`, { state: 'open' })).filter(ours);
  const others = open.filter((pr) => pr.head.ref !== branch).map((pr) => pr.html_url);
  // A gate that does not know this file yet would merge the change without asking.
  const hold = ({ number, html_url: url, labels = [] }) => labels.some(({ name }) => name === 'hold') || api('POST', `repos/${repository}/issues/${number}/labels`, { labels: ['hold'] })
    .catch((error) => { throw new Error(`The pull request is open, but not its label "hold", so the gate could merge it without asking: ${url}\n${error.message}`); });
  const found = open.find((pr) => pr.head.ref === branch);
  if (found) {
    await hold(found);
    return { url: found.html_url, others };
  }

  const title = `chore: change ${changes.map(({ path }) => path).join(', ')}`;
  await push(root, tree, parent, branch, title);
  const body = ['This changes the settings of the agent system. You merge it; from then on it is in force for new sessions.', '', '| Setting | Now | New |', '|---|---|---|', ...changes.map(({ path, before, value }) => `| \`${path}\` | ${show(before)} | ${show(value)} |`)].join('\n');
  const opened = await api('POST', `repos/${repository}/pulls`, { title, head: branch, base, body });
  await hold(opened);
  return { url: opened.html_url, others };
}
