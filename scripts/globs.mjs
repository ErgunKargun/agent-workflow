const ESCAPE = /[.+^${}()|[\]\\]/g;
const PARTS = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };

function pattern(glob) {
  const body = glob.replace(/^\//, '').split(/(\*\*\/|\*\*|\*|\?)/).map((part) => PARTS[part] ?? part.replace(ESCAPE, '\\$&')).join('');
  // Windows and macOS treat ".GitHub" and ".github" as one folder, so letter case never makes a difference.
  return new RegExp(`^${glob.includes('/') ? '' : '(?:.*/)?'}${body}$`, 'i');
}

/**
 * Whether the rules allow a path given from the root with "/". The last matching rule counts and "!" excludes.
 * A rule without a slash applies in every folder.
 */
export function allowed(rules, path) {
  let result = false;
  for (const rule of rules) if (pattern(rule.replace(/^!/, '')).test(path)) result = !rule.startsWith('!');
  return result;
}

/** Whether a rule names a place inside of a folder, which is given with "/" at its end. One that applies in every folder names none. */
export function reaches(rule, folder) {
  const names = rule.replace(/^\//, '').split('/');
  if (names.length === 1 || names[0] === '**') return false;
  for (const [i, part] of folder.split('/').slice(0, -1).entries()) {
    // This can stand for any folders, so whatever is below may be meant.
    if (names[i].includes('**')) return true;
    if (i === names.length - 1 || !pattern(names[i]).test(part)) return false;
  }
  return true;
}
