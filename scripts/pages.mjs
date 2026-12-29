/** Checks documentation: the pages of a Mintlify site with Mintlify's own tool, other Markdown files for links that lead nowhere. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { allowed } from './globs.mjs';
import { git } from './git.mjs';
import { run, withoutKeys } from './run.mjs';

const VERSION = '4.3.202';
/** The packages it depends on come as they were on this day. */
const BEFORE = '2026-12-20T00:00:00Z';
const HERE = fileURLToPath(new URL('.', import.meta.url));

/** The files of a project that match, without those git ignores. */
function filesOf(root, ...patterns) {
  const files = git(root, ['ls-files', '-coz', '--exclude-standard', '--', ...patterns]);
  if (files === null) throw new Error('The files of the project could not be read, so the documentation was not checked. To see the reason of Git: git ls-files');
  return files.split('\0').filter((path) => path && existsSync(join(root, path)));
}

/** The folder of the Mintlify site nearest to the root, or null. Other tools call their files docs.json too. */
export function siteOf(root) {
  const isSite = (path) => /mintlify|"navigation"/.test(readFileSync(join(root, path), 'utf8'));
  const [file] = filesOf(root, ':(glob)**/docs.json', ':(glob)**/mint.json').filter(isSite).sort((a, b) => a.split('/').length - b.split('/').length);
  return file ? file.replace(/\/?[^/]+$/, '') : null;
}

/** What the tool printed, without its colours, its progress and the hint to update it. */
const plain = (text) => stripVTControlCharacters(text).split(/\r?\n/).filter((line) => line.trim() && !/checking for broken links|^mint \S+ is available/.test(line)).join('\n');
const reasonOf = ({ missing, timedOut, stdout, stderr }) => (missing ? 'npx was not found, it comes with Node.js' : timedOut ? 'its time was over' : plain(`${stdout}\n${stderr}`) || 'no answer');

/** What the Mintlify tool finds in a site. Its two checks see different mistakes. When one of them could not run, that is a problem too. */
async function checkSite(root, site) {
  const env = { ...withoutKeys(process.env), npm_config_before: BEFORE, DO_NOT_TRACK: '1', MINTLIFY_DISABLE_AUTOUPDATE: '1', MINT_SITE: join(root, site) };
  const mint = (...args) => run('npx', ['--yes', `--package=mint@${VERSION}`, '--', 'node', 'mint.mjs', ...args], { cwd: HERE, env, timeoutMs: 5 * 60_000 });
  const pages = await mint('validate', '--format', 'json');
  let report;
  try {
    report = JSON.parse(pages.stdout);
  } catch {
    return [`The pages could not be checked (mint validate): ${reasonOf(pages)}`];
  }
  const problems = report.diagnostics.filter(({ severity }) => severity === 'error').map(({ file, line, message }) => `${join(site, file).replaceAll('\\', '/')}${line ? `:${line}` : ''}: ${message}`);
  // What is wrong with the settings of the site stands only beside the report.
  if (!report.passed && plain(pages.stderr)) problems.push(plain(pages.stderr));
  if (problems.length === 0 && !(pages.code === 0 && report.passed && report.build.passed)) problems.push(`The pages could not be checked (mint validate): ${report.build.reason ?? reasonOf(pages)}`);
  const links = await mint('broken-links', '--check-anchors');
  return links.code === 0 ? problems : [...problems, `Links (mint broken-links): ${reasonOf(links)}`];
}

/** The links of a Markdown file that lead to nothing in the project. One that leaves the project may be a page of GitHub. */
function deadLinks(root, path) {
  const text = readFileSync(join(root, path), 'utf8').replace(/^ *(```|~~~)[^]*?^ *\1/gm, '').replace(/`[^`\n]*`/g, '');
  const links = [...text.matchAll(/\]\(\s*<?([^\s)>]+)/g)].map(([, link]) => link).filter((link) => !/^([a-z][a-z\d+.-]*:|#)|[(%]/i.test(link));
  const leads = (link) => {
    const target = resolve(link.startsWith('/') ? root : dirname(join(root, path)), link.replace(/^\/+|[?#].*$/g, ''));
    return relative(root, target).startsWith('..') || existsSync(target);
  };
  return links.filter((link) => !leads(link)).map((link) => `${path}: the link ${link} leads nowhere`);
}

/** The Markdown files of a project that the rules of a role include. */
export const pagesOf = (root, rules) => filesOf(root, '*.md', '*.mdx').filter((path) => allowed(rules, path));

/**
 * @param paths the files whose links are looked at when they are outside of the site
 * @returns {Promise<{ site: string | null, problems: string[] }>} `site` is the folder of the Mintlify site, which is checked as a whole
 */
export async function checkPages(root, paths) {
  const site = siteOf(root);
  const outside = paths.filter((path) => /\.mdx?$/i.test(path) && existsSync(join(root, path)) && (site === null || (site !== '' && !path.startsWith(`${site}/`))));
  return { site, problems: [...(site === null ? [] : await checkSite(root, site)), ...outside.flatMap((path) => deadLinks(root, path))] };
}
