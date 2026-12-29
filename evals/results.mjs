/** The results that were measured so far, and how two settings compare. */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { table } from '../scripts/cli.mjs';

/** Keeps a result in a file of its own, also when several runs start at the same moment. The names sort by time. */
export function save(folder, result) {
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `${result.at.replaceAll(':', '-')}-${result.role}-${randomBytes(4).toString('hex')}.json`);
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
  return path;
}

export function readAll(folder) {
  let names = [];
  try {
    names = readdirSync(folder).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return []; // Nothing was measured yet.
  }
  return names.map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')));
}

const mean = (values) => (values.length && values.every(Number.isFinite) ? values.reduce((a, b) => a + b, 0) / values.length : null);
const shown = (value, unit = '') => (value === null ? 'unknown' : `${value.toLocaleString('en', { maximumFractionDigits: value < 10 ? 1 : 0 })}${unit}`);

const sum = (values) => values.reduce((total, value) => total + value, 0);

/**
 * Everything that was measured with the same role text, model and effort stands in one row, the better one first.
 * A run that did not end well counts as failed in every check.
 */
export function compare(results) {
  const groups = Map.groupBy(results, ({ role, provider, model, effort, text }) => [role, provider, model, effort, text].join(' '));
  const rows = [...groups.values()].map((runs) => {
    const { role, model, effort, text } = runs[0];
    const most = Math.max(...results.filter((other) => other.role === role).map(({ checks }) => checks.length));
    const failed = runs.flatMap(({ checks }) => checks.filter(({ passed }) => !passed));
    const total = sum(runs.map(({ checks }) => checks.length || most));
    const passed = sum(runs.map(({ checks }) => checks.length)) - failed.length;
    const missed = [...Map.groupBy(failed, ({ name }) => name)].map(([name, { length }]) => (runs.length > 1 ? `${name} (${length})` : name));
    const problems = [...new Set(runs.map(({ problem }) => problem).filter(Boolean))].map((problem) => `result not valid: ${problem}`);
    return {
      role, share: passed / total || 0,
      cells: [role, model, effort, text, runs.length, `${passed}/${total}`, shown(mean(runs.map(({ minutes }) => minutes)), ' min'), shown(mean(runs.map(({ tokens }) => tokens?.out ?? NaN))), [...missed, ...problems].join('; ') || '—'],
    };
  });
  rows.sort((a, b) => a.role.localeCompare(b.role) || b.share - a.share);
  return table(['Role', 'Model', 'Effort', 'Text', 'Runs', 'Checks passed', 'Time', 'Tokens out', 'Checks not passed'], rows.map(({ cells }) => cells));
}
