/** Scans the checked-out repository, shows what was found and fails the job when something blocks. */
import { readFileSync } from 'node:fs';
import { LEVELS } from '../../scripts/config.mjs';
import { scan } from '../../scripts/scan.mjs';
import { api, input, readSettings, repository } from '../hub.mjs';
import { fail, quoted, setOutput, show } from '../output.mjs';

export async function secure(tools) {
  const { pull_request: pull } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const { default_branch: branch } = await api(`repos/${repository}`);
  const blockAt = (await readSettings(branch))?.security.blockAt ?? input('block-at');
  if (!LEVELS.includes(blockAt)) throw new Error(`"block-at" must be one of: ${LEVELS.join(', ')}`);
  const { findings, leaks, problems } = await scan({ tools, root: process.cwd(), blockAt, range: pull ? `${pull.base.sha}..${pull.head.sha}` : null });

  const blocking = findings.filter(({ blocks }) => blocks);
  const result = problems.length ? 'not finished' : blocking.length || leaks.length ? 'blocked by a finding' : 'clean';
  const row = ({ id, package: name, version, source, dev, level, fixed, blocks }) => `| ${quoted(`${name} ${version}`)}${dev ? ' (development)' : ''} | ${level ?? 'unknown'} | ${blocks ? 'yes' : 'no'} | ${quoted(id)} | ${fixed ? quoted(fixed) : 'none'} | ${quoted(source)} |`;
  show(
    `## Security scan: ${result}`, '',
    `Searched for secrets in ${pull ? 'the commits of the pull request' : 'the files of the repository'} and for vulnerable dependencies in the lock files. What is ${blockAt === LEVELS.at(-1) ? blockAt : `${blockAt} or higher`} blocks, and so does an unknown level.`,
    problems.length ? ['', ...problems.map((problem) => `- ${quoted(problem)}`)] : [],
    findings.length ? ['', '| Package | Level | Blocks | Record | Fixed in | File |', '|---|---|---|---|---|---|', ...findings.map(row)] : [],
    leaks.length ? ['', '| Secret | Rule | Commit |', '|---|---|---|', ...leaks.map(({ file, line, rule, commit }) => `| ${quoted(`${file}:${line}`)} | ${quoted(rule)} | ${commit?.slice(0, 7) ?? ''} |`), '', 'A key that was committed is no longer a secret. Revoke it at its service first, then take it out of the file.'] : [],
  );
  setOutput('result', result === 'clean' ? 'passed' : 'failed');
  console.log(`Security scan: ${result}`);
  const reasons = [...problems, ...blocking.map(({ id, package: name, version, level }) => `${name} ${version}: ${id}, level ${level ?? 'unknown'}.`), ...leaks.map(({ file, line, rule }) => `Secret: ${file}:${line} (${rule}).`)];
  if (reasons.length) fail(reasons.join(' '));
}
