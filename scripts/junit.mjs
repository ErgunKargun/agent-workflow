/** Reads test reports in the JUnit format, as Node, Vitest, Playwright and most other test programs write it. */

const TOKEN = /<!--[^]*?-->|<\?[^]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[[^]*?\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/gy;
const NAMED = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
const plain = (text) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|quot|apos|amp));/gi, (all, decimal, hex, name) => (name ? NAMED[name.toLowerCase()] : String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16))));
const attributes = (text) => Object.fromEntries([...text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => [name, plain(a ?? b)]));

/**
 * @returns {{ name: string, suites: string[], result: 'passed' | 'failed' | 'skipped' }[]} `suites` are the headings a test stands under and its class
 * @throws when the text is not a whole report. A test that is lost with the end of the file would otherwise look like one that nobody wrote.
 */
export function readJUnit(text) {
  const tests = [];
  const open = [];
  let root = null;
  const close = () => {
    const { name, test } = open.pop();
    if (name === 'testcase') tests.push(test);
  };
  TOKEN.lastIndex = 0;
  const body = text.replace(/^\uFEFF/, '').trim();
  while (TOKEN.lastIndex < body.length) {
    const at = TOKEN.lastIndex;
    const found = TOKEN.exec(body);
    if (!found) throw new Error(`not well-formed at character ${at}`);
    const [token, end, name, given, empty] = found;
    if (!name) {
      if (open.length === 0 && !/^<[!?]/.test(token) && token.trim()) throw new Error('text outside of the report');
      continue;
    }
    if (end) {
      if (open.at(-1)?.name !== name) throw new Error(`</${name}> closes nothing`);
      close();
      continue;
    }
    if (open.length === 0) {
      if (root || !['testsuites', 'testsuite'].includes(name)) throw new Error('not a JUnit report');
      root = name;
    }
    const values = attributes(given);
    const inside = open.at(-1);
    const entry = { name, title: values.name };
    if (name === 'testcase') {
      if (values.name === undefined) throw new Error('a test without a name');
      entry.test = { name: values.name, suites: [...open.filter((other) => other.name === 'testsuite').map(({ title }) => title), values.classname].filter(Boolean), result: 'passed' };
    }
    if (inside?.test && ['failure', 'error'].includes(name)) inside.test.result = 'failed';
    if (inside?.test && name === 'skipped' && inside.test.result === 'passed') inside.test.result = 'skipped';
    open.push(entry);
    if (empty) close();
  }
  if (!root || open.length) throw new Error('the report is cut off');
  return tests;
}
