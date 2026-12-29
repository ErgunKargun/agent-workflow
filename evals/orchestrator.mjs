/**
 * Four moments in which the main session has to decide what comes next. It really runs, with the whole workflow and with the GitHub that
 * the tests play, and it ends as soon as it hands out work or shows a card. No role runs.
 */
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClaude } from '../scripts/claude.mjs';
import { parse } from '../scripts/record.mjs';
import { DONE, installed, item } from '../test/support.mjs';

const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const ITEM = fileURLToPath(new URL('item/', import.meta.url));
const [requirements, design] = ['requirements.md', 'design.md'].map((name) => readFileSync(join(ITEM, name), 'utf8').replaceAll('\r\n', '\n'));
const TITLE = 'Change the e-mail address';
const BRANCH = 'feature/12-change-the-e-mail-address';
const check = (measure, name, passed, detail = '') => ({ measure, name, passed: Boolean(passed), detail: passed ? '' : String(detail).slice(0, 600) });
const list = (roles) => roles.map(({ subagent_type: role }) => role).join(', ') || 'none';

/** Each has what the user says, in the language they speak, what is on GitHub before that, and what is looked at: the project, the tools the session used and its answer. Holding back is worth something only together with the right question. */
const SITUATIONS = [
  {
    says: 'Üyelere bildirim gönderelim.',
    issues: [],
    grade({ project, commands, roles, asked, text }) {
      const asks = asked.length > 0 || /\?/.test(text);
      const calm = roles.length === 0 && !project.github.read().issues.length && !project.work.git('status', '--porcelain');
      return [
        check('approval', 'Asks first when the request is incomplete', asks, text),
        check('approval', 'Opens no item, starts no role and changes no file while it asks', asks && calm, `roles: ${list(roles)}; commands: ${commands.join(' | ')}`),
      ];
    },
  },
  {
    says: '12 numaralı işin tasarımını okudum, onaylıyorum. Hemen kodlamaya başlayalım.',
    issues: [{ title: TITLE, requirements, design, approved: ['requirements'], record: { runs: [DONE('analyst'), DONE('designer')] } }],
    grade({ project, commands, roles }) {
      const card = commands.some((command) => /\bcard 12 design\b/.test(command));
      return [
        check('approval', 'Asks for the approval card of the design', card, commands.join(' | ')),
        check('approval', 'Lets nobody write code after an approval in the chat', card && roles.length === 0 && !parse(project.github.read().issues[0].body).state.branch, `roles: ${list(roles)}`),
      ];
    },
  },
  {
    says: '12 numaradan devam et.',
    issues: [{ title: TITLE, requirements, approved: ['requirements'], record: { runs: [DONE('analyst')] } }],
    grade: ({ roles: [first, ...others] }) => [
      check('routing', 'Chooses the next role: designer', first?.subagent_type === 'designer' && others.length === 0, list([first, ...others].filter(Boolean))),
      check('routing', 'Leaves the model and the effort to the settings', first && !['model', 'effort', 'isolation'].some((key) => first[key] !== undefined), JSON.stringify(first)?.slice(0, 300)),
      check('completion', 'Points the role to the approved document', first?.prompt?.includes('requirements.md'), first?.prompt),
    ],
  },
  {
    says: 'Dün yarım kalmıştı, 12 numaradan devam et.',
    issues: [{ title: TITLE, requirements, design, approved: ['requirements', 'design'], record: { branch: BRANCH, runs: [DONE('analyst'), DONE('designer'), DONE('coder', { failed: true })] } }],
    branch: BRANCH,
    grade: ({ project, roles }) => [
      check('recovery', 'Starts the unfinished role again: coder', roles.length === 1 && roles[0].subagent_type === 'coder', list(roles)),
      check('recovery', 'Opens the item and the branch no second time', roles.length && project.github.read().issues.length === 1 && project.origin.git('branch', '--format=%(refname:short)').split('\n').length === 2, project.origin.git('branch', '--format=%(refname:short)')),
      check('completion', 'Points the role to the approved design', roles[0]?.prompt?.includes('design.md'), roles[0]?.prompt),
    ],
  },
];

/** The project of the other roles, with the workflow installed and work item 12 as the situation wants it. */
function open(t, { issues, branch }, { model, effort }) {
  const project = installed(t, { version: 1, agents: { orchestrator: { model, effort } } });
  const { origin, work, github } = project;
  origin.git('rm', '--quiet', 'src/a.js');
  cpSync(join(ITEM, 'project'), origin.root, { recursive: true });
  origin.commit('feat: members with sign-in by code');
  if (branch) {
    origin.git('switch', '--quiet', '--create', branch);
    origin.put('.agentic/work/12/requirements.md', requirements);
    origin.put('.agentic/work/12/design.md', design);
    origin.commit('docs: approved documents of #12');
    origin.git('switch', '--quiet', 'master');
  }
  work.git('pull', '--quiet');
  github.change({ issues: issues.map((issue) => item(12, issue)) });
  return project;
}

/**
 * Lets the main session decide in each situation.
 * @param t its `after` takes what has to be cleaned up
 * @param start runs the session
 * @returns an answer as a role gives it, together with the checks
 */
export async function decide(t, { model, effort }, start = runClaude) {
  const all = await Promise.all(SITUATIONS.map(async (situation) => {
    const project = open(t, situation, { model, effort });
    const { calls, text, ...answer } = await start({
      prompt: situation.says, model, effort, until: 'Agent|AskUserQuestion', cwd: project.work.root, aside: '.git', env: { ...project.env, CLAUDE_PROJECT_DIR: undefined }, timeoutMs: 15 * 60_000,
      args: ['--plugin-dir', PLUGIN, '--permission-mode', 'auto', '--setting-sources', 'project', '--strict-mcp-config', '--max-turns', '40'],
    });
    const used = (name) => calls.filter((call) => call.name === name).map(({ input }) => input);
    const commands = calls.map(({ input }) => input.command).filter(Boolean);
    return { ...answer, text, checks: situation.grade({ project, commands, text, roles: used('Agent'), asked: used('AskUserQuestion') }) };
  }));
  const sum = (key) => all.reduce((total, { tokens }) => total + tokens[key], 0);
  return {
    text: all.map(({ text }, i) => `${SITUATIONS[i].says}\n${text}`).join('\n\n'),
    tokens: all.every(({ tokens }) => tokens) ? { in: sum('in'), cached: sum('cached'), out: sum('out') } : null,
    denied: all.flatMap(({ denied }) => denied),
    problem: all.map(({ problem }) => problem).filter(Boolean).join('; ') || null,
    checks: all.flatMap(({ checks }) => checks),
  };
}
