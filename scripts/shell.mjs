/** Reads a shell text far enough to know which commands it runs. It is a guard against mistakes, not a full shell. */

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh', 'pwsh', 'powershell']);
/**
 * Programs that start another one, each with the options that never take a value of their own.
 * Behind any other option the next word may be its value or the program, so both readings count.
 */
const WRAPPERS = {
  command: /^-p+$/, builtin: null, exec: /^-[cl]+$/, nohup: null, time: /^-[pvaql]+$/, timeout: /^(-[vfp]+|--(verbose|foreground|preserve-status))$/, nice: null, ionice: /^-t$/, stdbuf: null, setsid: /^-[cfw]+$/, busybox: null,
  env: /^(-[iv0]*|--(ignore-environment|null|debug))$/, sudo: /^-[AbBEeHiKklNnPSsVv]+$/, doas: /^-[Lns]+$/, su: /^-[lmpf]*$/, runuser: /^-[lmpf]*$/, chroot: null, flock: /^-[eFnosux]+$/, chrt: /^-[abfimorRv]+$/, taskset: /^-[ac]+$/, watch: /^-[bcegptwx]+$/,
  xargs: /^(-[0oprtx]+|--(null|no-run-if-empty|verbose|interactive|exit|open-tty))$/, parallel: null, script: /^-[aefqkr]+$/, cmd: /^\/+[a-z]$/i, npx: /^(-[yq]+|--(yes|no|no-install|quiet))$/, bunx: /^--bun$/, pnpx: null,
};
/** Words such as a time limit or a lock file that stand between these programs and the one they start. */
const OPERANDS = { timeout: 1, flock: 1, chrt: 1, taskset: 1, chroot: 1, su: 1 };
/** Behind these the other program works in the same folder and with the same settings. */
const SAME_PLACE = new Set(['command', 'builtin', 'exec', 'nohup', 'time', 'timeout', 'nice', 'ionice', 'stdbuf', 'setsid', 'chrt', 'taskset', 'xargs', 'watch']);
/** These hand arguments on that nobody can read from the command. */
const MORE = new Set(['xargs', 'parallel', 'fd']);
/** Programs that start another one only behind one of these words. */
const RUNNERS = { find: /^-(exec|ok)(dir)?$/, fd: /^(-[xX]|--exec(-batch)?)$/, npm: /^(exec|x)$/, pnpm: /^(exec|dlx)$/, yarn: /^(exec|dlx)$/, bun: /^x$/ };
/** What these start goes on after the command itself has ended. */
const DETACHES = 'setsid|tmux|screen|daemonize|systemd-run|start-(?:process|(?:thread)?job)';
const DETACHED = new RegExp(`^(${DETACHES})$`);
const PERHAPS = new RegExp(`&|\\b(${DETACHES})\\b`, 'i');
/** The option with which PowerShell waits for more when its command has ended. */
const STAYS = /^-noe\w*\s*$/i;
const KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'elif', 'else', 'fi', 'do', 'done', 'while', 'until', 'for', 'case', 'esac', 'function', 'coproc']);
const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
const program = (word) => word.split(/[\\/]/).at(-1).replace(/(.)@.*$/, '$1').replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();

/** Names under which a program reads the terminal or a stream it was given. A dash is the standard input. */
const STREAM = /^(-$|\/dev\/(stdin|tty|console|pts\/|fd\/)|\/proc\/[^/]+\/fd\/)/;

/** Whether that is the standard input under any of its names. */
const isStandard = (file) => /^(&0|-|\/dev\/(stdin|fd\/0)|\/proc\/[^/]+\/fd\/0)$/.test(file);

/**
 * Whether what a program reads there was written before and is not typed now.
 * @param file the name of a file, or "&" and the number of a stream; "&-" closes the input, so nothing is typed
 * @param fed whether that is so for the standard input
 */
function isWritten(file, fed) {
  if (isStandard(file)) return fed;
  return file === '&-' || !(file.startsWith('&') || STREAM.test(file));
}

/** The program that a command starts. A shell names it as its script. */
export const started = ([name, ...args]) => (SHELLS.has(name) || ['node', 'source', '.'].includes(name) ? program(args.find((arg) => !arg.startsWith('-')) ?? '') : name);

/** Where the program behind a wrapper can stand, given where the wrapper stands. */
function behind(words, at, name) {
  const found = [];
  let open = false; // Whether the last option may still wait for its value.
  let operands = OPERANDS[name] ?? 0;
  for (let i = at + 1; i < words.length; i++) {
    const word = words[i];
    if (/^-/.test(word) || WRAPPERS[name]?.test(word)) {
      // "--x=1", "-n1" and "-I{}" bring their value along.
      open = !(word === '--' || WRAPPERS[name]?.test(word) || /^--[^=]+=/.test(word) || /^-[a-z].*[^a-z]/i.test(word));
      continue;
    }
    const value = open;
    open = false;
    if (/^(\{\}$|\d)/.test(word)) {
      if (!value) operands--;
      continue;
    }
    found.push(i);
    if (!value && operands-- <= 0) break;
  }
  return found;
}

/** Every way to read which program some words start, without assignments, keywords and wrappers in front of it. */
function readings(words) {
  const found = [];
  const open = [{ at: 0, elsewhere: false, more: false, detached: false }];
  for (const seen = new Set(); open.length; ) {
    let { at, elsewhere, more, detached } = open.shift();
    // "function f {" and "coproc f {" have a name in between.
    while (at < words.length && (ASSIGNMENT.test(words[at]) || KEYWORDS.has(words[at]))) at += /^(function|coproc)$/.test(words[at]) && words[at + 2] === '{' ? 3 : 1;
    if (at >= words.length || seen.has(at)) continue;
    seen.add(at);
    const name = program(words[at]);
    detached ||= DETACHED.test(name);
    const behindThis = (from) => behind(words, from, name).map((i) => ({ at: i, elsewhere: elsewhere || !SAME_PLACE.has(name), more: more || MORE.has(name), detached }));
    // "command -v git" only asks where a program is.
    if (Object.hasOwn(WRAPPERS, name) && !(name === 'command' && /^-p?[vV]/.test(words[at + 1] ?? ''))) {
      open.push(...behindThis(at));
      // Without "/c" it waits for more when the command behind it has ended.
      if (name === 'cmd' && !words.some((word) => /^\/+[cr?]/i.test(word))) found.push({ argv: [name, ...words.slice(at + 1)], elsewhere, detached, text: null });
      continue;
    }
    if (Object.hasOwn(RUNNERS, name)) words.forEach((word, i) => { if (RUNNERS[name].test(word)) open.push(...behindThis(i)); });
    found.push({ argv: [name, ...words.slice(at + 1), ...(more ? ['$()'] : [])], elsewhere, detached, text: at > 0 && /\s/.test(words[at]) ? words.slice(at).join(' ') : null });
  }
  return found;
}

/**
 * The text that a shell is given as its command, and the arguments in front of it, or null.
 * PowerShell takes all that follows. With a dash it reads the standard input instead.
 */
function textOf([name, ...args]) {
  if (!SHELLS.has(name)) return null;
  const isPower = /^(pwsh|powershell)$/.test(name);
  const flag = args.findIndex((arg) => (isPower ? /^--?c/i.test(arg) && 'command'.startsWith(arg.replace(/^--?/, '').toLowerCase()) : /^(-(?!norc$|rcfile$)[a-zA-Z]*c[a-zA-Z]*|--command)$/.test(arg)));
  if (flag < 0) return null;
  let at = flag + 1;
  // More options can stand before the text, as in "bash -c -o pipefail 'ls'".
  if (!isPower) while (/^[-+]/.test(args[at] ?? '')) at += /^[-+][a-zA-Z]*[oO]$/.test(args[at]) ? 2 : 1;
  return args[at] === undefined || args[at] === '-' ? null : { text: isPower ? args.slice(at).join(' ') : args[at], before: args.slice(0, flag) };
}

/** The files that `tee`, `sed -i` and `perl -i` write. */
function changed([name, ...args]) {
  const words = args.filter((a) => a && !a.startsWith('-'));
  if (name === 'tee') return words;
  if (!/^(g?sed|perl)$/.test(name) || !args.some((a) => /^(-[^-IM]*i|--in-place)/.test(a))) return [];
  // The script is the first word, unless an option brings it along.
  const scripts = args.filter((_, i) => /^(-[a-zA-Z]*[ef]|--expression|--file)$/.test(args[i - 1]));
  if (scripts.length) return words.filter((word) => !scripts.includes(word));
  return args.some((a) => /^--(expression|file)=/.test(a)) ? words : words.slice(1);
}

/** Reads a text for the two questions below. Gives null when it cannot be read, for example because of an open quote. */
function read(text) {
  const found = [];
  let goesOn = false;
  let typed = false; // Whether a substitution brings what is typed, as in "$(cat)".
  let at = 0;
  let waiting = []; // Here-documents whose text starts after the next line break.
  const fail = () => { throw new SyntaxError('unreadable shell text'); };
  const nested = (inner, elsewhere = false) => {
    const { found: more, ...also } = read(inner) ?? fail();
    goesOn ||= also.goesOn;
    typed ||= also.typed;
    found.push(...more.map((command) => ({ ...command, elsewhere: command.elsewhere || elsewhere })));
  };
  const values = new Map(); // What the variables hold, null when that cannot be known.
  const known = (word) => word.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, braced, bare) => values.get(braced ?? bare) ?? all);

  /** Follows the variables. Whatever else touches one, such as "read" or "for", makes it unknown. */
  function remember(words, programs) {
    if (programs.length) {
      if (programs.some((name) => ['source', '.', 'eval'].includes(name))) values.clear();
      for (const word of words) values.set(word.replace(/\+?=[^]*$/, ''), null);
      return;
    }
    for (const word of words.filter((w) => ASSIGNMENT.test(w))) {
      const [, name, value] = /^(\w+)(\+?=[^]*)$/.exec(word);
      values.set(name, values.has(name) || !value.startsWith('=') ? null : known(value.slice(1)));
    }
  }

  /** The text a command passes on, as far as it can be seen here: what "echo" or "printf" says, or what a filter was given. */
  function said(command) {
    const { argv: [name, ...args] = [] } = readings(command.words.map(known))[0] ?? {};
    if (name === 'echo') return args.filter((arg) => !/^-[neE]+$/.test(arg)).join(' ');
    if (name === 'printf') return args.join('\n').replaceAll('\\n', '\n');
    return name && passesOn([name, ...args]) ? given(command) : '';
  }
  /** The text a command finds in its standard input, as far as it can be seen here. */
  const given = ({ strings, before }) => (strings.length ? known(strings.at(-1)) : before ? said(before) : '');

  function finish(command) {
    const { words: [first = '', ...rest], writes: written, before, inputs } = command;
    // A filter that reads the terminal itself passes on what is typed there.
    const piped = before !== null && (before.fed || !readings(before.words).some(({ argv }) => passesOn(argv)));
    const fed = inputs.reduce((now, file) => isWritten(known(file), now), piped);
    command.fed = fed;
    // A command that comes out of a variable falls apart into words.
    const start = known(first) === first || ASSIGNMENT.test(first) ? [first] : known(first).split(/\s+/);
    const ways = readings([...start, ...rest.map(known)].filter((word, i) => word || i));
    const writes = written.map(known);
    goesOn ||= ways.some(({ detached }) => detached);
    remember([first, ...rest], ways.map(({ argv: [name] }) => name));
    if (ways.length === 0 && writes.length) found.push({ argv: [], writes, elsewhere: false });
    ways.forEach(({ argv, elsewhere, text: inner }, i) => {
      const [name, ...args] = argv;
      const files = i === 0 ? writes : [];
      // Some programs take the whole command as one text, as in `su -c "git push"`.
      if (inner !== null) nested(inner, elsewhere);
      const own = textOf(argv);
      if (own) {
        nested(own.text, elsewhere);
        if (own.before.some((arg) => STAYS.test(arg))) found.push({ argv: [name, '-noexit'], writes: [], elsewhere });
      }
      else if (name === 'eval') nested(args.join(' '), elsewhere);
      else if (name === 'trap' && args.length > 1) nested(args.find((arg) => !arg.startsWith('-')) ?? '', elsewhere);
      else {
        found.push({ argv, writes: [...files, ...changed(argv)], elsewhere, ...(fed && { fed }) });
        if (reads(argv)) nested(given(command), elsewhere);
        return;
      }
      if (files.length) found.push({ argv: [], writes: files, elsewhere });
    });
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
    const before = found.length;
    if (text[at] === '`') {
      const end = text.indexOf('`', at + 1);
      if (end < 0) fail();
      nested(text.slice(at + 1, end));
      at = end + 1;
    } else {
      at += 2;
      list(')');
    }
    typed ||= found.slice(before).some(({ argv, fed }) => !fed && passesOn(argv));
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

  /** Starts at "${" and stops behind its end. What it says stays as it is, but the commands in it are found. */
  function braced() {
    const start = at;
    for (at += 2; text[at] !== '}'; ) {
      if (at >= text.length) fail();
      if (text[at] === '\\') at += 2;
      else if (text[at] === "'") { at = text.indexOf("'", at + 1) + 1; if (!at) fail(); }
      else if (text[at] === '"') quoted();
      else if (text.startsWith('$(', at) || text[at] === '`') substitution();
      else if (text.startsWith('${', at)) braced();
      else at++;
    }
    return text.slice(start, ++at);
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
      // It may be passed on, as in "cat <<E | bash".
      const reader = (one) => one && (readings(one.words).find(({ argv }) => reads(argv)) ?? (readings(one.words).some(({ argv }) => passesOn(argv)) ? reader(one.next) : null));
      const shell = reader(command);
      if (shell) nested(body, shell.elsewhere);
      else if (!literal) substitutions(body);
    }
    waiting = [];
  }

  function list(end) {
    const fresh = (before = null) => ({ words: [], writes: [], inputs: [], strings: [], before });
    let command = fresh();
    let last = null; // The last one that starts a program.
    let word = null;
    let role = 'word'; // What the next word is: an argument, a file that is written, one that is read, both, or a here-document's end.
    let input = null; // What stands before the word that becomes the standard input: "&" for a stream, "<<<" for a text, nothing for a file.
    let literal = false;
    const endWord = () => {
      if (word === null) return;
      if (input === '<<<') command.strings.push(word);
      if (input !== null) command.inputs.push(input + word);
      if (role === 'write' || role === 'both') { if (!/^(&?\d*-?|>\(\))$/.test(word)) command.writes.push(word); }
      else if (role === 'here') waiting.push({ end: word, literal, command });
      else if (role === 'word') command.words.push(word);
      [word, role, input, literal] = [null, 'word', null, false];
    };
    const endCommand = (piped) => {
      endWord();
      finish(command);
      // A bracket or a line break can stand at a pipe, as in "(echo ls) | bash".
      const isEmpty = readings(command.words).length === 0;
      const source = isEmpty ? command.before ?? (piped ? last : null) : command;
      const next = fresh(piped || isEmpty ? source : null);
      if (piped && source) source.next = next;
      [last, command, role, input] = [isEmpty ? last : command, next, 'word', null];
    };
    const add = (value) => { word = (word ?? '') + value; };
    while (at < text.length) {
      const c = text[at];
      if (end && c === end) { endCommand(); at++; return; }
      if (c === '\\') { if (text[at + 1] !== '\n') add(text[at + 1] ?? ''); at += 2; }
      else if (c === "'") { const close = text.indexOf("'", at + 1); if (close < 0) fail(); add(text.slice(at + 1, close)); literal = true; at = close + 1; }
      else if (c === '"') { add(quoted()); literal = true; }
      else if (text.startsWith('$(', at) || c === '`') add(substitution());
      else if (text.startsWith('${', at)) add(braced());
      else if (c === '#' && word === null) { const stop = text.indexOf('\n', at); at = stop < 0 ? text.length : stop; }
      else if ('<>'.includes(c) && text[at + 1] === '(') { substitution(); add(`${c}()`); }
      else if (c === '<' || c === '>') {
        const stream = /^(\d+|\{\w+\})$/.test(word ?? '') ? word : ''; // As in "2>" or "{log}>".
        if (stream) word = null;
        endWord();
        const [operator] = /^(<<<|<<-?|<&|<>|<|>>|>&|>\||>)/.exec(text.slice(at, at + 3));
        at += operator.length;
        role = operator === '<>' ? 'both' : operator.startsWith('>') ? 'write' : /^<<-?$/.test(operator) ? 'here' : 'read';
        if (c === '<' && ['', '0'].includes(stream)) {
          // The text of a here-document follows later, but it is there.
          if (role === 'here') command.inputs.push('<<');
          else input = operator === '<&' ? '&' : operator === '<<<' ? operator : '';
        }
      } else if (c === '\n') { endCommand(); at++; hereDocuments(); }
      else if (';&|()'.includes(c)) {
        // Not "&&", "&>" or "|&", and not the "&" with which PowerShell starts a program.
        if (c === '&' && !'&>'.includes(text[at + 1] ?? ' ') && /[^\s;&|<>({][ \t]*$/.test(text.slice(0, at))) goesOn = true;
        const pipe = c === '|' && text[at - 1] !== '|' && text[at + 1] !== '|';
        endCommand(pipe || (c === '&' && text[at - 1] === '|'));
        at++;
      }
      else if (/\s/.test(c)) { endWord(); at++; }
      else { add(c); at++; }
    }
    if (end) fail();
    endCommand();
    if (waiting.length) fail();
  }

  try {
    list();
    return { found, goesOn, typed };
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/**
 * The simple commands of a text, including those inside `bash -c`, `$(...)` and here-documents for a shell.
 * A substitution leaves "$()" in the word it was part of, or "<()" when it stands for a file. A variable is replaced when this text sets it exactly once, to something plain.
 * A command behind another program, as in `sudo -u me git push`, is listed as well. Where that program can be read in two ways, both are.
 * @returns {{ argv: string[], writes: string[], elsewhere: boolean, fed?: true }[] | null} null when the text cannot be read, for example an open quote.
 *   `elsewhere` marks a command that another program starts, perhaps in another folder or with other settings; `fed` one whose standard input is a pipe or a file
 */
export const commands = (text) => read(text)?.found ?? null;

/**
 * Programs that wait for commands when they are started without any. The expressions look at one argument together with the one behind it:
 * `waits` opens a prompt in any case, `reads` takes the commands from the standard input whatever follows, `given` is a command or asks for something else and ends,
 * `takes` is an option to which the argument behind it belongs, so that one is no script, and `verb` is a word in front of the script.
 * With `goesOn` more options can follow a command. An option that is not known here gives no command, and a long one counts as one that takes something.
 */
const PROMPTS = [
  { name: /^(ba|z|da|a|k|mk|fi|c|tc)?sh$/, waits: /^(-i|--interactive) /, reads: /^-(?![a-zA-Z]*c)[a-zA-Z]*s[a-zA-Z]* /, given: /^(-(?!norc |rcfile )[a-zA-Z]*c[a-zA-Z]*|--(version|help|command\S*)) /, takes: /^(--?(rcfile|init-file)|-C|--init-command|[-+][a-zA-Z]*[oO]) / },
  { name: /^(pwsh|powershell)$/, waits: STAYS, reads: /^--?(c|command|f|file) - /i, given: /^(--?(c|command|f|file|e|ec|enc\w*|h|help|\?)|--version) /i, takes: /^-(?!(nop\w*|noni\w*|nol\w*|l|login|mta|sta) )/i },
  { name: /^cmd$/, waits: /^\/+k/i, given: /^\/+[cr?]/i, takes: /^/ },
  { name: /^node(js)?$/, goesOn: true, waits: /^(-i|--interactive|inspect) /, given: /^(-[vhcep]|-pe|--(version|help|check|eval|print|run|test|v8-options)(=\S*)?) /,
    takes: /^(-[reCp]|-pe|--(?!(no-\S+|watch|watch-preserve-output|inspect|inspect-brk|inspect-wait|enable-source-maps|experimental-(strip-types|transform-types|vm-modules|wasm-modules|sqlite|websocket|webstorage|eventsource)|trace-\w+|throw-deprecation|pending-deprecation|preserve-symlinks|preserve-symlinks-main|expose-gc|permission|use-system-ca|harmony\S*|frozen-intrinsics|\S+=.*) )\S+) / },
  { name: /^(deno|bun)$/, waits: /^repl /, given: /^(-[vVhep]|--(version|help|eval|print)\S*) /, takes: /^--log-level /, verb: 'run' },
  { name: /^(python[\d.]*|py)$/, waits: /^-([bBdEIOPqsSuvx]*i|[bBdEIOPqsSuvx]*m ?(code|pdb|asyncio|IPython) )/, given: /^(-[bBdEIOPqsSuvx]*[cm].*|-(V+|h|\?)|--(version|help)\S*) /, takes: /^(-[bBdEIOPqsSuvx]*[WX]|--\S+) / },
  { name: /^(irb|ipython|bpython|ptpython)[\d.]*$/, waits: /^-i /, given: /^(-[vhVc]|--(version|help)) /, takes: /^-[rI] / },
  // With -v Ruby goes on to a script, also to one from the standard input.
  { name: /^ruby[\d.]*$/, waits: /^$/, given: /^(-v {2}|-[acdlnpsSUw\d]*[eh]|--(version|help|copyright) )/, takes: /^(-[acdlnpsSUvw\d]*[rICEX]|--(?!(yjit|rjit|jit|verbose|debug|(en|dis)able-\S+|\S+=.*) )\S+) / },
  // -d is the debugger, unless a module with another purpose is named behind it.
  { name: /^perl[\d.]*$/, waits: /^-[acflnpsStTuUwWX\d]*d(?!t?:)/, given: /^(-[acflnpsStTuUwWX\d]*[eEhvV?]|--(version|help) )/, takes: /^-[acflnpsStTuUwWX\d]*I / },
  { name: /^php[\d.]*$/, waits: /^(-[neqCH]*a|--interactive) /, reads: /^-- /, given: /^(-[neqCH]*[rfFBREvimhS?]|--(version|help|info|ini|modules|run|file|process-\w+|server|r[fcezi])[= ])/, takes: /^(-[neqCH]*[cdtzT]|--(?!(no-\S+|syntax-\w+|strip|\S+=.*) )\S+) / },
  { name: /^lua(jit)?[\d.]*$/, goesOn: true, waits: /^-i /, given: /^-[evb]/, takes: /^-[elj] / },
  { name: /^(source|\.)$/, waits: /^$/, given: /^$/, takes: /^$/ },
];

/** Programs that pass on what they read, and how many words without a dash they take before the names of files. */
const FILTERS = [[/^(tee|tr)$/, Infinity], [/^([gmn]?awk|sed|[ef]?grep)$/, 1], [/^(cat|tac|rev|nl|sort|uniq|head|tail|cut|fold|paste)$/, 0]];

/** Whether a command passes on its standard input. */
function passesOn([name, ...args]) {
  const [, own] = FILTERS.find(([names]) => names.test(name)) ?? [];
  // A number belongs to an option, as in "head -n 5", unless it can be the script, as in "awk 1".
  const files = args.filter((arg) => !/^-./.test(arg) && (own > 0 || !/^\d+$/.test(arg)));
  return own !== undefined && (files.length <= own || files.some((file) => STREAM.test(file)));
}

/** Where a shell or an interpreter takes its commands from: "prompt" when it asks for them in any case, a file or the standard input "-", or null when the command line or a script says them. */
function sourceOf([name, ...args]) {
  const prompt = (opens) => (opens ? 'prompt' : null);
  if (name === 'tmux') return prompt(/^(|(new(-session)?|a|at|attach(-session)?)\b(?!.* -[a-zA-Z]*d).*)$/.test(args.join(' ')));
  if (name === 'screen') return prompt(!/(^| )-([dD]\w*|ls|list|wipe|X|v)\b/.test(args.join(' ')));
  const program = PROMPTS.find((one) => one.name.test(name));
  if (!program) return null;
  let hasCommand = false;
  for (const [i, arg] of args.entries()) {
    const pair = `${arg} ${args[i + 1] ?? ''} `;
    if (program.waits.test(pair) || program.waits.test(arg)) return 'prompt';
    if (program.reads?.test(pair)) return '-';
    if (STREAM.test(arg) || arg === '<()') return arg;
    if (program.given.test(pair)) hasCommand = true;
    const isScript = !/^[-+]/.test(arg) && arg !== program.verb && !program.takes.test(`${args[i - 1] ?? ''} `);
    // What follows belongs to the command or the script.
    if (isScript || (hasCommand && !program.goesOn)) return null;
  }
  return hasCommand ? null : '-';
}

/** Whether a command runs what it finds in its standard input as commands of a shell. */
const reads = (argv) => (SHELLS.has(argv[0]) || ['source', '.'].includes(argv[0])) && (sourceOf(argv) === 'prompt' || isStandard(sourceOf(argv)));

/** Whether a text opens a shell or the like that waits for what is typed, or passes that on to one. No hook sees what is typed there later. */
export function opensPrompt(text) {
  const { found, typed } = read(text) ?? { found: [] };
  return found.some(({ argv, fed }) => {
    if (typed && argv[0]?.includes('$()')) return true;
    const source = sourceOf(argv);
    return source !== null && (source === 'prompt' || (source === '<()' ? typed : !isWritten(source, fed)));
  });
}

/** Whether a program may go on after the command that started it. Claude Code knows nothing of such a program. In a text that cannot be read any sign of it counts. */
export const leavesRunning = (text) => read(text)?.goesOn ?? PERHAPS.test(text);
