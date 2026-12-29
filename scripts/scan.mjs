/** Looks for known vulnerabilities and for secrets. The scanners only report; what blocks a merge or a release is decided here. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { LEVELS } from './config.mjs';
import { git } from './git.mjs';
import { run } from './run.mjs';

const NAMED = { LOW: 'low', MODERATE: 'medium', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical' };
const rank = (level) => LEVELS.indexOf(level);

/** The level of a finding by its score (CVSS), else by the word its record uses. Null when it has neither, as with malicious packages. */
function levelOf(score, records) {
  if (Number(score) > 0) return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low';
  const levels = records.map((record) => NAMED[record.database_specific?.severity?.toUpperCase()]).filter(Boolean);
  return levels.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

/** The first version after the installed one that no longer has the problem, or null. */
function fixOf(records, { name, version }) {
  const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true });
  const ranges = records.flatMap(({ affected = [] }) => affected.filter((entry) => entry.package?.name === name).flatMap((entry) => entry.ranges ?? [])).filter(({ type }) => type !== 'GIT');
  return ranges.flatMap(({ events }) => events.map(({ fixed }) => fixed)).filter((fixed) => fixed && newer(fixed, version) > 0).sort(newer)[0] ?? null;
}

/**
 * @param report what OSV-Scanner writes as JSON
 * @param blockAt the lowest level that blocks. A finding of unknown level always does.
 */
export const readOsv = (report, blockAt) => report.results.flatMap(({ source, packages }) => packages.flatMap(({ package: found, dependency_groups: uses, groups = [], vulnerabilities = [] }) => {
  const grouped = new Set(groups.flatMap(({ ids }) => ids));
  const alone = vulnerabilities.filter(({ id }) => !grouped.has(id)).map(({ id }) => ({ ids: [id] }));
  return [...groups, ...alone].map(({ ids, max_severity: score }) => {
    const records = vulnerabilities.filter(({ id }) => ids.includes(id));
    const level = levelOf(score, records);
    return { id: ids[0], package: found.name, version: found.version, source: source.path, dev: uses?.includes('dev') ?? false, level, fixed: fixOf(records, found), blocks: level === null || rank(level) >= rank(blockAt) };
  });
}));

/** Where gitleaks found something. The secret itself is never taken over. Every one of them blocks. */
export const readLeaks = (report) => report.map(({ File: file, StartLine: line, RuleID: rule, Commit: commit }) => ({ file, line, rule, commit: commit || null }));

/** Runs a scanner and reads its report. Only an answer that is complete counts. */
async function ask({ name, tool: [program, ...first], args, file, trouble, codes, root, timeoutMs, read }) {
  const { code, stdout, stderr, missing, timedOut } = await run(program, [...first, ...args], { cwd: root, timeoutMs });
  const lines = `${stderr}\n${stdout}`.split('\n').map((line) => line.trim());
  const reason = missing ? 'the program was not found' : timedOut ? 'its time was over' : lines.find((line) => trouble.test(line)) ?? (codes.includes(code) ? null : `stopped with code ${code}`);
  const problems = reason ? [`${name} could not finish the scan: ${reason.slice(0, 400)}`] : [];
  try {
    return { found: read(JSON.parse(readFileSync(file, 'utf8'))), problems };
  } catch (error) {
    // What a scanner that failed left behind is worth a look, but not needed.
    return { found: [], problems: problems.length ? problems : [`The result of ${name} could not be read: ${error.message}`] };
  }
}

/**
 * Scans a working copy.
 * @param tools the two programs as commands with their first arguments: { osv, gitleaks }
 * @param range the commits of a pull request as "base..head". Without it the files are scanned for secrets as they are now.
 * @returns {Promise<{ findings: object[], leaks: object[], problems: string[] }>} `problems` name what could not be scanned, which is not the same as nothing found
 */
export async function scan({ tools, root, range = null, blockAt, timeoutMs = 600_000 }) {
  const folder = mkdtempSync(join(tmpdir(), 'aw-scan-'));
  const inRepository = (path) => (isAbsolute(path) ? relative(root, path) : path).replaceAll('\\', '/');
  try {
    const osv = join(folder, 'osv.json');
    const packages = ask({
      name: 'OSV-Scanner', tool: tools.osv, file: osv, root, timeoutMs, codes: [0, 1], trouble: /^(error running|ignored invalid|failed|could not)\b/i, read: (report) => readOsv(report, blockAt),
      // A lock file that is ignored by Git but part of the repository counts as well.
      args: ['scan', 'source', '-r', '--no-ignore', '--allow-no-lockfiles', '--format', 'json', '--output-file', osv, '.'],
    });
    if (range !== null && !(Number(git(root, ['rev-list', '--count', range])) > 0)) {
      const { found, problems } = await packages;
      return { findings: found, leaks: [], problems: [...problems, `The range of commits could not be read: ${range}. The repository has to be fetched with its whole history (fetch-depth: 0).`] };
    }
    const file = join(folder, 'leaks.json');
    // Merges show what was changed by hand in them, and files that Git treats as binary are read too.
    const what = range === null ? ['dir', '.'] : ['git', `--log-opts=--remerge-diff --text ${range}`, '.'];
    const secrets = ask({
      name: 'gitleaks', tool: tools.gitleaks, file, root, timeoutMs, codes: [0, 3], trouble: /\b(ERR|FTL)\b/, read: readLeaks,
      args: [...what, '--no-banner', '--no-color', '--redact', '--ignore-gitleaks-allow', '--exit-code', '3', '--report-format', 'json', '--report-path', file],
    });
    const [found, leaks] = [await packages, await secrets];
    return {
      findings: found.found.map((finding) => ({ ...finding, source: inRepository(finding.source) })), leaks: leaks.found.map((leak) => ({ ...leak, file: inRepository(leak.file) })),
      problems: [...found.problems, ...leaks.problems],
    };
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}
