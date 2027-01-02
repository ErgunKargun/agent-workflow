/** The choice with which a piece of work begins: the program and the model of the main session, then those of the roles. It counts for one session; the settings of the project stay as they are. */
import { adopt, tryOut } from './adopt.mjs';
import { overview } from './agents.mjs';
import { readChoice } from './choice.mjs';
import { program as claude } from './claude.mjs';
import { bullets, current, input, refuse, say, session, table } from './cli.mjs';
import { codexModels } from './codex.mjs';
import { withRoles } from './config.mjs';
import { passOn } from './handover.mjs';
import { HARNESSES } from './harness.mjs';
import { checkMain, UNCHOSEN } from './policy.mjs';
import { changeSession, readSession } from './project.mjs';
import { run } from './run.mjs';

export const USAGE = `  aw choose                      shows the programs on this computer, their models and who does what in this session
  aw choose main <program> <model> <effort>
                                 the main session; if it should run in another program, this prints how the user opens it
                                 there. Reads from standard input what the user asked for
  aw choose roles <program> <model> [effort] [role ...]
                                 these roles, or all that are on; without an effort each keeps its own
  aw choose keep                 the roles work as the settings say`;

/** How the main session opens in each program, with its first message. */
const OPENS = {
  claude: ({ model, effort }, text) => `claude --model ${model} --effort ${effort} "${text}"`,
  codex: ({ model, effort }, text) => `codex --model ${model} --config model_reasoning_effort=${effort} "${text}"`,
  copilot: ({ model, effort }, text) => `copilot --model ${model} --reasoning-effort ${effort} --interactive "${text}"`,
};

/** The project and what is remembered of the session, which has to be an open one. */
function here() {
  const project = current();
  return { project, known: readSession(project, session) ?? refuse('A choice belongs to an open session; the main session runs this command there.') };
}

const choiceOf = (what, args, project) => {
  const choice = readChoice([what, ...args], project.config.agents);
  return choice.problem ? refuse(choice.problem) : choice;
};

/** What the main session runs with, as the hook saw it, and what the user has to change about that. */
function mainLines(config, { harness = 'claude', runs } = {}) {
  if (!runs) return [];
  const wrong = checkMain(config, { harness, ...runs, chosen: true });
  return [`This session runs in ${HARNESSES[harness].name} with ${runs.model ?? 'a model that cannot be read'} and the effort ${runs.effort ?? 'unknown'}.`, ...(wrong ? [`No role starts like that: ${wrong}`] : [])];
}

/** One line for each program: whether it is here, and which models it says it has. */
function programs({ agents }) {
  const named = (provider) => [...new Set(Object.values(agents).filter((one) => one.provider === provider).map(({ model }) => model))].join(', ');
  return Promise.all(Object.entries(HARNESSES).map(async ([program, { name, provider }]) => {
    const [{ stdout, missing }, list] = await Promise.all([run(program === 'claude' ? claude() : program, ['--version'], { timeoutMs: 30_000 }), program === 'codex' ? codexModels() : null]);
    const version = missing ? 'not installed' : /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? 'unknown';
    const models = list?.models?.filter(({ isListed }) => isListed).map(({ model, efforts }) => `${model} (${efforts.join(', ')})`).join('; ');
    return [program, name, version, models ?? list?.problem ?? (missing ? '' : `${named(provider) ? `in the settings: ${named(provider)}; ` : ''}the user sees all of them there with /model`)];
  }));
}

async function main(args) {
  const project = current();
  const known = readSession(project, session);
  const { program, roles, wanted } = choiceOf('main', args, project);
  const { name } = HARNESSES[program];
  const overrides = withRoles(project.overrides, roles, wanted);
  if (known && (known.harness ?? 'claude') === program) {
    const { next, errors } = await adopt(project, known, overrides);
    return say(...(errors.length ? [`The settings are wrong, so no role starts:\n${bullets(errors)}`] : []), `The main session is this one, with ${wanted.model} and the effort ${wanted.effort}.`, ...mainLines(next.config, known), 'Now ask about the roles.');
  }
  if (project.environment === 'cloud') refuse(`A session in the cloud cannot pass the work on to ${name}, because the user has no terminal there. The main session stays in this one. The roles can work in any program that is logged in here.`);
  await tryOut(project, overrides);
  const sentence = passOn(project, wanted, await input());
  return say(`The main session should run in ${name}, and this session cannot turn into it. The user opens it in the folder ${project.root}:`, '', `    ${OPENS[program](wanted, sentence)}`, '',
    `In T3 Code, Herdr or the like: a new session of ${name} in this project, with ${wanted.model} and the effort ${wanted.effort}, and this as its first message:`, '', `    ${sentence}`, '',
    'Show the user both ways and end your turn. The work goes on there; do nothing more for it here. The sentence works once, within a day.');
}

async function roles(args) {
  const { project, known } = here();
  const choice = choiceOf('roles', args, project);
  const { next, errors } = await adopt(project, known, withRoles(project.overrides, choice.roles, choice.wanted), { chosen: true });
  return say(...(errors.length ? [`The settings are wrong, so no role starts:\n${bullets(errors)}`] : []), overview(next.config), '', 'This counts from the next message of the user until this session ends. To keep it for the project: aw config publish');
}

function keep() {
  const { project } = here();
  changeSession(project, session, { chosen: true });
  say('The roles work as the settings say.', '', overview(project.config));
}

export const commands = {
  async choose([what, ...args]) {
    const actions = { main, roles, keep };
    if (what) return Object.hasOwn(actions, what) ? actions[what](args) : refuse(USAGE);
    const project = current();
    const known = readSession(project, session);
    return say(table(['Name here', 'Program', 'Version', 'Models'], await programs(project.config)), '', ...mainLines(project.config, known ?? {}), 'Who does what in this session:', '', overview(project.config));
  },
};

/** Refuses new work until the user has said who does it. Somebody who works in a terminal has no session and needs no question. */
export function needChoice(project) {
  const known = readSession(project, session);
  if (known && !known.chosen) refuse(UNCHOSEN);
}
