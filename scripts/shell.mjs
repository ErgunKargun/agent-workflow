/** Reads a shell text far enough to know which commands it runs. It is a guard against mistakes, not a full shell. */

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'pwsh', 'powershell']);
const WRAPPERS = new Set(['sudo', 'env', 'command', 'builtin', 'exec', 'nohup', 'time', 'timeout', 'nice', 'xargs', 'stdbuf', 'setsid']);
const KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'elif', 'else', 'fi', 'do', 'done', 'while', 'until', 'for', 'case', 'esac', 'function']);
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const program = (word) => word.split(/[\\/]/).at(-1).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();

/** Drops assignments, keywords and wrappers in front of the program. */
function plain(words) {
  let rest = [...words];
  while (rest.length && (ASSIGNMENT.test(rest[0]) || KEYWORDS.has(rest[0]))) rest.shift();
  if (rest.length === 0) return rest;
  const name = program(rest[0]);
  if (!WRAPPERS.has(name)) return [name, ...rest.slice(1)];
  rest.shift();
  while (rest.length && (/^-|^\{\}$|^\d+(\.\d+)?[smhd]?$/.test(rest[0]) || ASSIGNMENT.test(rest[0]))) rest.shift();
  return plain(rest);
}

/**
 * The simple commands of a text, including those inside `bash -c`, `$(...)` and here-documents for a shell.
 * A substitution leaves "$()" in the word it was part of.
 * @returns {{ argv: string[], writes: string[] }[] | null} null when the text cannot be read, for example an open quote
 */
export function commands(text) {
  const found = [];
  let at = 0;
  let waiting = []; // Here-documents whose text starts after the next line break.
  const fail = () => { throw new SyntaxError('unreadable shell text'); };
  const nested = (inner) => found.push(...(commands(inner) ?? fail()));

  function finish({ words, writes }) {
    const argv = plain(words);
    const [name, ...args] = argv;
    if (SHELLS.has(name)) {
      const flag = args.findIndex((a) => /^-([a-z]*c|command)$/i.test(a));
      if (flag >= 0 && args[flag + 1] !== undefined) return nested(args[flag + 1]);
    }
    if (name === 'eval') return nested(args.join(' '));
    if (argv.length || writes.length) found.push({ argv, writes: name === 'tee' ? [...writes, ...args.filter((a) => !a.startsWith('-'))] : writes });
  }

  /** Commands inside double quotes or an unquoted here-document. */
  function substitutions(body) {
    for (let i = 0; i < body.length; i++) {
      if (body[i] === '\\') i++;
      else if (body.startsWith('$(', i) || body[i] === '`') {
        const outer = [text, at, waiting];
        [text, at, waiting] = [body, i, []];
        substitution();
        i = at - 1;
        [text, at, waiting] = outer;
      }
    }
  }

  /** Starts at "$(" or a backtick and stops behind its end. */
  function substitution() {
    if (text[at] === '`') {
      const end = text.indexOf('`', at + 1);
      if (end < 0) fail();
      nested(text.slice(at + 1, end));
      at = end + 1;
    } else {
      at += 2;
      list(')');
    }
    return '$()';
  }

  function quoted() {
    let value = '';
    for (at++; text[at] !== '"'; ) {
      if (at >= text.length) fail();
      if (text[at] === '\\' && '$`"\\\n'.includes(text[at + 1])) { value += text[at + 1] === '\n' ? '' : text[at + 1]; at += 2; }
      else if (text.startsWith('$(', at) || text[at] === '`') value += substitution();
      else value += text[at++];
    }
    at++;
    return value;
  }

  function hereDocuments() {
    for (const { end, literal, command } of waiting) {
      const lines = [];
      for (;;) {
        if (at >= text.length) fail();
        const stop = text.indexOf('\n', at);
        const line = text.slice(at, stop < 0 ? text.length : stop).replace(/\r$/, '');
        at = stop < 0 ? text.length : stop + 1;
        if (line.replace(/^\t+/, '') === end) break;
        lines.push(line);
      }
      const body = lines.join('\n');
      if (SHELLS.has(plain(command.words)[0])) nested(body);
      else if (!literal) substitutions(body);
    }
    waiting = [];
  }

  function list(end) {
    let command = { words: [], writes: [] };
    let word = null;
    let role = 'word'; // What the next word is: an argument, a file that is written, one that is read, or a here-document's end.
    let literal = false;
    const endWord = () => {
      if (word === null) return;
      if (role === 'write') { if (!/^&?\d*-?$/.test(word)) command.writes.push(word); }
      else if (role === 'here') waiting.push({ end: word, literal, command });
      else if (role === 'word') command.words.push(word);
      [word, role, literal] = [null, 'word', false];
    };
    const endCommand = () => { endWord(); finish(command); command = { words: [], writes: [] }; };
    const add = (value) => { word = (word ?? '') + value; };
    while (at < text.length) {
      const c = text[at];
      if (end && c === end) { endCommand(); at++; return; }
      if (c === '\\') { if (text[at + 1] !== '\n') add(text[at + 1] ?? ''); at += 2; }
      else if (c === "'") { const close = text.indexOf("'", at + 1); if (close < 0) fail(); add(text.slice(at + 1, close)); literal = true; at = close + 1; }
      else if (c === '"') { add(quoted()); literal = true; }
      else if (text.startsWith('$(', at) || c === '`') add(substitution());
      else if (text.startsWith('${', at)) { const close = text.indexOf('}', at); if (close < 0) fail(); add(text.slice(at, close + 1)); at = close + 1; }
      else if (c === '#' && word === null) { const stop = text.indexOf('\n', at); at = stop < 0 ? text.length : stop; }
      else if (c === '<' || c === '>') {
        if (/^\d+$/.test(word ?? '')) word = null; // The number of a stream, as in "2>".
        endWord();
        const [operator] = /^(<<<|<<-?|<&|<|>>|>&|>\||>)/.exec(text.slice(at, at + 3));
        at += operator.length;
        role = operator.startsWith('>') ? 'write' : /^<<-?$/.test(operator) ? 'here' : 'read';
      } else if (c === '\n') { endCommand(); at++; hereDocuments(); }
      else if (';&|()'.includes(c)) { endCommand(); at++; }
      else if (/\s/.test(c)) { endWord(); at++; }
      else { add(c); at++; }
    }
    if (end) fail();
    endCommand();
    if (waiting.length) fail();
  }

  try {
    list();
    return found;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
