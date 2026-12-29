import { together } from '../../scripts/github.mjs';
import { notesOf, productionProblems, readRelease, releaseProblems } from '../../scripts/release.mjs';
import { api, fileAt, hub, input, owner, readSettings, repository, unlessMissing } from '../hub.mjs';
import { fail, page, setOutput, show } from '../output.mjs';

const { GITHUB_EVENT_NAME: event, GITHUB_REF: ref, GITHUB_ACTOR: actor, GITHUB_TRIGGERING_ACTOR: starter } = process.env;
const [version, commit] = [input('version'), input('commit')];
const tag = `v${version}`;

/** The commit the tag points to, or null when there is no such tag. GitHub says that with 422. */
const tagged = () => hub.get(`/commits/tags/${tag}`).then(({ sha }) => sha, (error) => { if ([404, 422].includes(error.status)) return null; throw error; });
const published = () => unlessMissing(hub.get(`/releases/tags/${tag}`));

/** Whether this run is one the user may have started. */
function originProblems(branch) {
  if (event !== 'workflow_dispatch' || ref !== `refs/heads/${branch}`) return [`A version only comes out in a run that was started by hand on ${branch}.`];
  if ([actor, starter].some((login) => login?.toLowerCase() !== owner.toLowerCase())) return ['Only the owner of the repository can start a release.'];
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[0-9a-f]{40}$/.test(commit)) return [`The version number or the commit is invalid: "${version}", "${commit}"`];
  return [];
}

/** Why the release may not come out, and the settings it was judged by. A release that is out already is not judged again, only its way to production. */
async function judge() {
  const { private: isPrivate, default_branch: branch } = await hub.get('');
  const wrong = originProblems(branch);
  if (wrong.length) return { problems: wrong };
  const [settings, held, release] = await together([readSettings(branch), tagged(), published()]);
  if (!settings) return { problems: ['The repository has no .agentic/config.json.'] };
  if (held && held !== commit) return { problems: [`The tag ${tag} exists already for another commit: ${held}. A tag is not moved, a new number is needed.`] };
  const { production, rollback } = settings.release;
  const [facts, environment, wayBack] = await together([
    release ? null : readRelease(hub, branch), ...(production ? [unlessMissing(hub.get('/environments/production')), fileAt(rollback, commit)] : []),
  ]);
  return {
    release, production, rollback,
    problems: [...(facts ? releaseProblems(facts, { version, commit }, settings) : []), ...(production ? productionProblems({ owner, isPrivate, environment, rollback: Boolean(wayBack?.trim()) }, settings) : [])],
  };
}

/** Makes the release and reads it back. */
async function publish() {
  const body = notesOf(await fileAt('CHANGELOG.md', commit), version) ?? '';
  await api(`repos/${repository}/releases`, { method: 'POST', body: { tag_name: tag, target_commitish: commit, name: tag, body, generate_release_notes: true, make_latest: 'true' } });
  const [held, release] = await together([tagged(), published()]);
  if (held !== commit || !release) throw new Error(`${tag} is out, but GitHub does not show it for commit ${commit}.`);
  return release;
}

const { problems, release, production, rollback } = await judge();
if (problems.length) {
  show(`## ${tag} did not come out`, '', ...problems.map((problem) => `- ${problem}`));
  fail(`${tag} did not come out: ${problems.join(' | ')}`);
} else {
  const { html_url: url } = release ?? await publish();
  setOutput('tag', tag);
  setOutput('production', production);
  setOutput('rollback', rollback);
  show(`## ${tag} ${release ? 'was out already' : 'is out'}`, '', url, ...(production ? ['', `The deployment to production waits for your approval on GitHub: ${page}`] : []));
  console.log(`${tag} ${release ? 'was out already' : 'is out'}: ${url}`);
}
