/** The commands of `aw` for work no item stands behind: the portfolio and refactoring. */
import { activity } from './agents.mjs';
import { current, input, refuse, say, session, WAITS } from './cli.mjs';
import { wait } from './flow.mjs';
import { preparePortfolio, sendPortfolio, skipPortfolio } from './portfolio.mjs';
import { readRefactor, sendRefactor, startRefactor } from './refactor.mjs';

export const USAGE = `  aw portfolio                   prepares a copy of the portfolio site for the released version, or opens it again
  aw portfolio send              commits and pushes the copy and opens its pull request; reads the description from standard input
  aw portfolio skip <reason>     does not show the last version in the portfolio; closes an open portfolio pull request
  aw refactor                    shows the state of the refactor role and of its open pull request
  aw refactor start [branch] [--scheduled]
                                 opens a new branch if the role is on, or goes on with a refactoring that is not finished; with
                                 --scheduled it does nothing without a schedule in the settings or while the pull request waits for others
  aw refactor pr <title>         pushes the branch and opens or updates its pull request; reads the description from standard input
  aw refactor wait               waits for GitHub; gives up when Codex does not start in 15 minutes or nothing happens for half an hour`;

/** What to do when waiting for the pull request of a refactoring brought nothing. */
export const afterWaiting = ({ waitsFor, noReview }) => {
  if (waitsFor !== 'github') return null;
  return noReview
    ? 'For 15 minutes Codex has not looked at the last commit. If nobody has written `@codex review` on the pull request for it, write that once and wait again. If somebody has, stop and tell the user.'
    : 'No result for half an hour. Wait once more; if there is still none, stop and tell the user.';
};

/** Where the refactoring stands, for the user. */
const describe = ({ pull, waitsFor, why, next }) => [...(pull ? [`Refactoring pull request #${pull.number} ${pull.title}: ${pull.url}`] : []), why, ...(waitsFor ? [`Waiting for: ${WAITS[waitsFor]}`] : []), `Next step: ${next}`];

export const commands = {
  async portfolio([action, ...rest]) {
    const project = current();
    if (action === 'send' && rest.length === 0) {
      const { number, url, files } = await sendPortfolio(project, session, await input());
      return say(
        `Portfolio pull request #${number} is open for review: ${url}`, `Changed files: ${files.join(', ')}`,
        'The checks of that repository on GitHub build and test the site. To wait for the result with an item: aw wait <no>',
      );
    }
    if (action === 'skip') {
      const { tag, record, pull, unread } = await skipPortfolio(project, session, rest.join(' ').trim() || refuse('A reason is needed: aw portfolio skip <reason>'));
      return say(`${tag} will not be shown in the portfolio. The reason is in record #${record}.`, ...(pull ? [`Portfolio pull request #${pull} is closed.`] : []), ...(unread ? ['The portfolio repository could not be read. If a pull request is still open there, the user closes it.'] : []));
    }
    if (action) refuse(USAGE);
    const { record, release, branch, folder, conflicts, known } = await preparePortfolio(project, session);
    return say(
      `Portfolio record for ${release.tag}: #${record.number} ${record.url}`, `Copy of the site: ${folder} (branch ${branch})`,
      known.length ? `Files of the site that name this project: ${known.join(', ')}` : 'The site does not contain the address of this project, so it does not seem to be there yet.',
      ...(conflicts.length ? [`Meanwhile the site has changed in the same places. The coder first resolves the conflicts in these files: ${conflicts.join(', ')}`] : []),
      `Files of the released version: git show ${release.commit}:<file>. Release notes: ${release.url}`,
      'Next step: start the coder. The skill agent-workflow:release says what belongs into its task. Afterwards: aw portfolio send',
    );
  },

  async refactor([action, ...rest]) {
    const project = current(action === 'start');
    const settings = project.config.agents.refactor;
    if (action === 'start') {
      const [name, ...more] = rest.filter((arg) => arg !== '--scheduled');
      if (more.length || name?.startsWith('-')) refuse(USAGE);
      const { branch, goesOn, pull, why } = await startRefactor(project, session, { name, scheduled: rest.includes('--scheduled') });
      return say(
        pull ? `The last refactoring pull request is not finished, so no new one was begun. Now on its branch: ${branch}` : goesOn ? `A refactoring that was broken off goes on: ${branch}` : `Branch ${branch} is ready.`, ...(pull ? [`PR #${pull.number}: ${pull.url}`, why] : []),
        `Next step: start the refactor role. Afterwards: aw refactor pr${pull ? '' : ' <title>'}`,
      );
    }
    if (action === 'pr') {
      const { number, url } = await sendRefactor(project, session, { title: rest.join(' ').trim(), text: await input() });
      return say(`Refactoring pull request #${number} is open for review: ${url}`, 'To wait for the result: aw refactor wait');
    }
    if (action === 'wait') {
      const state = await wait(() => readRefactor(project));
      return say(describe(state), afterWaiting(state) ?? []);
    }
    if (action) refuse(USAGE);
    const state = await readRefactor(project);
    const off = 'The refactor role is off. The user can switch it on: aw config set agents.refactor.enabled true';
    return say(settings.enabled ? `refactor role: ${activity(settings)}` : off, ...(settings.enabled || state.pull ? describe(state) : [state.why]));
  },
};
