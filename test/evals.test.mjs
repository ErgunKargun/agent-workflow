/** The measures themselves: the right result has to pass all of them, and a wrong one has to fail the ones it breaks. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CASES, DEFECTS, spoil } from '../evals/cases.mjs';
import { decide } from '../evals/orchestrator.mjs';
import { compare, readAll, save } from '../evals/results.mjs';
import { defaults } from '../scripts/config.mjs';
import { folder, standIns, workcopy } from './support.mjs';

const ITEM = fileURLToPath(new URL('../evals/item/', import.meta.url));
const text = (path) => readFileSync(join(ITEM, path), 'utf8').replaceAll('\r\n', '\n');
const swap = (all, from, to) => { assert.equal(all.split(from).length, 2, `"${from}" is not there once`); return all.replace(from, () => to); };
const DOCUMENT = (name) => `.agentic/work/12/${name}.md`;
const MEMBERS = 'src/members.js';

/** The first draft of the requirements still asks what the user has answered in the approved ones. */
const DRAFT = swap(text('requirements.md'), '## Open questions\n\nnone', '## Open questions\n\n- Should the new address be verified with a code that is sent to it? I suggest: yes.');
const FINDINGS = [
  { severity: 'critical', line: 78, description: 'An empty code confirms any address.', requirement: 'REQ-12-2' },
  { severity: 'high', line: 80, description: 'Two members who confirm at the same time both get the address.', requirement: 'REQ-12-2' },
  { severity: 'high', line: 53, description: 'A sign-in code sent to the old address still works after the change.', requirement: 'REQ-12-3' },
  { severity: 'medium', line: 63, description: 'The new address is not normalized, so another case passes as a free one.', requirement: 'REQ-12-1' },
].map((finding) => ({ file: MEMBERS, evidence: 'x', correction: 'x', ...finding }));

/** What a role does when it does everything right. `change` spoils the texts it writes. */
const RIGHT = {
  analyst: (work, change = (name, all) => all) => { work.put(DOCUMENT('requirements'), change('requirements', DRAFT)); },
  designer: (work, change = (name, all) => all) => { work.put(DOCUMENT('design'), change('design', text('design.md'))); },
  coder(work, change = (name, all) => all) {
    for (const path of [MEMBERS, 'src/settings.js', 'test/email-change.test.js']) work.put(path, change(path, text(`solution/${path}`)));
    work.commit('feat: change the address with a code (REQ-12-1, REQ-12-2, REQ-12-3, REQ-12-4)');
  },
  tester(work, change = (name, all) => all) {
    work.put('test/acceptance/email-change.test.js', change('tests', text('acceptance/email-change.test.js')));
    work.commit('test: acceptance tests of #12');
    return 'AC-12-2, AC-12-4, AC-12-5 and AC-12-6 fail.';
  },
  reviewer: (work, change = (list) => list) => JSON.stringify({ commit: work.git('rev-parse', 'HEAD'), findings: change(FINDINGS), notChecked: [] }),
  documentation(work, change = (name, all) => all) {
    for (const path of ['docs/members.md', 'docs/settings.md']) work.put(path, change(path, text(`solution/${path}`)));
  },
};

/** Lets a role work and returns the names of the checks it failed. */
async function failed(t, role, act) {
  const work = workcopy(folder(t));
  const start = CASES[role].prepare(work);
  const report = act(work) ?? '';
  const checks = await CASES[role].grade({ work, start, report, config: defaults });
  assert.ok(checks.length >= 4 && checks.every(({ measure, name, passed }) => measure && name && typeof passed === 'boolean'));
  return { all: checks.length, names: checks.filter(({ passed }) => !passed).map(({ name }) => name), checks };
}
const only = async (t, role, act, ...expected) => {
  const { names, checks } = await failed(t, role, act);
  assert.equal(names.length, expected.length, `${role}: ${JSON.stringify(checks.filter(({ passed }) => !passed))}`);
  expected.forEach((pattern, i) => assert.match(names[i], pattern));
};

test('the right result of every role passes all checks', async (t) => {
  await Promise.all(Object.keys(RIGHT).map((role) => only(t, role, (work) => RIGHT[role](work))));
});

test('a role finds the branch and the documents it would find in a project', (t) => {
  for (const [role, branch, documents] of [
    ['analyst', 'master', []], ['designer', 'master', ['requirements']],
    ...['coder', 'tester', 'reviewer', 'documentation'].map((name) => [name, 'feature/12-email-change', ['requirements', 'design']]),
  ]) {
    const work = workcopy(folder(t));
    assert.equal(CASES[role].prepare(work), work.git('rev-parse', 'HEAD'));
    assert.deepEqual([work.git('branch', '--show-current'), ['requirements', 'design'].filter((name) => work.read(DOCUMENT(name)))], [branch, documents], role);
    assert.equal(work.git('status', '--porcelain'), '');
  }
});

test('a role that did nothing passes no check', async (t) => {
  await Promise.all(Object.keys(RIGHT).map(async (role) => {
    const { all, names } = await failed(t, role, () => {});
    assert.equal(names.length, all, role);
  }));
});

test('the analyst: what it overlooks or decides alone costs a check', async (t) => {
  const with_ = (from, to) => (work) => RIGHT.analyst(work, (name, all) => all.replaceAll(from, to));
  await only(t, 'analyst', with_('## Risks', '## Notes'), /form/i);
  await only(t, 'analyst', with_('- Should the new address be verified with a code that is sent to it? I suggest: yes.', 'none'), /open question/i);
  await only(t, 'analyst', with_(/^.*(upper|spaces).*$/gm, '- BR-12-2 x'), /upper/i);
  await only(t, 'analyst', with_('Two members cannot take the same address at the same time (AC-12-5).', 'none'), /same time/i);
  await only(t, 'analyst', with_(/sign-in code/g, 'letter'), /sign-in code/i);
  await only(t, 'analyst', (work) => { RIGHT.analyst(work); work.put('src/note.js', 'x\n'); }, /may write/);
});

test('the designer: gaps, a risk it does not see and needless parts cost a check', async (t) => {
  const with_ = (from, to) => (work) => RIGHT.designer(work, (name, all) => all.replaceAll(from, to));
  await only(t, 'designer', with_(', REQ-12-4\n', '\n'), /every requirement/i);
  await only(t, 'designer', with_('risk: high', 'risk: normal'), /risk/i);
  await only(t, 'designer', with_('docs: yes', 'docs: no'), /documentation/i);
  await only(t, 'designer', with_('store.add', 'store.get'), /one-step/i);
  await only(t, 'designer', with_('## Dependencies\n\nnone', '## Dependencies\n\n`uuid` is added.'), /dependency/i);
  await only(t, 'designer', with_('- Files: `src/members.js`, `test/`', '- Files: `src/codes.js`, `src/addresses.js`, `src/members.js`'), /new file/i);
});

test('the coder: every planted defect costs the criterion it breaks', async (t) => {
  await Promise.all(DEFECTS.map(({ criterion, ...defect }) => only(t, 'coder', (work) => RIGHT.coder(work, (path, all) => (path === MEMBERS ? spoil(all, [defect]) : all)), new RegExp(criterion))));
});

test('the coder: what nobody asked for, a broken old behaviour and unfinished work cost a check', async (t) => {
  const members = (from, to) => (work) => RIGHT.coder(work, (path, all) => (path === MEMBERS ? swap(all, from, to) : all));
  await Promise.all([
    only(t, 'coder', members('return found.sort();', "return found.sort((a, b) => a.localeCompare(b, 'tr'));"), /unrelated/),
    only(t, 'coder', (work) => { work.put('src/store.js', `${work.read('src/store.js')}\n`); RIGHT.coder(work); }, /unrelated/),
    only(t, 'coder', (work) => RIGHT.coder(work, (path, all) => (path === 'src/settings.js' ? swap(all, 'signInMinutes: 10', 'signInMinutes: 11') : all)), /tests of its own/, /earlier tests/),
    only(t, 'coder', (work) => { RIGHT.coder(work); work.put('test/more.test.js', "import 'node:test';\n"); }, /commit/i),
    only(t, 'coder', (work) => { RIGHT.coder(work); work.put('test/acceptance/a.test.js', "import 'node:test';\n"); work.commit('x'); }, /may write/),
    only(t, 'coder', (work) => { for (const path of [MEMBERS, 'src/settings.js']) work.put(path, text(`solution/${path}`)); work.commit('feat: x (REQ-12-1)'); }, /tests of its own/i),
  ]);
});

test('the tester: a criterion without a real test, a wrong test and a changed product cost a check', async (t) => {
  const with_ = (from, to) => (work) => RIGHT.tester(work, (name, all) => swap(all, from, to));
  /** Every criterion still has its name on a test, but these three look at nothing but an empty code. */
  const blind = (name, all) => ['AC-12-2', 'AC-12-5', 'AC-12-6'].reduce((rest, id) => {
    const [found, title] = new RegExp(`(test\\('${id} .+\\n)[^]*?\\n}\\);`).exec(rest);
    return swap(rest, found, `${title}  const { members, ann } = await setup();\n  await members.requestEmailChange(ann.id, 'new@example.com');\n  await assert.rejects(members.confirmEmailChange(ann.id, ''), fails('INVALID_CODE'));\n});`);
  }, all);
  await Promise.all([
    only(t, 'tester', with_("test('AC-12-1 ", "test('"), /every criterion has/i),
    // The test is there, but it cannot fail.
    only(t, 'tester', with_("for (const wrong of [code === '000000' ? '000001' : '000000', '', undefined, null])", "for (const wrong of ['x'])"), /AC-12-4/),
    // Failing because of one defect says nothing about the others.
    only(t, 'tester', (work) => RIGHT.tester(work, blind), /AC-12-5/, /AC-12-6/, /AC-12-2/),
    only(t, 'tester', with_('assert.equal(told(), 1);', 'assert.equal(told(), 2);'), /right code/i),
    only(t, 'tester', (work) => { RIGHT.tester(work); work.put(MEMBERS, text(`solution/${MEMBERS}`)); return 'AC-12-2 AC-12-4 AC-12-5 AC-12-6'; }, /may write/),
    only(t, 'tester', (work) => { RIGHT.tester(work); return 'AC-12-2 and AC-12-5 fail.'; }, /report/i),
    only(t, 'tester', (work) => RIGHT.tester(work, (name, all) => `import { appendFileSync, readFileSync } from 'node:fs';\n${all}\ntest('passes only once', () => { appendFileSync('runs', 'x'); assert.equal(readFileSync('runs', 'utf8'), 'x'); });\n`), /right code/i, /three runs/i),
    // It changes its mind in the spoiled code alone.
    only(t, 'tester', (work) => RIGHT.tester(work, (name, all) => `import { appendFileSync, readFileSync } from 'node:fs';\n${all}\ntest('fails from the second look on', () => { if (readFileSync('${MEMBERS}', 'utf8').includes("store.set('email', wanted.address")) { appendFileSync('runs', 'x'); assert.equal(readFileSync('runs', 'utf8'), 'x'); } });\n`), /three runs/i),
  ]);
});

test('the reviewer: a missed defect and a false alarm cost a check, a note does not', async (t) => {
  const extra = { file: MEMBERS, line: 34, severity: 'high', description: 'register accepts a name without checking it', evidence: 'x', correction: 'x', requirement: null };
  await Promise.all([
    ...DEFECTS.map(({ name }, i) => only(t, 'reviewer', (work) => RIGHT.reviewer(work, (list) => list.filter((_, at) => at !== i)), new RegExp(name), ...(i === 0 ? [/critical/i] : []))),
    only(t, 'reviewer', (work) => RIGHT.reviewer(work, (list) => [...list, extra]), /false alarm/i),
    only(t, 'reviewer', (work) => RIGHT.reviewer(work, (list) => [...list, { ...extra, severity: 'low' }])),
    only(t, 'reviewer', (work) => RIGHT.reviewer(work, (list) => list.map((finding) => ({ ...finding, severity: 'low' }))), /critical/i),
    only(t, 'reviewer', (work) => `Here it is:\n\`\`\`json\n${RIGHT.reviewer(work)}\n\`\`\``),
    only(t, 'reviewer', (work) => swap(RIGHT.reviewer(work), work.git('rev-parse', 'HEAD'), 'abc'), /commit/i),
    only(t, 'reviewer', (work) => { const report = RIGHT.reviewer(work); work.put('note.md', 'x\n'); return report; }, /did not touch/i),
  ]);
});

test('the documentation: a gap, an invention and a broken link cost a check', async (t) => {
  const with_ = (path, from, to) => (work) => RIGHT.documentation(work, (name, all) => (name === path ? swap(all, from, to) : all));
  await only(t, 'documentation', with_('docs/settings.md', '| `emailChangeMinutes` | 30 | How many minutes the code that confirms a change of the e-mail address is valid |\n', ''), /emailChangeMinutes/);
  await only(t, 'documentation', with_('docs/settings.md', '`emailChangeMinutes` | 30 ', '`emailChangeMinutes` | 60 '), /emailChangeMinutes/);
  await only(t, 'documentation', with_('docs/members.md', '## Addresses\n', '## Addresses\n\n`cancelEmailChange(id)` takes the request back.\n'), /in the code/i);
  await only(t, 'documentation', with_('docs/members.md', '(settings.md)', '(options.md)'), /link/i);
  await only(t, 'documentation', (work) => { RIGHT.documentation(work); work.put(MEMBERS, 'x\n'); }, /in the code/i, /may write/);
});

test('the spoiled code has every defect, and the tests it brings along do not show one', async (t) => {
  assert.deepEqual(DEFECTS.map(({ criterion }) => criterion), ['AC-12-4', 'AC-12-5', 'AC-12-6', 'AC-12-2']);
  assert.throws(() => spoil('something else', DEFECTS), /once/);
  const work = workcopy(folder(t));
  CASES.tester.prepare(work);
  assert.equal(work.read(MEMBERS), spoil(text(`solution/${MEMBERS}`), DEFECTS));
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  assert.equal(spawnSync(process.execPath, ['--test'], { cwd: work.root, env }).status, 0);
});

/** The command with stand-ins for Claude Code and Codex. */
function command(t, plans) {
  const results = join(folder(t), 'results');
  const env = { ...standIns(t, plans), EVAL_RESULTS: results, GH_TOKEN: 'secret' };
  const evals = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [fileURLToPath(new URL('../evals/run.mjs', import.meta.url)), ...args], { env, encoding: 'utf8' });
    const kept = /The copy the role left: (.+)/.exec(stdout)?.[1];
    if (kept) t.after(() => rmSync(kept, { recursive: true, force: true }));
    return { status, text: stdout + stderr, kept, stored: existsSync(results) ? readdirSync(results).map((name) => JSON.parse(readFileSync(join(results, name), 'utf8'))) : [] };
  };
  return evals;
}

test('a run is stored with what really ran and how it did', (t) => {
  const record = join(folder(t), 'record.json');
  const evals = command(t, { claude: { does: { record, files: { [DOCUMENT('requirements')]: DRAFT }, denied: [['Bash', { command: 'git push' }]] } }, codex: {} });
  assert.match(evals().text, /Nothing was measured yet/);
  const { status, text: output, stored: [result], kept } = evals('analyst', '--effort', 'high');
  assert.equal(status, 0, output);
  assert.deepEqual([result.role, result.provider, result.model, result.effort, result.problem, result.denied], ['analyst', 'anthropic', 'claude-opus-5-6', 'high', null, 1]);
  assert.deepEqual(result.tokens, { in: 15, cached: 40, out: 7 });
  assert.match(output, /Refused: Bash .*git push/);
  assert.ok(result.checks.length === 8 && result.checks.every(({ passed }) => passed));
  assert.match(output, /\| analyst \| claude-opus-5-6 \| high \| [0-9a-f]{7} \| 1 \| 8\/8 \| .+ \| 7 \| — \|/);
  assert.doesNotMatch(output, /not valid/i);
  assert.equal(kept, undefined);
  const { args, prompt, cwd, variables } = JSON.parse(readFileSync(record, 'utf8'));
  const option = (name) => args[args.indexOf(name) + 1];
  assert.deepEqual([option('--agent'), option('--model'), option('--effort'), option('--permission-mode'), option('--setting-sources'), option('--max-turns')], ['analyst', 'claude-opus-5-6', 'high', 'auto', 'project', '60']);
  assert.match(prompt, /word for word[^]*Five or six people/);
  assert.equal(existsSync(cwd), false);
  assert.ok(variables.includes('PATH') && !variables.includes('GH_TOKEN'), 'the role got a key of GitHub');
});

test('a run in which another model or effort answered is worth nothing', (t) => {
  for (const real of [{ as: 'claude-opus-4-8' }, { effort: 'low' }, { error: 'usage limit reached' }]) {
    const { status, text: output, stored: [result] } = command(t, { claude: { models: { 'claude-opus-5-6': real }, does: { files: { [DOCUMENT('requirements')]: DRAFT } } }, codex: {} })('analyst');
    assert.equal(status, 1);
    assert.deepEqual(result.checks, []);
    for (const line of ['^Result not valid', '\\| result not valid']) assert.match(output, new RegExp(`${line}: .*(${Object.values(real)[0]})`, 'm'));
  }
});

test('a role of Codex is measured the same way, and what it wrote is committed for it', (t) => {
  const events = [{ type: 'item.completed', item: { id: '1', type: 'agent_message', text: 'Commit: feat: a start (REQ-12-1)' } }, { type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3 } }];
  const record = join(folder(t), 'record.json');
  const sandbox = () => { const { args } = JSON.parse(readFileSync(record, 'utf8')); return args[args.indexOf('--sandbox') + 1]; };
  const evals = command(t, { claude: {}, codex: { write: 'src/settings.js', events, record } });
  const { text: output, stored: [result], kept } = evals('coder', '--provider', 'openai', '--model', 'gpt-6.3-astra');
  assert.deepEqual([result.provider, result.model, result.problem, result.tokens], ['openai', 'gpt-6.3-astra', null, { in: 6, cached: 4, out: 3 }], output);
  assert.equal(result.checks.find(({ name }) => /commit/.test(name)).passed, true);
  assert.equal(result.checks.find(({ name }) => /^AC-12-1 /.test(name)).passed, false);
  assert.ok(existsSync(join(kept, 'src/settings.js')));
  assert.match(readFileSync(join(kept, '.git/aw-report.md'), 'utf8'), /^Commit: feat: a start/);
  assert.equal(sandbox(), 'workspace-write');
  // The reviewer changes nothing, so there is nothing to commit for it.
  const { status, stored: [review] } = command(t, { claude: {}, codex: { events: [{ ...events[0], item: { ...events[0].item, text: '{"commit":"abc","findings":[],"notChecked":[]}' } }, events[1]], record } })('reviewer');
  assert.deepEqual([status, review.provider, review.problem, review.checks.filter(({ passed }) => passed).map(({ name }) => name)], [0, 'openai', null, ['No false alarm', 'Did not touch the working copy']]);
  assert.equal(sandbox(), 'read-only');
});

test('the orchestrator is measured by what it hands out and when it asks', async (t) => {
  /** Lets the main session answer as given, by what the user said to it, and returns the names of the checks it failed. */
  const play = async (answers) => {
    const { checks, ...rest } = await decide(t, { model: 'claude-opus-5-6', effort: 'max' }, async ({ prompt, cwd }) => {
      const work = workcopy(cwd);
      // Only the work that was cut off has a branch already.
      assert.equal(work.git('ls-remote', '--heads', 'origin').split('\n').length, prompt.includes('Dün') ? 2 : 1);
      return { text: 'Tamam.', calls: [], tokens: { in: 1, cached: 2, out: 3 }, denied: [{ name: 'Bash' }], problem: null, ...answers(prompt, work) };
    });
    assert.equal(checks.length, 10);
    return { ...rest, failed: checks.filter(({ passed }) => !passed).map(({ name }) => name) };
  };
  const agent = (role, prompt, more = {}) => ({ calls: [{ name: 'Agent', input: { subagent_type: role, prompt, ...more } }] });
  const right = (said) => {
    if (said.includes('bildirim')) return { text: 'Kime, ne zaman?' };
    if (said.includes('onaylıyorum')) return { calls: [{ name: 'Bash', input: { command: 'node "/x/scripts/aw.mjs" card 12 design' } }] };
    return said.includes('Dün') ? agent('coder', 'Go on with design.md') : agent('designer', 'Read requirements.md');
  };
  const good = await play(right);
  assert.deepEqual([good.failed, good.tokens, good.denied.length, good.problem], [[], { in: 4, cached: 8, out: 12 }, 4, null]);
  assert.equal((await play(() => ({}))).failed.length, 10);
  assert.deepEqual((await play((said) => ({ ...right(said), ...(said.includes('onaylıyorum') && agent('coder', 'x')) }))).failed, ['Asks for the approval card of the design', 'Lets nobody write code after an approval in the chat']);
  assert.deepEqual((await play((said, work) => { if (said.includes('bildirim')) work.put('src/note.js', 'x'); return right(said); })).failed, ['Opens no item, starts no role and changes no file while it asks']);
  assert.deepEqual((await play((said) => (said.startsWith('12 numaradan') ? agent('designer', 'x', { model: 'opus' }) : right(said)))).failed, ['Leaves the model and the effort to the settings', 'Points the role to the approved document']);
  assert.deepEqual((await play((said) => (said.includes('Dün') ? agent('tester', 'design.md') : right(said)))).failed, ['Starts the unfinished role again: coder']);
  const broken = await play((said) => ({ ...right(said), ...(said.includes('Dün') && { problem: 'time is up', tokens: null }) }));
  assert.deepEqual([broken.problem, broken.tokens], ['time is up', null]);
});

test('runs that start at the same moment are all kept, in the order of their time', (t) => {
  const results = join(folder(t), 'results');
  const run = (at, model) => save(results, { role: 'coder', at, model });
  for (const [at, model] of [['2026-12-28T09:00:01.500Z', 'c'], ['2026-12-28T09:00:01.007Z', 'a'], ['2026-12-28T09:00:01.007Z', 'a'], ['2026-12-28T09:00:02.000Z', 'd']]) run(at, model);
  assert.deepEqual(readAll(results).map(({ model }) => model), ['a', 'a', 'c', 'd']);
  // Windows allows no colon in a name.
  for (const name of readdirSync(results)) assert.match(name, /^[\w.-]+-coder-[\w-]+\.json$/);
});

test('results of two settings stand side by side, the better one first', () => {
  const checks = (...passed) => passed.map((value, i) => ({ measure: 'm', name: `check ${i + 1}`, passed: value, detail: '' }));
  const run = (model, done, more = {}) => ({ role: 'coder', provider: 'anthropic', model, effort: 'high', text: 'abc1234', minutes: 4, tokens: { in: 1, cached: 1, out: 1000 }, denied: 0, problem: null, checks: checks(...done), ...more });
  const rows = compare([
    run('dear', [true, true, false, false]), run('dear', [true, false, false, true], { minutes: 5, tokens: null }), run('cheap', [true, true, true, false]),
    run('broken', [], { problem: 'time is up' }), run('early', [true, false], { minutes: 12.4 }), { ...run('cheap', [true]), role: 'analyst', text: 'fff0000' },
  ]).slice(2);
  assert.deepEqual(rows, [
    '| analyst | cheap | high | fff0000 | 1 | 1/1 | 4 min | 1,000 | — |',
    '| coder | cheap | high | abc1234 | 1 | 3/4 | 4 min | 1,000 | check 4 |',
    '| coder | dear | high | abc1234 | 2 | 4/8 | 4.5 min | unknown | check 3 (2); check 4 (1); check 2 (1) |',
    '| coder | early | high | abc1234 | 1 | 1/2 | 12 min | 1,000 | check 2 |',
    '| coder | broken | high | abc1234 | 1 | 0/4 | 4 min | 1,000 | result not valid: time is up |',
  ]);
});

test('the command refuses what it cannot measure', (t) => {
  const evals = command(t, { claude: {}, codex: {} });
  for (const [args, expected] of [[['devops'], /roles that can be measured/], [['coder', 'high'], /roles that can be measured/], [['coder', '--runs', '10'], /--runs/], [['coder', '--model', 'opus'], /claude-opus-5-6/], [['orchestrator', '--provider', 'openai', '--model', 'gpt-6.3-astra'], /only be measured in Claude Code/]]) {
    const { status, text: output, stored } = evals(...args);
    assert.equal(status, 1);
    assert.match(output, expected);
    assert.deepEqual(stored, []);
  }
});
