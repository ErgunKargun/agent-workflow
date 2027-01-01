import assert from 'node:assert/strict';
import { chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { wait } from '../scripts/flow.mjs';
import { afterWaiting } from '../scripts/items.mjs';
import { readProject } from '../scripts/project.mjs';
import { readStage, readWork } from '../scripts/work.mjs';
import { acting, DESCRIPTION, DONE, item, land, onItem, tested } from './support.mjs';

test('a pull request is opened for review only when everything is there', (t) => {
  const { work, github, texts, ok, fails, recorded } = onItem(t);
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  fails('pr 12 ready', /these roles have not finished with the approved documents: coder, tester/);
  const { branch } = recorded().state;
  const runs = (...list) => github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch, runs: list } })] });
  runs(DONE('coder'), DONE('tester', { failed: true }));
  fails('pr 12 ready', /not finished with the approved documents: tester/);
  runs(DONE('coder'), DONE('tester'));
  work.put('src/a.js', 'forgotten');
  fails('pr 12 ready', /changes that are not committed: src\/a\.js/);
  work.commit('REQ-12-1', 'src/a.js');

  // A design that was approved again has to be on the branch as well.
  const design = `${texts.design}\na new decision`;
  github.change({ issues: [item(12, { ...texts, design, approved: ['requirements', 'design'], record: { branch, runs: [DONE('coder'), DONE('tester')] } })] });
  work.put('.agentic/work/12/design.md', design);
  fails('pr 12 ready', /lacks the approved text: \.agentic\/work\/12\/design\.md[^]*aw start 12/);
  ok('start 12');
  assert.match(work.git('show', 'HEAD:.agentic/work/12/design.md'), /a new decision/);
  github.change({ refuse: [{ on: 'pulls/13/ready', status: 502, times: 1 }] });
  fails('pr 12 ready', /PR #13 could not be opened for review: .*502/);
  assert.match(ok('pr 12 ready'), /PR #13 is open for review/);
  const [pull] = github.read().pulls;
  assert.equal(pull.draft, false);
  assert.match(pull.body, /## Summary/);
  assert.equal(work.git('rev-parse', 'HEAD'), work.git('rev-parse', `origin/${branch}`));
  assert.match(ok('status 12'), /REVIEWING[^]*Waiting for: GitHub/);
  // Once more changes nothing.
  const { writes } = github.read();
  ok('pr 12 ready');
  assert.equal(github.read().writes.length, writes.length);
  // The gate finds the item by the first line, so a description that lost it gets it back.
  github.change({ pulls: [{ ...pull, body: 'Summary\n' }] });
  ok('pr 12');
  assert.equal(github.read().pulls[0].body, 'Work item: #12\n\nSummary\n\n');
});

test('in the cloud a pull request is opened for review through REST', (t) => {
  const { github, texts, ok, recorded } = onItem(t);
  ok('start 12 claude/x');
  ok('pr 12', { input: DESCRIPTION });
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch: recorded().state.branch, runs: [DONE('coder'), DONE('tester')] } })] });
  ok('pr 12 ready', { CLAUDE_CODE_REMOTE: 'true' });
  assert.equal(github.read().writes.at(-1).path, 'pulls/13/ccr/ready_for_review');
  assert.equal(github.read().pulls[0].draft, false);
});

test('without drafts the pull request comes when the roles are done', (t) => {
  const { github, texts, ok, fails, recorded } = onItem(t);
  github.change({ private: true });
  ok('start 12');
  fails('pr 12', /cannot have draft pull requests[^]*aw pr 12 ready/, { input: DESCRIPTION });
  assert.deepEqual(github.read().pulls, []);
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch: recorded().state.branch, runs: [DONE('coder'), DONE('tester')] } })] });
  ok('pr 12 ready', { input: DESCRIPTION });
  assert.deepEqual(github.read().pulls.map(({ draft }) => draft), [false]);
});

test('a pull request belongs to the branch and the approvals of its item', (t) => {
  const { work, github, texts, ok, fails, recorded } = onItem(t);
  fails('pr 12', /is not checked out in this copy: aw start 12/, { input: DESCRIPTION });
  ok('start 12');
  const { branch } = recorded().state;
  work.git('switch', '-q', 'master');
  fails('pr 12', /is not checked out in this copy: aw resume 12/, { input: DESCRIPTION });
  work.git('switch', '-q', branch);
  for (const [state, expected] of [['closed', /closed without a merge.*user decides/], ['merged', /Pull request #13 is merged/]]) {
    github.change({ pulls: [{ number: 13, state: 'closed', head: branch, base: 'master', merged_at: state === 'merged' ? 'now' : null }] });
    fails('pr 12', expected, { input: DESCRIPTION });
  }
  github.change({ pulls: [], issues: [item(12, { ...texts, approved: ['requirements'], record: { branch } })] });
  fails('pr 12', /valid approval of both documents/, { input: DESCRIPTION });
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch, blocked: 'Waiting for a key.' } })] });
  fails('pr 12', /on hold: Waiting for a key/, { input: DESCRIPTION });
  assert.deepEqual(github.read().pulls, []);
});

test('roles work again when the documents were approved anew', (t) => {
  const { work, github, texts, ok, fails, hook, recorded } = onItem(t);
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  const works = (name) => {
    const role = { agent_id: name, ...acting(name) };
    hook('SubagentStart', role);
    hook('PreToolUse', { ...role, tool_name: 'Read', tool_input: { file_path: '/x' } });
    hook('SubagentStop', role);
  };
  const approve = (requirements) => {
    github.change({ issues: [item(12, { ...texts, requirements, approved: ['requirements', 'design'], record: recorded().state })] });
    work.put('.agentic/work/12/requirements.md', requirements);
  };
  works('coder');
  works('tester');
  assert.match(ok('status 12'), /aw pr 12 ready/);

  approve(`${texts.requirements}\nThe old address is told too.`);
  fails('pr 12 ready', /not finished with the approved documents: coder, tester/);
  ok('start 12');
  assert.match(ok('status 12'), /PR_OPEN[^]*coder, tester[^]*Start the coder role/);
  works('coder'); // The same agent goes on, now with the new text.
  assert.match(ok('status 12'), /not finished with the approved documents: tester/);
  works('tester');
  ok('pr 12 ready');
  assert.equal(github.read().pulls[0].draft, false);

  // Also when the review has begun, the gate is not said to merge what does something else.
  approve(texts.requirements);
  assert.match(ok('status 12'), /not finished with the approved documents: coder, tester/);
  // Other line endings are no other text.
  approve(`${texts.requirements}\nThe old address is told too.`.replaceAll('\n', '\r\n'));
  assert.doesNotMatch(ok('status 12'), /not finished with the approved documents/);
});

test('status shows the stage of every open item', (t) => {
  const { github, ok } = onItem(t);
  github.change({ issues: [...github.read().issues, item(13, { title: 'a | b' }), item(14, { state: 'closed' }), ...Array.from({ length: 6 }, (_, i) => item(20 + i))] });
  const text = ok('status');
  assert.match(text, /\| #12 Change the e-mail \| DESIGN_APPROVED \| orchestrator \|/);
  assert.match(text, /\| #13 a \\\| b \| DISCOVERY \| orchestrator \|/);
  assert.equal(text.trim().split('\n').length, 2 + 8);
  assert.doesNotMatch(text, /#14/);
  github.change({ issues: [] });
  assert.match(ok('status'), /No open work items/);
});

test('what GitHub missed about a role counts here at once, and the next command writes it down', (t) => {
  const { github, ok, aw, hook, recorded } = onItem(t);
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  const refuse = (...refused) => github.change({ refuse: refused });
  const last = () => recorded().state.runs.at(-1);
  /** The role does its work, but GitHub does not take the change at its end. */
  const missed = (name) => {
    const role = { agent_id: name, ...acting(name) };
    hook('SubagentStart', role);
    refuse({ on: 'PATCH', status: 502 });
    hook('SubagentStop', role);
    assert.deepEqual([last().role, last().minutes], [name, null]);
  };
  missed('coder');
  // As long as that goes on, nobody is told to start the coder again.
  for (const args of ['status 12', 'status', 'wait 12']) {
    const { status, text } = aw(args);
    assert.equal(status, 0, text);
    assert.match(text, /not finished with the approved documents: tester/, args);
    assert.match(text, /HTTP 502/, args);
  }
  assert.equal(last().minutes, null);
  refuse();
  assert.match(ok('status 12'), /not finished with the approved documents: tester/);
  assert.equal(last().minutes, 1);
  for (const [name, args] of [['tester', 'status'], ['security', 'wait 12']]) {
    missed(name);
    refuse();
    assert.doesNotMatch(ok(args), new RegExp(name));
    assert.deepEqual([last().role, last().minutes], [name, 1]);
  }
  // With nothing to catch up, looking at an item asks for no change.
  refuse({ on: '/reactions', status: 502 }, { on: 'PATCH', status: 502 });
  for (const args of ['status 12', 'status', 'wait 12']) assert.doesNotMatch(ok(args), /502/);
});

test('an item is stopped, tried again, given up and finished', (t) => {
  const it = onItem(t, { settings: { version: 1, release: { enabled: false } } });
  const { github, ok, fails, recorded } = it;
  ok(['block', '12', 'API', 'key', 'missing']);
  assert.equal(recorded().state.blocked, 'API key missing.');
  assert.match(ok('status 12'), /BLOCKED[^]*API key missing\.[^]*Waiting for: the user/);
  fails('start 12', /on hold: API key missing\. If the user/);
  ok('block 12');
  assert.equal(recorded().state.blocked, null);
  fails('retry 12 pilot', /Name a role/);
  ok('retry 12 coder');
  assert.ok(Date.now() - recorded().state.retried.coder < 60_000);

  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  fails('done 12', /#12 was not closed, it is at the stage PR_OPEN/, { input: 'x' });
  tested(it, land(it, 13));
  assert.match(ok('status 12'), /COMPLETED[^]*Waiting for: orchestrator[^]*aw done 12/);
  fails('done 12', /summary is needed/);
  ok('done 12', { input: 'The e-mail can now be changed.' });
  const [issue] = github.read().issues;
  assert.deepEqual([issue.state, issue.state_reason, recorded().summary], ['closed', 'completed', 'The e-mail can now be changed.']);
  assert.match(ok('status 12'), /COMPLETED/);
  const { writes } = github.read();
  ok('done 12');
  assert.equal(github.read().writes.length, writes.length);
});

test('giving an item up closes its pull request and keeps its branch', (t) => {
  const { origin, github, ok, recorded } = onItem(t);
  ok('start 12');
  ok('pr 12', { input: DESCRIPTION });
  const { branch } = recorded().state;
  assert.match(ok('cancel 12'), /Pull request #13 is closed\.[^]*is still there/);
  const { issues: [issue], pulls: [pull] } = github.read();
  assert.deepEqual([issue.state, issue.state_reason, pull.state], ['closed', 'not_planned', 'closed']);
  assert.ok(origin.git('rev-parse', branch));
  const { writes } = github.read();
  ok('cancel 12');
  assert.equal(github.read().writes.length, writes.length);
});

test('usage shows what was read and never guesses', (t) => {
  const { ok } = onItem(t, { record: { runs: [
    DONE('analyst', { tokens: { in: 1200, cached: 30000, out: 4500 } }), DONE('coder', { env: 'cloud', failed: true }), DONE('tester', { model: null, effort: null, minutes: null }),
  ] } });
  const text = ok('usage 12');
  assert.match(text, /\| analyst \| claude-opus-5-6 \| high \| computer \| 3 min \| 1,200 \| 30,000 \| 4,500 \|/);
  assert.match(text, /\| coder \|.*\| cloud \| 3 min, failed \| unknown \| unknown \| unknown \|/);
  assert.match(text, /\| tester \| unknown \| unknown \| computer \| not finished \|/);
  assert.match(text, /1,200 in, 30,000 from the cache, 4,500 out\. 2 runs are unknown/);
});

test('a review that does not start is waited for 15 minutes, one that is under way half an hour', async () => {
  /** How often it looked again, when a review starts after so many minutes. */
  const looks = async (starts) => {
    let minutes = 0;
    await wait(async () => ({ stage: 'REVIEWING', waitsFor: 'github', ...(minutes < starts ? { why: 'nothing', noReview: true } : { why: 'under way' }) }), { pause: () => { minutes++; } });
    return minutes;
  };
  assert.deepEqual([await looks(Infinity), await looks(0), await looks(14)], [15, 30, 14 + 30]);
});

test('waiting ends when it is no longer the turn of GitHub', async (t) => {
  const { work, github, env, ok, texts, recorded } = onItem(t);
  ok('start 12');
  const { branch } = recorded().state;
  const sha = work.git('rev-parse', 'HEAD');
  github.change({ issues: [item(12, { ...texts, approved: ['requirements', 'design'], record: { branch, runs: [DONE('coder'), DONE('tester')] } })], pulls: [{ number: 13, state: 'open', draft: false, head: branch, base: 'master', body: 'Work item: #12\n' }] });
  Object.assign(process.env, { PATH: env.PATH, FAKE_GH: env.FAKE_GH, CLAUDE_CODE_REMOTE: '' });
  const place = readProject({ dir: work.root, session: 's1', env: {} });
  const read = async () => readStage(place, await readWork(place, 12));
  const looks = [];
  const still = await wait(read, { times: 3, pause: () => looks.push(1) });
  assert.deepEqual([still.stage, still.waitsFor, looks.length], ['REVIEWING', 'github', 3]);
  assert.match(afterWaiting(12, still), /For 15 minutes[^]*@codex review[^]*aw block 12/);
  assert.match(afterWaiting(12, { stage: 'REVIEWING', waitsFor: 'github' }), /^(?!.*@codex).*for half an hour[^]*aw block 12/);
  assert.match(afterWaiting(12, { stage: 'CI_VALIDATION', waitsFor: 'github' }), /wait again/);
  assert.match(afterWaiting(12, { stage: 'MERGED', waitsFor: 'github' }), /aw test, then aw wait 12/);
  assert.match(afterWaiting(12, { stage: 'READY_TO_MERGE', waitsFor: 'github' }), /for half an hour the gate has not merged/);
  assert.match(afterWaiting(12, { stage: 'PORTFOLIO_UPDATING', waitsFor: 'github', noReview: true }), /For 15 minutes[^]*`@codex review` on the portfolio pull request/);
  assert.match(afterWaiting(12, { stage: 'PORTFOLIO_UPDATING', waitsFor: 'github' }), /^(?!.*@codex).*Wait once more/);
  assert.equal(afterWaiting(12, { stage: 'PORTFOLIO_UPDATING', waitsFor: 'user' }), null);

  // As long as GitHub goes on by itself nobody is called, and the half hour starts anew with every change.
  const sleeps = [() => {}, () => github.change({ comments: [{ user: { login: 'chatgpt-codex-connector[bot]' }, body: `Didn't find any major issues. Reviewed commit: ${sha}` }] }), () => {}, () => github.change({ checks: ['check', 'security', 'acceptance'].map((name) => ({ name, status: 'completed', conclusion: 'success' })) })];
  const ready = await wait(read, { times: 2, pause: () => (sleeps.shift() ?? (() => {}))() });
  assert.deepEqual([ready.stage, ready.waitsFor, sleeps.length], ['READY_TO_MERGE', 'github', 0]);

  // An answer that never comes does not end the wait. News does.
  const steps = [{ refuse: [{ on: `commits/${sha}/status`, status: 502 }] }, { refuse: [], threads: [false] }];
  const news = await wait(read, { pause: () => github.change(steps.shift()) });
  assert.deepEqual([news.stage, news.waitsFor, steps.length], ['CHANGES_REQUESTED', 'orchestrator', 0]);
  assert.equal(afterWaiting(12, news), null);
  assert.match(ok('wait 12'), /CHANGES_REQUESTED/);
  // What does not wait for GitHub is answered at once, and a refusal ends the wait.
  assert.equal((await wait(read, { pause: () => assert.fail('it waited') })).stage, 'CHANGES_REQUESTED');
  github.change({ threads: [] });
  await assert.rejects(wait(read, { pause: () => github.change({ refuse: [{ on: 'issues/12', status: 404 }] }) }), /was not found/);
});

test('a project that is not on GitHub is told so', (t) => {
  const { work, fails } = onItem(t);
  work.git('remote', 'set-url', 'origin', 'https://gitlab.com/o/r.git');
  for (const command of ['status', 'status 12', 'release', 'release 1.0.0', 'test']) fails(command, /^[^\n]*the origin of this project is not there\.\n$/);
});

test('what a role has written with Codex is committed by the workflow', (t) => {
  const settings = { version: 1, agents: { coder: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' }, devops: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high', approval: [] } } };
  const { work, ok, fails, folder } = onItem(t, { settings });
  const plan = (text, more) => ({
    input: 'Task', FAKE_CODEX: JSON.stringify({ events: [{ type: 'item.completed', item: { type: 'agent_message', text } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }], ...more }),
  });
  const last = () => [work.git('log', '-1', '--format=%s'), work.git('show', '--name-only', '--format=')];
  // Without the branch of an item its files stay where they are.
  fails('run devops', /No file was committed[^]*No work branch is checked out in this copy \(master\)[^]*package\.json/, plan('x', { write: 'package.json' }));
  assert.equal(work.git('status', '--porcelain'), '?? package.json');
  work.git('clean', '-qf');

  ok('start 12');
  work.put('mine.txt', 'half done');
  const text = ok('run coder', plan('The address changes.\nCommit: feat: REQ-12-1 the address changes\n', { write: 'src/new.js', record: join(folder, 'record.json') }));
  assert.match(text, /The address changes\.[^]*---\nCommitted: src\/new\.js\nIt worked without these skills: superpowers .*\ncoder: gpt-6\.3-astra/);
  assert.deepEqual(last(), ['feat: REQ-12-1 the address changes', 'src/new.js']);
  assert.equal(work.git('status', '--porcelain'), '?? mine.txt');
  assert.match(JSON.parse(readFileSync(join(folder, 'record.json'), 'utf8')).input, /cannot write to Git[^]*`Commit: `/);
  ok('run coder', plan('Commit:\nBitti.', { write: 'src/[a].js' }));
  assert.deepEqual(last(), ['chore: coder for #12', 'src/[a].js']);

  // Nothing is committed of a run that changed nothing or went wrong.
  const commits = () => work.git('log', '--format=%h').split('\n').length;
  const before = commits();
  assert.doesNotMatch(ok('run coder', plan('No change was needed.\nCommit: x')), /Committed/);
  fails('run coder', /Codex stopped before it was done/, plan('Commit: x', { write: 'src/half.js', exit: 1 }));
  fails('run coder', /Files changed that the role may not write: AGENTS\.md \(new\)/, plan('Commit: x', { write: 'AGENTS.md' }));
  assert.equal(commits(), before);
  // The next try takes over what the failed ones have left, but nothing the role may not write.
  assert.match(ok('run coder', plan('Commit: abc\n\n**Commit:** `fix: AC-12-1 finish what was left`', { write: 'src/rest.js' })), /Committed: src\/half\.js, src\/rest\.js\n/);
  assert.deepEqual(last(), ['fix: AC-12-1 finish what was left', 'src/half.js\nsrc/rest.js']);
  assert.equal(work.git('status', '--porcelain'), '?? AGENTS.md\n?? mine.txt');
  // What lay there before the first of them, or came after the last good run, belongs to somebody else.
  work.put('src/users.js', 'x');
  ok('run coder', plan('Commit: y', { write: 'src/own.js' }));
  assert.deepEqual(last(), ['y', 'src/own.js']);
});

test('a commit of the workflow does not start what a role has written', (t) => {
  const settings = { version: 1, agents: { coder: { provider: 'openai', model: 'gpt-6.3-astra', effort: 'high' } } };
  const { work, origin, ok } = onItem(t, { settings });
  // Hooks that stand among the files of the project, as many projects have them.
  origin.put('.husky/pre-commit', '#!/bin/sh\n');
  chmodSync(join(origin.root, '.husky/pre-commit'), 0o755);
  origin.commit('hooks');
  ok('start 12');
  work.git('config', 'core.hooksPath', '.husky');
  // Codex has written it in its sandbox. Outside of that it would be a program that does not exist, and Git would refuse the commit.
  assert.match(ok('run coder', { input: 'x', FAKE_CODEX: JSON.stringify({ write: '.husky/pre-commit' }) }), /Committed: \.husky\/pre-commit\n/);
  assert.equal(work.git('show', 'HEAD:.husky/pre-commit'), 'written by the role');
});
