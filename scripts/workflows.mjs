/** The files in .github and the rules on GitHub that this workflow needs in a project. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELEASE, TESTS } from './after.mjs';
import { fileAt, git } from './git.mjs';

export const FOLDER = '.github/workflows';
export const template = (name) => readFileSync(new URL(`../templates/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

/** The workflow files of a working copy, or of a commit in it: their texts by their names. */
export function readWorkflows(root, commit) {
  const folder = join(root, FOLDER);
  const names = commit ? git(root, ['ls-tree', '--name-only', `${commit}:${FOLDER}`])?.split('\n') ?? [] : existsSync(folder) ? readdirSync(folder) : [];
  return Object.fromEntries(names.filter((name) => /\.ya?ml$/.test(name)).map((name) => [name, (commit ? fileAt(root, commit, `${FOLDER}/${name}`) ?? '' : readFileSync(join(folder, name), 'utf8')).replaceAll('\r\n', '\n')]));
}

/** The keys at the outermost level of a piece of YAML, each with the text that belongs to it. */
function keysOf(yaml) {
  const [, indent = ''] = /^( *)['"]?[\w-]+['"]?:/m.exec(yaml) ?? [];
  // The empty line in front keeps a key in the first line from being cut off as well.
  const parts = `\n${yaml}`.split(new RegExp(`^${indent}(?=['"]?[\\w-]+['"]?:)`, 'm')).slice(1);
  return Object.fromEntries(parts.map((part) => [/[\w-]+/.exec(part)[0], part.slice(part.indexOf(':') + 1)]));
}
/** The texts a value holds, whether it is a single one, a list in brackets or one with dashes. */
function valuesOf(yaml = '') {
  const text = yaml.replace(/(^|\s)#.*/gm, '').trim();
  const parts = text.startsWith('[') ? text.slice(1, -1).match(/\s*(?:(['"]).*?\1|[^,]+)/g) ?? [] : text.split(/^\s*- /m);
  return parts.map((part) => part.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
}

/** What counts of a workflow. The jobs carry the names under which they show up as checks. */
function readWorkflow([file, text]) {
  const { name, on, jobs } = keysOf(text);
  const known = Object.entries(keysOf(jobs ?? '')).map(([id, job]) => ({ id, ...keysOf(job) }));
  return {
    file, text, name: valuesOf(name)[0] ?? `${FOLDER}/${file}`, on: on ?? '',
    // A matrix or another workflow gives the checks longer names.
    jobs: known.filter((job) => !job.strategy && !job.uses).map((job) => valuesOf(job.name)[0] ?? job.id),
  };
}
const forPulls = ({ on }) => /\bpull_request\b/.test(on);
/** Whether a workflow starts when a label is taken off a pull request. */
const seesLabels = ({ on }) => valuesOf(keysOf(keysOf(on).pull_request ?? '').types).includes('unlabeled');

/** The actions of this repository that a workflow uses, as "/path@version". The gate has no path. */
export const actionsIn = (text = '') => [...text.matchAll(/^\s*(?:- )?uses:\s*['"]?ErgunKargun\/agent-workflow((?:\/[\w.-]+)*@[\w./-]+)/gim)].map(([, action]) => action);
const uses = (text, path = '') => actionsIn(text).some((action) => action.startsWith(`${path}@`));
/** Stands in the templates where a project has to write its own commands. */
const GAP = 'The commands of the project are missing in this step.';

/** The gate of a project and the workflows whose jobs a pull request shows as checks. */
export function survey(files) {
  const all = Object.entries(files).map(readWorkflow);
  return { gate: all.find(({ text }) => uses(text)), forPulls: all.filter(forPulls) };
}

/**
 * What keeps the workflows of a project from working together. An empty list means that they do.
 * @param files their texts by their names
 */
export function workflowProblems(files, { checks, release }) {
  const { gate, forPulls: ours } = survey(files);
  const missing = checks.filter((name) => !ours.some(({ jobs }) => jobs.includes(name)));
  const heard = gate ? valuesOf(keysOf(keysOf(gate.on).workflow_run ?? '').workflows) : [];
  // Some projects bring out their versions in a workflow that is named here, so what stands there has to stay.
  const next = (/^\s*after-merge:\s*(.*?)\s*(?:#.*)?$/m.exec(gate?.text ?? '')?.[1] ?? '').replace(/['"]/g, '').split(',').map((file) => file.trim()).filter(Boolean);
  const unheard = ours.filter(({ name, jobs }) => checks.some((check) => jobs.includes(check)) && !heard.includes(name)).map(({ name }) => name);
  const silent = gate && !ours.some((workflow) => seesLabels(workflow) && heard.includes(workflow.name));
  const open = Object.entries(files).filter(([file, text]) => text.includes(GAP) && (file !== RELEASE || release.production)).map(([file]) => file);
  return [
    ...(gate ? [] : ['There is no merge gate (review-gate.yml), so no pull request is merged by itself.']),
    ...(gate && unheard.length ? [`${gate.file} does not hear when these workflows end, so the gate can keep a ready pull request waiting for hours: ${unheard.join(', ')}. Write their names into the list under workflow_run.`] : []),
    ...(silent ? [`${gate.file} does not hear when a label is taken off, so a ready pull request can wait for hours after "hold" is gone. The list under workflow_run needs the name of a workflow that starts with the event unlabeled of pull_request. aw init adds label.yml for that, its name is Label.`] : []),
    ...(gate && !next.includes(TESTS) ? [`${gate.file} does not start ${TESTS} after a merge. The line it needs: after-merge: ${[...next, TESTS].join(', ')}`] : []),
    ...(missing.length ? [`These jobs do not run for pull requests: ${missing.join(', ')}. "checks" in the settings asks for them, so no pull request is merged.`] : []),
    ...(checks.includes('acceptance') && !ours.some(({ text }) => /^\s*name:\s*['"]?junit/m.test(text)) ? ['No job for pull requests uploads its test report under the name "junit", so the tests of the criteria cannot be seen.'] : []),
    ...(uses(files[TESTS], '/actions/post-merge') ? [] : [`${TESTS} is missing or does not use the action that records a failure.`]),
    ...(!release.enabled || uses(files[RELEASE], '/actions/release') ? [] : [`${RELEASE} is missing or does not use the action that makes the release.`]),
    ...(open.length ? [`The project has not written its own commands: ${open.join(', ')}`] : []),
  ];
}

/** GitHub's own number for GitHub Actions, so that nobody else can report a required check. */
const ACTIONS = 15368;
/** The rules for the default branch, in the form GitHub imports. */
export function rulesetFor(checks) {
  const ruleset = JSON.parse(template('ruleset.json'));
  ruleset.rules.find(({ type }) => type === 'required_status_checks').parameters.required_status_checks = checks.map((context) => ({ context, integration_id: ACTIONS }));
  return ruleset;
}

/** What the active rules of the default branch still allow. */
export function ruleProblems(rules, checks) {
  const parameters = (type) => rules.filter((rule) => rule.type === type).map((rule) => rule.parameters ?? {});
  const required = parameters('required_status_checks').flatMap((rule) => rule.required_status_checks);
  const free = checks.filter((name) => !required.some(({ context, integration_id: from }) => context === name && from === ACTIONS));
  return [
    ...(parameters('pull_request').length ? [] : ['The branch can be pushed to without a pull request.']),
    ...(parameters('pull_request').some((rule) => rule.required_review_thread_resolution) ? [] : ['A merge is possible while a comment is open.']),
    ...(parameters('non_fast_forward').length ? [] : ['Force pushes are possible.']),
    ...(parameters('deletion').length ? [] : ['The branch can be deleted.']),
    ...(free.length ? [`These checks are not required, or something other than GitHub Actions can report them: ${free.join(', ')}`] : []),
  ];
}
