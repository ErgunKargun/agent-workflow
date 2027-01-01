// Host-side only. The model never supplies a card answer or a session identifier.
import { randomUUID } from 'node:crypto';
import { readStart } from '../../scripts/approval.mjs';
import { showCard, takeAnswer } from '../../scripts/cards.mjs';
import { checkStart } from '../../scripts/policy.mjs';
import { changeSession, readProject } from '../../scripts/project.mjs';

export function openWorkflow(dir, environment, askUser) {
  if (!['local', 'cloud'].includes(environment)) throw new Error('Choose local or cloud');
  const id = 'portable-' + randomUUID();
  const env = { AW_SESSION_ID: id, CLAUDE_CODE_REMOTE: String(environment === 'cloud') };
  function current() {
    const project = readProject({ dir, session: id, env });
    if (!project?.config || project.errors.length) throw new Error('Check workflow setup and project settings');
    return project;
  }
  const project = current();
  changeSession(project, id, { id, host: true, root: project.root, startedAt: Date.now(), overrides: {} });
  return {
    env, environment, settings: current,
    async gate(role) {
      const live = current();
      return checkStart(await readStart(live, id, live, role));
    },
    async present(questions) {
      const live = current();
      const call = randomUUID();
      const card = await showCard(live, id, call, questions);
      if (!card?.questions) throw new Error(card?.refused ?? 'No active approval card');
      const answers = await askUser(card.questions);
      return takeAnswer(current(), id, call, { answers });
    },
  };
}
