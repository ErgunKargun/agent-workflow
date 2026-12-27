/** What the user allowed for good in a working copy, which Claude Code keeps beside their other settings. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ANSWERS = '.claude/settings.local.json';

/** A group of settings without those that hold nothing. */
const filled = (group) => Object.fromEntries(Object.entries(group).filter(([, value]) => typeof value !== 'object' || Object.keys(value ?? {}).length > 0));

/**
 * Tells the answers "don't ask again" from everything else in those settings.
 * @returns {{ allowed: string[], rest: string }} `rest` is a text that is empty when nothing else is set
 */
export function answers(root) {
  let text = '';
  try {
    text = readFileSync(join(root, ANSWERS), 'utf8');
    const { permissions: { allow = [], additionalDirectories = [], ...permissions } = {}, ...settings } = JSON.parse(text);
    if (![allow, additionalDirectories].every(Array.isArray)) return { allowed: [], rest: text };
    const rest = filled({ ...settings, permissions: filled(permissions) });
    return { allowed: [...allow, ...additionalDirectories], rest: Object.keys(rest).length ? JSON.stringify(rest) : '' };
  } catch {
    return { allowed: [], rest: text }; // Settings that make no sense count as they are, a missing file has none.
  }
}
