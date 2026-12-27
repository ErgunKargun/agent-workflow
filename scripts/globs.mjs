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
