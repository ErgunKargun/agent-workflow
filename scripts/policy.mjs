/** The decisions behind the hooks. Everything here is pure: it gets what was read and returns what may happen. */
import { readChoice } from './choice.mjs';
import { ROLES, sameModel, withValue } from './config.mjs';
import { ONLY_THIS } from './git.mjs';
import { allowed } from './globs.mjs';
import { HARNESSES, nameOf } from './harness.mjs';
import { commands, leavesRunning, opensPrompt, started } from './shell.mjs';
import { BLOCKED } from './skills.mjs';
import { PERMISSION } from './spoken.mjs';

const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

/** Agents of Claude Code that only read. They support the main session and never stand in for a role. */
const HELPERS = new Set(['Explore', 'Plan', 'web-fetch', 'claude-code-guide']);
const MINUTE = 60_000;
/** What only aw and the approval card write into an issue. */
const RECORD = 'agent-workflow:state';

const writes = (config, role) => role !== 'orchestrator' && config.agents?.[role]?.write?.length > 0;

/** How long a command may still run after the time of its role is over. Claude Code ends every command after ten minutes. */
const LAST_COMMAND = 10;

/** What a run may write in the project and until when something of it can still be at work. Its record keeps this, because another session can have other temporary settings. */
export function limitsOf(config, run) {
  const { write, timeoutMinutes } = settingsFor(config, run).agents?.[run.role] ?? {};
  return { write, until: run.startedAt + (timeoutMinutes + LAST_COMMAND) * MINUTE };
}

/** Files that Git usually leaves out although they hold secrets of the user or steer an agent. */
const LOCAL = ['.env*', 'CLAUDE.local.md', '.mcp.json'];

/**
 * Rules for the ignored files whose changes count: these, and every place that a role is kept out of by "!".
 * The role files are left out, because the plugin writes them itself and compares them before each start.
 */
export function guardsOf(config) {
  const closed = Object.values(config.agents ?? {}).flatMap(({ write }) => write ?? []).filter((rule) => rule.startsWith('!')).map((rule) => rule.slice(1));
  return [...new Set([...LOCAL, ...closed]), ...ROLES.map((role) => `!.claude/agents/${role}.md`)];
}

/** The roles that work in a working copy, in the order they started. A run whose session died stops counting when its time is over. One whose record lacks its limits counts. */
export const workingIn = (runs, root, now) => runs
  .filter((run) => run.root === root && !run.endedAt && !(run.until && now > run.until))
  .sort((a, b) => a.startedAt - b.startedAt || (a.id < b.id ? -1 : 1));
/** The one that writes there. A role that writes into the copy of the portfolio counts too, because there is only one of that. */
const writerIn = (runs, root, now) => workingIn(runs, root, now).find((run) => run.portfolio || run.write?.length !== 0);

/** Why a role that keeps failing waits for the user, or null. */
const exhausted = (role, retries, { number, failures }) => (failures[role] > retries ? `${role} has failed ${failures[role]} times in a row on this item, and its tries are used up. Show the user the evidence; if they want to go on: aw retry ${number ? `${number} ` : ''}${role}` : null);

/** Why what a session works on does not let a role start, or null. `work` comes from readStart in approval.mjs. */
function workProblem({ approval, retries, write }, role, work) {
  // Nobody has approved a refactoring, so it stays on a branch of its own and never gets into the work of an item.
  if (role === 'refactor') {
    if (!work?.refactor) return 'The refactor role works only on a branch of its own. First: aw refactor start';
    return work.current === work.refactor ? exhausted(role, retries, work) : `The refactoring is on branch ${work.refactor}, but ${work.current ?? 'no branch'} is checked out in this copy: aw refactor start ${work.refactor}`;
  }
  // The analyst writes the text that gets approved, so it needs an open item but no approval.
  if (approval.length === 0 && role !== 'analyst') return null;
  if (!work) return `The ${role} role does not start without a work item, and this session has none. A new one: aw new <title>. An existing one: aw resume <no>`;
  if (work.problem) return `The work item cannot be read, so ${role} does not start: ${work.problem}`;
  if (work.refactor) return 'This session is on a refactoring, where only the refactor role works. To go back to an item: aw resume <no>';
  if (work.portfolio && role !== 'coder') return 'This session updates the portfolio, where only the coder works. To go back to an item: aw resume <no>';
  // What it writes there is about a release whose documents were approved, and the user merges it.
  if (work.portfolio && work.sending) return 'The copy of the portfolio is being sent at the moment, so nobody can work there. Wait until that is done.';
  if (work.portfolio) return work.gone ? 'The copy of the portfolio is gone. Prepare it again: aw portfolio' : exhausted(role, retries, work);
  const { number, open, blocked, approvals, differs, branch, current, merged, shown } = work;
  if (!open) return `#${number} is closed. For new work: aw new <title>`;
  if (blocked) return `#${number} is on hold: ${blocked} If the user wants to go on: aw block ${number}`;
  const missing = approval.filter((name) => !approvals[name]);
  if (missing.length) return `The ${role} role needs a valid approval of the ${missing.join(' and the ')}. The card asks for it: aw card ${number} ${missing[0]}`;
  const other = approval.filter((name) => differs.includes(name));
  if (other.length) return `${other.map((name) => `${name}.md`).join(' and ')} in this copy is not the approved text. To get the approved one: aw resume ${number}. To get the change approved: aw card ${number} ${other[0]}`;
  if (approval.includes('design') && !branch) return `#${number} has no branch yet: aw start ${number}`;
  // The approvals were for what is merged now. That can still be looked at, but nobody writes for the item any more, not even its documents.
  if (merged && write.length) return `#${number} is merged, and its approval does not cover another change. For a defect or missing documentation of the merged item: aw fix ${number} <record>. For a new request: aw new <title>`;
  if (approval.includes('design') && current !== branch && !shown) return `#${number} is on branch ${branch}, but ${current ?? 'no branch'} is checked out in this copy: aw resume ${number}`;
  return exhausted(role, retries, work);
}

/**
 * Whether a role may start, whichever program runs it.
 * @param work what the session works on
 * @param runs roles that were started, with id, role, root, startedAt, endedAt and their limits
 */
export function checkStart({ config, errors, role, runs, root, now, work }) {
  if (errors.length) return deny(`The settings are invalid, so no role starts:\n- ${errors.join('\n- ')}`);
  if (role === 'orchestrator') return deny('The orchestrator is the main session and cannot be started besides.');
  if (!ROLES.includes(role)) return deny(`"${role ?? 'not given'}" is not a registered role. The roles: ${ROLES.slice(1).join(', ')}.`);
  const settings = config.agents[role];
  if (!settings.enabled) return deny(`The ${role} role is off. The user can switch it on: aw config set agents.${role}.enabled true`);
  const problem = workProblem(settings, role, work);
  if (problem) return deny(problem);
  const writer = writes(config, role) && writerIn(runs, root, now);
  if (writer) return deny(`${writer.role} still seems to be at work (${writer.id}). Only one role can write in a copy; wait until it has ended. If it has really stopped, close its record: aw runs end ${writer.id}`);
  return settings.mode === 'manual' ? ask(PERMISSION.startRole(role)) : null;
}

/** How the user brings the main session to what the settings say. Only in Claude Code each of the two has a command of its own. */
export function howToSwitch({ agents: { orchestrator: { provider, model, effort } } }, harness = 'claude') {
  if (HARNESSES[harness].provider !== provider) return { program: `open the project in ${nameOf(provider)} with ${model} and the effort ${effort}` };
  const both = `type /model and choose ${model} with the effort ${effort}`;
  return harness === 'claude' ? { model: `type /model ${model}`, effort: `type /effort ${effort}` } : { model: both, effort: both };
}

export const UNCHOSEN = 'The user has not said yet which programs and models work in this session. Ask them as the skill agent-workflow:orchestrate describes, then go on.';

/**
 * Why the main session may not hand out work, or null. It has to run as the settings say, whichever program it runs in.
 * @param main what it really runs with: its harness, model and effort, and whether the user has chosen who works in it
 */
export function checkMain(config, { harness = 'claude', model, effort, chosen } = {}) {
  if (!chosen) return UNCHOSEN;
  const wanted = config.agents.orchestrator;
  const how = howToSwitch(config, harness);
  if (how.program) return `This session runs in ${HARNESSES[harness].name}, but the settings want the main session in ${nameOf(wanted.provider)}. Ask the user: either they ${how.program}, or they choose this program for the session, and you run: aw choose main ${harness} <full model name> <effort>`;
  if (model === undefined) return `The model of the main session cannot be read. ${harness === 'claude' ? 'Claude Code has to be 2.1.345 or newer.' : `Ask the user to ${how.model}`}`;
  if (!sameModel(model, wanted.model)) return `The main session runs with ${model}, the settings say ${wanted.model}. Ask the user to ${how.model}`;
  return effort === wanted.effort ? null : `The effort of the main session is ${effort ?? 'not readable'}, the settings say ${wanted.effort}. Ask the user to ${how.effort}`;
}

/** Whether the main session may start this agent. The other parameters are those of checkStart. */
export function checkSpawn({ call, caller, ...start }) {
  const { config, errors } = start;
  const role = call.subagent_type;
  if (caller.agent) return deny('A role cannot start another agent. Say in your report what you need.');
  if ((caller.harness ?? 'claude') !== 'claude') return deny(`In ${HARNESSES[caller.harness].name} no agent of its own takes part, because neither its model nor its files would be checked. Start the role that fits with this command: aw run <role>`);
  if (HELPERS.has(role)) return null;
  const settings = errors.length === 0 && role !== 'orchestrator' && ROLES.includes(role) ? config.agents[role] : null;
  if (!settings?.enabled) return checkStart({ ...start, role });
  if (settings.provider !== 'anthropic') return deny(`The ${role} role runs with ${nameOf(settings.provider)}. Start it with this command: aw run ${role}`);
  const extra = ['model', 'effort', 'isolation'].find((key) => call[key] !== undefined);
  if (extra) return deny(`"${extra}" in the call would override the settings of the role. Leave it out and try again; the model and the effort come only from the settings.`);
  const wrong = checkMain(config, caller);
  return wrong ? deny(wrong) : checkStart({ ...start, role });
}

/** Why the work of a role cannot be used, or null. The model and the effort are the ones that really ran. */
export function checkModel({ config, role, model, effort }) {
  const settings = config.agents[role];
  if (!sameModel(model, settings.model)) return `The ${role} role should run with ${settings.model}, but the model that ran was: ${model ?? 'not readable'}. Do not choose another model, ask the user.`;
  if (effort !== settings.effort) return `The ${role} role should run with the effort ${settings.effort}, but the one that ran was: ${effort ?? 'not readable'}. Ask the user.`;
  return null;
}

/** Why a role must not go on, or null. */
export function checkRun({ config, errors, run, runs, model, effort, now }) {
  if (errors.length) return `The settings are invalid: ${errors[0]}`;
  const settings = config.agents[run.role];
  if (!settings.enabled) return `The ${run.role} role was switched off.`;
  const wrong = checkModel({ config, role: run.role, model, effort });
  if (wrong) return wrong;
  if (now - run.startedAt > settings.timeoutMinutes * MINUTE) return `The time of the ${run.role} role is over (${settings.timeoutMinutes} minutes).`;
  // Two roles that were started in one breath both passed the check at their start; the first one goes on.
  const writer = writes(config, run.role) && writerIn(runs, run.root, now);
  return writer && writer.id !== run.id ? `${writer.role} began to write in this copy earlier (${writer.id}). Start ${run.role} again when that one has ended.` : null;
}

/** The settings that count for a run in the project. In a small job no tester works, so the coder writes the acceptance tests too. For the portfolio it writes nothing here. */
export function settingsFor(config, { role, small, portfolio }) {
  if (role !== 'coder' || !(small || portfolio)) return config;
  return withValue(config, 'agents.coder.write', portfolio ? [] : config.agents.coder.write.filter((rule) => rule !== '!**/acceptance/**'));
}

/** Why nobody writes this file, or null. */
function closed(path) {
  if (/^\.git(\/|$)/i.test(path)) return 'Nobody may write into Git\'s own folder.';
  return /^\.agentic\/config\.json$/i.test(path) ? 'The settings file is not changed by hand. If the user wants a change: aw config set, then aw config publish.' : null;
}

/** Why a role may not write this file, or null. The path is given from the root of the working copy with "/". */
export function checkWrite({ config, role, path }) {
  const reason = closed(path);
  if (reason) return reason;
  const rules = config.agents?.[role]?.write ?? [];
  return allowed(rules, path) ? null : `The ${role} role cannot change ${path}. It may write here: ${rules.join(', ') || 'nowhere'}.`;
}

/**
 * Files that changed during a run although neither its role, nor a role that worked at the same time, nor the orchestrator may change them.
 * @param paths every file that changed, given from the root of the working copy
 */
export function checkChanges({ config, run, runs, paths }) {
  const others = runs.filter((other) => other.id !== run.id && other.root === run.root && (other.endedAt ?? Infinity) >= run.startedAt);
  const rules = [config.agents.orchestrator, run, ...others].map(({ write }) => write ?? []);
  return paths.filter((path) => closed(path) || !rules.some((list) => allowed(list, path)));
}

/** Splits arguments into flags with their values and the rest. Short flags can be written together, as in `-iXPUT`; the first one that takes a value owns what follows. */
function split(args, valued) {
  const flags = [];
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      rest.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') rest.push(arg);
    else if (/^--[^=]+=/.test(arg)) flags.push([arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]);
    else if (arg.startsWith('--')) flags.push([arg, valued.includes(arg) ? args[++i] ?? '' : '']);
    else {
      for (let at = 1; at < arg.length; at++) {
        const name = `-${arg[at]}`;
        const owns = valued.includes(name);
        flags.push([name, owns ? arg.slice(at + 1).replace(/^=/, '') || (args[++i] ?? '') : '']);
        if (owns) break;
      }
    }
  }
  return { flags, rest, has: (...names) => flags.some(([name]) => names.includes(name)), values: (...names) => flags.filter(([name]) => names.includes(name)).map(([, value]) => value) };
}

const WRITE_OUT = `Name the target: git push ${ONLY_THIS.join(' ')} -u origin HEAD:refs/heads/<branch>`;
/** Short names behind which nobody sees what Git does. */
const HIDING = /^!|\b(push|send-pack|http-push|subtree|commit|checkout|switch|branch|symbolic-ref|config|remote)\b/;

/** Flags that leave a push as it is. Git also takes any other flag by its first letters, as in `--mirr`. */
const PUSH_FLAGS = new Set([
  '-u', '--set-upstream', '-n', '--dry-run', '-q', '--quiet', '-v', '--verbose', '--progress', '--no-progress', '--porcelain', '-4', '--ipv4', '-6', '--ipv6', '--atomic', '--no-atomic', '--thin', '--no-thin',
  '--signed', '--no-signed', '--verify', '--no-verify', '--no-force', '--no-force-with-lease', '--no-tags', '-o', '--push-option', '--recurse-submodules', ...ONLY_THIS,
]);

function gitProblem(args, { role, config, branch, plain, short, defaultBranch, portfolio }) {
  let i = 0;
  while (args[i]?.startsWith('-')) i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source'].includes(args[i]) ? 2 : 1;
  const elsewhere = args.slice(0, i).some((arg) => /^(-C|-c|--(git-dir|work-tree|namespace|config-env))/.test(arg));
  const [verb, ...rest] = args.slice(i);
  if ([...args.slice(0, i), ...(verb === 'config' ? rest : [])].some((arg) => /^(--config-env=)?alias\./i.test(arg))) return 'Do not define a short form for Git; write the command itself.';
  if (/[$`{}]/.test(verb ?? '')) return 'It is not certain which Git command would run. Write its name.';
  if (Object.hasOwn(short, verb ?? '') && HIDING.test(short[verb])) return `"git ${verb}" is a short form. Write the command itself: ${short[verb].startsWith('!') ? '' : 'git '}${short[verb]}`;
  if (['send-pack', 'http-push'].includes(verb) || (verb === 'subtree' && rest.includes('push'))) return 'A branch is only sent with git push.';
  if (['commit', 'push'].includes(verb) && !writes(config, role)) return role === 'orchestrator' ? 'The orchestrator does not commit or push; a role does that.' : `The ${role} role only reads and cannot commit or push.`;
  if (['commit', 'push'].includes(verb) && (role === 'documentation' || portfolio)) return `The workflow checks and commits ${portfolio ? 'the copy' : 'the pages'}. Leave the files and write your report.`;
  if (verb === 'push' && role === 'refactor') return 'The workflow pushes the branch. Commit and write your report.';
  if (verb !== 'push') return null;
  const { flags, has, values, rest: [remote = '', ...refs] } = split(rest, ['-o', '--push-option', '--recurse-submodules', '--repo', '--receive-pack', '--exec']);
  if (flags.some(([name]) => /^(--(force|mirror|all|branches|delete|prune)|-[fd]$)/.test(name))) return 'No push may force, delete or send several branches at once.';
  if (flags.some(([name]) => /^--(tags|follow-tags)$/.test(name))) return 'Only the release workflow makes tags.';
  const other = flags.find(([name]) => !PUSH_FLAGS.has(name));
  if (other) return `git push ${other[0]} cannot be used. ${WRITE_OUT}`;
  if (values('--recurse-submodules').some((value) => !['no', 'check'].includes(value))) return 'The repositories inside this one cannot be sent with this push.';
  // Git's settings can lead even `git push origin feature` to the default branch and send tags or other repositories along with any push.
  const exact = ONLY_THIS.every((flag) => has(flag)) && refs.length > 0 && refs.every((ref) => ref.includes(':'));
  if (!exact && (!plain || elsewhere)) return `The settings of Git could send this push to another branch, or a tag or another repository with it. ${WRITE_OUT}`;
  // More than the remote can stand there, as in "xargs git push".
  if (/[$*{}]/.test(remote)) return `It is not certain which branch this push goes to. ${WRITE_OUT}`;
  for (const ref of refs.length ? refs : ['HEAD']) {
    if (ref.startsWith('+') || ref.startsWith(':')) return 'No push may force or delete.';
    const name = ref.split(':').at(-1).replace(/^(refs\/)?heads\//, '');
    if (ref === 'tag' || /^(refs\/)?tags\/|^v?\d+(\.\d+)+|^v\d+$/.test(name)) return 'Only the release workflow makes tags.';
    const target = name !== 'HEAD' && name !== '@' ? name : branch;
    if (!target || /[$*{}]/.test(target)) return `It is not certain which branch this push goes to. ${WRITE_OUT}`;
    if (['master', 'main', defaultBranch].includes(target)) return `Nothing is pushed directly to ${target}; a change comes with a pull request.`;
  }
  return null;
}

/** Writes to GitHub that the workflow needs. Every other write through `gh api` is refused. */
const API_WRITES = [
  /^POST repos\/[^/]+\/[^/]+\/issues$/, /^POST repos\/[^/]+\/[^/]+\/issues\/\d+\/(comments|labels)$/, /^PATCH repos\/[^/]+\/[^/]+\/issues\/comments\/\d+$/,
  /^POST repos\/[^/]+\/[^/]+\/pulls$/, /^PATCH repos\/[^/]+\/[^/]+\/pulls\/\d+$/, /^POST repos\/[^/]+\/[^/]+\/pulls\/\d+\/comments(\/\d+\/replies)?$/,
  /^POST repos\/[^/]+\/[^/]+\/pulls\/\d+\/ccr\/(ready_for_review|convert_to_draft|comments\/\d+\/(un)?resolve)$/,
  // An advisory is a draft that only the maintainers see.
  /^POST repos\/[^/]+\/[^/]+\/security-advisories$/,
  /^POST repos\/[^/]+\/[^/]+\/actions\/(runs\/\d+\/rerun(-failed-jobs)?|jobs\/\d+\/rerun)$/,
  // The user is asked about it, see newRepository.
  /^POST (user|orgs\/[^/]+)\/repos$/,
];
/** The flags of `gh api` that have a value. */
const API_FLAGS = ['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template', '--cache', '--hostname', '-p', '--preview', '-R', '--repo'];
const MUTATIONS = new Set(['resolveReviewThread', 'unresolveReviewThread', 'addPullRequestReviewThreadReply', 'addComment', 'markPullRequestReadyForReview', 'convertPullRequestToDraft']);

/** Why a question to GraphQL may not be sent, or null. */
function graphqlProblem(queries) {
  const [query = ''] = queries;
  const unclear = 'A GraphQL query has to be written in the command itself.';
  if (queries.length !== 1 || query.startsWith('@') || query.includes('$()')) return unclear;
  // Texts and comments can look like anything, and a comma means as little as a space.
  const text = query.replace(/"""(?:\\"""|[^])*?"""|"(?:\\.|[^"\\\n])*"|#[^\r\n]*/g, (part) => (part.startsWith('#') ? ' ' : '""')).replaceAll(',', ' ').trim();
  // Outside of brackets only the shell knows what a "$" stands for.
  if (text.replace(/\([^()]*\)/g, '').includes('$')) return unclear;
  if (!/\bmutation\b/.test(text)) return null;
  const called = [...text.replace(/\bmutation\s+\w+\s*\(/g, '').matchAll(/(\w+)\s*\(/g)].map((m) => m[1]);
  return called.length === 0 || called.some((name) => !MUTATIONS.has(name)) ? 'This change on GitHub is not allowed.' : null;
}

/** A work item with its approvals is an issue. So a new one is opened only with a text that can be read from the command. */
const UNSEEN = 'The title and the text of a new issue have to be written in the command itself (--title, --body); they cannot come from a file, from the input or from a variable. For a new work item: aw new <title>';
/** Options for a new issue, each with a value. Another one could bring a text from somewhere else. */
const NEW_ISSUE = ['-t', '--title', '-b', '--body', '-l', '--label', '-a', '--assignee', '-m', '--milestone', '-p', '--project', '-R', '--repo'];

function newIssueProblem(args) {
  const { rest, flags } = split(args, NEW_ISSUE);
  return rest.length > 2 || flags.some(([name, value]) => !NEW_ISSUE.includes(name) || value.includes('$')) ? UNSEEN : null;
}

/** What a call of `gh api` asks for: its method, its path and its fields. `isShown` says whether nothing else is sent. */
function apiCall(args) {
  const { rest, has, values } = split(args, API_FLAGS);
  const fields = values('-f', '--raw-field', '-F', '--field');
  const method = (values('-X', '--method').at(-1) ?? (fields.length || has('--input') ? 'POST' : 'GET')).toUpperCase();
  const [address = '', ...more] = rest.slice(1);
  // With --input the fields go into the address, and what is sent stands somewhere else.
  const isShown = !has('--input') && more.length === 0 && !/[?#]/.test(address);
  return { method, path: address.replace(/^\//, '').replace(/[?#].*$/, ''), fields, isShown, rest, has, values };
}

function ghApiProblem(args) {
  const { method, path, fields, rest, has, values } = apiCall(args);
  if (path === 'graphql') return graphqlProblem(has('--input') ? [] : fields.flatMap((v) => (v.startsWith('query=') ? [v.slice(6)] : [])));
  if (['GET', 'HEAD'].includes(method)) return null;
  if (!API_WRITES.some((rule) => rule.test(`${method} ${path}`))) return `This change on GitHub is not allowed: ${method} ${path || '?'}`;
  // With -F gh reads a value that starts with "@" from a file.
  const hidden = has('--input') || values('-F', '--field').some((field) => /^[^=]*=@/.test(field)) || fields.some((field) => field.includes('$'));
  return path.endsWith('/issues') && (rest.length > 2 || hidden) ? UNSEEN : null;
}

/** What `gh` may do in each of its areas; null leaves it open. An area that is missing here is closed, as are the user's own short names. */
const GH = {
  release: ['list', 'view', 'download', 'verify', 'verify-asset'], secret: ['list'], variable: ['list', 'get'], workflow: ['list', 'view'], repo: ['view', 'list', 'clone', 'create'], alias: ['list'], extension: ['list'],
  auth: ['status'], config: ['get', 'list'], run: ['list', 'view', 'watch', 'download', 'rerun', 'cancel'], ruleset: ['list', 'view', 'check'], cache: ['list'], label: ['list'], pr: null, issue: null, search: null, status: null, browse: null, help: null, version: null,
};

/** The first words of a gh command, as far as nothing but the repository stands in front of them. */
function leadingWords(args) {
  let end = 0;
  while (end < args.length && (!args[end].startsWith('-') || /^(-R|--repo(=|$))/.test(args[end]))) end += ['-R', '--repo'].includes(args[end]) ? 2 : 1;
  return split(args.slice(0, end), ['-R', '--repo']).rest;
}

function ghProblem(args) {
  const { rest, has } = split(args, ['-R', '--repo', '-b', '--body', '-F', '--body-file']);
  const [area, verb] = rest;
  const leading = leadingWords(args);
  // The text of an issue is looked for in every word, because the value of another option can look like an option too.
  if (args.some((arg) => arg.includes(RECORD)) || (area === 'issue' && verb === 'edit' && args.some((arg) => /^(--body|-[bF])/.test(arg)))) return 'Only aw writes the record of a work item, and only the approval card an approval.';
  // gh also takes an option in front of the command it belongs to, as in `gh pr --subject x merge`. Then nobody can tell which word is the command.
  if (area !== leading[0] || (!['api', 'browse', 'status'].includes(area) && verb !== leading[1])) return 'It is not certain which gh command would run. Write the options after the name of the command.';
  if (area === 'api') return ghApiProblem(args);
  if ([area, verb].some((word) => /[$`]/.test(word ?? ''))) return 'It is not certain which gh command would run. Write its name.';
  if (area === 'issue' && ['create', 'new'].includes(verb)) return newIssueProblem(args);
  if (area === 'pr' && verb === 'merge') return 'The merge gate or the user merges a pull request.';
  if (area === 'pr' && verb === 'review' && has('--approve', '-a')) return 'An agent cannot approve a pull request.';
  if (['pr', 'issue'].includes(area) && has('--remove-label')) return 'Only the user removes labels.';
  if (area === 'auth' && (verb !== 'status' || has('--show-token', '-t'))) return 'The login of GitHub and its key are closed to agents.';
  if (area && (!Object.hasOwn(GH, area) || (GH[area] && !GH[area].includes(verb)))) return `gh ${area} ${verb ?? ''} is closed to agents.`;
  return area === 'issue' && ['delete', 'transfer'].includes(verb) ? 'An issue cannot be deleted or moved.' : null;
}

/**
 * The repository on GitHub that a command makes, or null when it makes none. Without a clear answer nobody would know who can see it: GitHub makes a public one then.
 * @returns {{ name: string, isPublic: boolean } | { unclear: true } | null}
 */
function newRepository(args) {
  let [name, visibility] = [];
  if (args[0] === 'api') {
    const { method, path, fields, isShown } = apiCall(args);
    const [, owner] = method === 'POST' ? /^(?:user|orgs\/([^/]+))\/repos$/.exec(path) ?? [null, null] : [null, null];
    if (owner === null) return null;
    const given = (key) => fields.filter((text) => text.split(/[=[]/)[0] === key);
    const field = (key) => (given(key).length === 1 ? given(key)[0].slice(key.length + 1) : '');
    // For a team this one counts more than "private".
    if (!isShown || given('visibility').length) return { unclear: true };
    name = `${owner ? `${owner}/` : ''}${field('name')}`;
    visibility = { true: 'private', false: 'public' }[field('private')];
  } else {
    const { rest, has } = split(args, ['-d', '--description', '-h', '--homepage', '-g', '--gitignore', '-l', '--license', '-p', '--template', '-r', '--remote', '-s', '--source', '-t', '--team']);
    if (rest[0] !== 'repo' || rest[1] !== 'create') return null;
    // What is in this copy belongs to this project. The new one starts empty.
    if (!has('-s', '--source', '--push')) name = rest[2];
    visibility = ['private', 'public'].filter((word) => has(`--${word}`)).join();
  }
  return /^([\w-]+\/)?[\w.-]+$/.test(name ?? '') && ['private', 'public'].includes(visibility) ? { name, isPublic: visibility === 'public' } : { unclear: true };
}

/** The script of this plugin that a command runs, with its arguments. Behind a "cd" its name stands alone. */
function ownScript([name, ...args]) {
  if (/^aw(\.mjs)?$/.test(name)) return { script: 'aw', own: args };
  const own = (word) => /(?:^|[\\/]scripts[\\/]|^scripts[\\/]|^\.[\\/])(aw|hook)\.mjs$/.exec(word)?.[1];
  const at = ['node', 'bun', 'deno'].includes(name) ? args.findIndex(own) : -1;
  return at < 0 ? {} : { script: own(args[at]), own: args.slice(at + 1) };
}

/** Programs that change files only through a redirect. */
const SHOWS = /^(cd|pushd|popd|set-location|pwd|ls|echo|cat|head|tail|grep|wc)$/;
const isDevice = (file) => /^(\/dev\/|nul$)/i.test(file);

/** Whether a text may change files that nobody can name beforehand. This plugin's own command looks after itself. */
export function mayWrite(text) {
  const list = commands(text);
  return !list || list.some(({ argv, writes: files }) => files.some((file) => !isDevice(file)) || (argv.length > 0 && ownScript(argv).script !== 'aw' && !SHOWS.test(argv[0])));
}

/** Commands of `aw` that change something. Everybody may look. */
const CHANGES = ['init', 'run', 'new', 'card', 'start', 'pr', 'resume', 'test', 'fix', 'debt', 'defect', 'release', 'portfolio', 'refactor', 'block', 'retry', 'done', 'cancel'];

export const changesSomething = ([verb, action]) => CHANGES.includes(verb) || (['config', 'choose', 'docs', 'runs'].includes(verb) && Boolean(action));

/** Programs that are agents themselves. Roles start with their rules and their model only through the workflow. */
const AGENTS = ['codex', 'claude', 'copilot', 'gemini', 'agy', 'opencode', 'cursor-agent', 'aider'];
/** Programs in which agents run side by side, each with what may be looked at there. */
const WORKSPACES = { t3: /^(thread (list|show)|status)\b/, herdr: /^((agent|pane|tab|workspace) (list|read|get|wait)|status)\b/ };
const ABOUT = /^(--version|-v|version|--help|-h|help)?$/i;
/** How a program types into a terminal or a window. With that it could answer for the user. */
const TYPES = {
  tmux: /\b(send-keys|send|paste-buffer|pasteb)\b/, screen: /(^| )-X( |$)/, zellij: /\baction (write|write-chars|paste)\b/, wezterm: /\bsend-text\b/, kitty: /\bsend-(text|key)\b/, kitten: /\bsend-(text|key)\b/,
  xdotool: /./, ydotool: /./, wtype: /./, osascript: /keystroke|key code|do script|write text/i,
};

function problem(argv, context) {
  const [name = '', ...args] = argv;
  if (name.startsWith('$') && context.named) return deny('It is not certain which program would run. Write the command itself, not a variable.');
  if (/^(curl|wget|https?|xh|invoke-(restmethod|webrequest)|irm|iwr)$/.test(name) && args.some((arg) => /\b(api|uploads)\.github\.com\b/i.test(arg))) return deny('Use gh api to reach GitHub; what can be changed there is checked.');
  if (BLOCKED.includes(started(argv))) return deny(`${started(argv)} has not been reviewed and is not run. The skill itself says how to go on without it.`);
  if (name === 'git') return deny(gitProblem(args, context));
  if (name === 'gh') {
    const refused = ghProblem(args);
    if (refused !== null) return deny(refused);
    const made = newRepository(args);
    if (made && context.role !== 'orchestrator') return deny('Only the orchestrator opens a new repository, and asks the user first.');
    if (made?.unclear) return deny('The name and the visibility of the new repository have to be written in the command itself, and it has to begin empty: gh repo create <name> --private --add-readme');
    if (made) return ask(PERMISSION.createRepository(made.name, made.isPublic));
    const [area, verb] = leadingWords(args);
    return area === 'issue' && verb === 'close' ? ask(PERMISSION.closeIssue(`gh ${args.join(' ')}`)) : null;
  }
  const line = args.join(' ');
  if (AGENTS.includes(name) && !/^(--version|-v|--help|-h|help|login status|debug models|mcp list|plugin (list|validate))\b/i.test(line)) return deny(`Agent programs are not started directly. ${context.harness === 'claude' ? 'Use the Agent tool for a Claude role and aw run for any other.' : 'Start a role with aw run <role>.'}`);
  if (Object.hasOwn(WORKSPACES, name) && !ABOUT.test(line) && !/\s(--help|-h)$/.test(line) && !WORKSPACES[name].test(line)) return deny(`${name} ${args.slice(0, 2).join(' ')} would start an agent or write to one in place of the user. Roles are started by the workflow; anything else there the user does.`);
  if (Object.hasOwn(TYPES, name) && TYPES[name].test(line)) return deny('Nothing types into a terminal or a window in place of the user.');
  if (['mint', 'mintlify'].includes(name) && !/^(validate|broken-links|a11y|format|dev|version|--version|-v|--help|-h|help)$/.test(args[0] ?? 'help')) return deny('Only the commands of Mintlify that check and preview are free. The user manages the account and the publishing.');
  const { script, own } = ownScript(argv);
  if (!script) return null;
  if (script === 'hook') return deny('Only the program this session runs in starts the hook.');
  const [verb, action, ...more] = own;
  if (context.role !== 'orchestrator') return changesSomething(own) ? deny('Only the orchestrator runs this command.') : null;
  const wrong = verb === 'run' && context.config.agents ? checkMain(context.config, context.main) : null;
  if (wrong) return deny(wrong);
  if (verb === 'cancel') return ask(PERMISSION.cancel(action));
  if (verb === 'retry') return ask(PERMISSION.retry(action, more[0]));
  if (verb === 'portfolio' && action === 'skip') return ask(PERMISSION.skipPortfolio());
  if (verb === 'resume' && own.includes('--takeover')) return ask(PERMISSION.takeOver(action));
  if (verb === 'run' && context.config.agents?.[action]?.mode === 'manual') return ask(PERMISSION.startRole(action));
  if (verb === 'choose' && ['main', 'roles'].includes(action)) {
    // What another program should do begins only when the user opens it there.
    const { program, roles, wanted, changes } = readChoice([action, ...more], context.config.agents);
    return changes && (action === 'roles' || program === context.harness) ? ask(PERMISSION.choose(roles, { ...wanted, program: HARNESSES[program].name })) : null;
  }
  if (verb !== 'config' || !action) return null;
  return ask(action === 'publish' ? PERMISSION.keepSettings() : PERMISSION.changeSettings(own.slice(2).join(' ')));
}

/** What has to be readable before it may run. */
const GUARDED = new RegExp(`\\b(git|gh|${[...AGENTS, ...Object.keys(WORKSPACES), ...Object.keys(TYPES)].join('|')}|mint(lify)?|aw(\\.mjs)?|${BLOCKED.join('|')})\\b`);

/**
 * Whether a role may run this shell text. The main session has the role "orchestrator".
 * @param branch the branch that is checked out, or null when unknown
 * @param plain whether Git's settings leave a push as it is, see pushSettings in git.mjs
 * @param short the short names for Git's commands
 * @param portfolio the copy of the portfolio the role works in, if it does
 * @param main what the main session runs with, see checkMain
 */
export function checkCommand({ config, role, text, branch, plain = false, short = {}, defaultBranch, portfolio, main }) {
  const harness = main?.harness ?? 'claude';
  const list = commands(text);
  const named = GUARDED.test(text);
  // The files of a role are looked at when it ends, so nothing it started may go on.
  if (ROLES.includes(role) && role !== 'orchestrator' && leavesRunning(text)) return deny('This command leaves a program behind that goes on after it. Do not start it with & or the like but with the run_in_background option of the tool, and stop it with TaskStop before your report.');
  // Codex types into a command that is open without asking its hooks.
  if (harness === 'codex' && opensPrompt(text)) return deny('This opens a shell or the like that waits for commands, and what is typed there cannot be checked. Give the commands directly, for example with bash -c \'…\' or as a script.');
  if (!list) return named ? deny('The command could not be read. Check the quotes or write it in a simpler way.') : null;
  const found = [];
  // Such a variable can lead Git to another repository or to other settings.
  let here = /\bGIT_\w+/.test(text) ? { branch: null, plain: false } : { branch, plain };
  for (const { argv, elsewhere } of list) {
    const result = problem(argv, { config, role, ...(elsewhere ? { branch: null, plain: false } : here), short, defaultBranch, portfolio, named, main, harness });
    if (result?.reason) found.push(result);
    // From here on another repository, another branch or other settings may count.
    const git = (...verbs) => argv[0] === 'git' && argv.some((arg) => verbs.includes(arg));
    if (/^(cd|pushd|popd|set-location)$/.test(argv[0])) here = { branch: null, plain: false };
    if (git('checkout', 'switch', 'branch', 'symbolic-ref') || (argv[0] === 'gh' && argv.includes('checkout'))) here.branch = null;
    if (git('config', 'remote')) here.plain = false;
  }
  return found.find((p) => p.decision === 'deny') ?? found[0] ?? null;
}

/** Files that a shell text writes by a redirect or `tee`, as far as that can be read from it. */
export function writtenFiles(text) {
  const list = commands(text) ?? [];
  const moves = list.findIndex(({ argv }) => /^(cd|pushd|popd|set-location)$/.test(argv[0]));
  // Behind a "cd" a relative path belongs to another folder. The check at the end of the role finds such files.
  return list.flatMap(({ writes: files }, i) => files.filter((file) => !file.includes('$') && !isDevice(file) && (moves < 0 || i < moves || /^([\\/]|[a-z]:)/i.test(file))));
}

/**
 * What T3 Code gives its sessions that only looks, shows something, waits or stops work. With the rest a session could start agents, write to them, change a message the user has queued,
 * merge, approve or take the label "hold" away. A tool that is not here is refused, so a new one has to be looked at first.
 */
const HARMLESS = /^(ci_logs|orchestrator_capabilities|send_to_user|task_(cancel|status)|(un)?(link|watch)_\w+|(device|html|list|preview|read)_\w+|pull_request_(list|read)|t3_(background_wait|submit_output|workflow_stop|environment_(links|read)|mcp_servers_read|preview_(close|list)|project_(list|read)|thread_(list|read|search|update|wait)|worktree_(list|status)))$/;

/** Why a tool of a connector may not be used, or null. */
export function checkTool(name, input) {
  if (!name.startsWith('mcp__')) return null;
  const tool = name.split('__').at(-1);
  if (/^mcp__t3[-_]code/.test(name) && !HARMLESS.test(tool)) return `This project does not use ${tool} of T3 Code, because what it does passes by the rules. Roles start with the Agent tool of Claude Code or with aw run <role>, pull requests go through aw, and whatever else the user wants from T3 Code they do there themselves.`;
  if (JSON.stringify(input ?? {}).includes(RECORD) || (/^(update_issue|issue_write|edit_issue)$/.test(tool) && input?.method !== 'create' && input?.body !== undefined)) return 'Only aw writes the record of a work item, and only the approval card an approval.';
  if (/merge_pull_request|auto_merge/.test(tool)) return 'The merge gate or the user merges a pull request.';
  if (input?.event === 'APPROVE') return 'An agent cannot approve a pull request.';
  // Such a call replaces all labels, and "hold" may be one of them.
  if (/^(update_issue|issue_write|edit_issue)$/.test(tool) && input?.labels && input.method !== 'create') return 'Only the user removes labels. To add one: gh issue edit --add-label';
  if (/push_files|create_or_update_file|delete_file/.test(tool)) return 'Files are committed on the work branch and not written directly through GitHub.';
  if (/^(create|fork|delete)_repository$/.test(tool)) return 'A new repository is opened as the skill agent-workflow:setup says; the user approves its name and its visibility.';
  if (/(create|update|delete)_release|run_workflow|dispatch/.test(tool) || input?.method === 'run_workflow') return 'Releases and the start of workflows are closed to agents.';
  return null;
}
