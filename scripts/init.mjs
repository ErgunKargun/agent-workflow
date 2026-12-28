/** Adds the files of the workflow to a project and keeps everything that is already there. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { valueAt, values, withValue } from './config.mjs';
import { SETTINGS } from './project.mjs';

const CLAUDE = '.claude/settings.json';
const template = (name) => readFileSync(new URL(`../templates/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

/**
 * Compares the project's settings for Claude Code with those the workflow needs.
 * @returns {{ settings: object, missing: [string, unknown][], other: [string, unknown][] }} `other` are values the project sets differently
 */
export function compareClaude(root) {
  const path = join(root, CLAUDE);
  let settings = {};
  try {
    if (existsSync(path)) settings = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`${CLAUDE} geçerli JSON değil. Önce onu düzelt.`);
  }
  const wanted = values(JSON.parse(template('settings.json')));
  return { settings, missing: wanted.filter(([key]) => valueAt(settings, key) === undefined), other: wanted.filter(([key, value]) => ![undefined, value].includes(valueAt(settings, key))) };
}

/** @returns what was done, one sentence per file */
export function init(root) {
  const { settings, missing, other } = compareClaude(root);
  const put = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const done = [];
  if (existsSync(join(root, SETTINGS))) done.push(`${SETTINGS} zaten var, dokunulmadı.`);
  else {
    put(SETTINGS, template('config.json'));
    done.push(`${SETTINGS} eklendi. Yalnızca varsayılandan farklı ayarlar buraya yazılır.`);
  }
  if (missing.length) put(CLAUDE, `${JSON.stringify(missing.reduce((all, [key, value]) => withValue(all, key, value), settings), null, 2)}\n`);
  done.push(missing.length ? `${CLAUDE} dosyasına eklendi: ${missing.map(([key]) => key).join(', ')}.` : `${CLAUDE} zaten tamam, dokunulmadı.`);
  done.push(...other.map(([key, value]) => `Dikkat: ${CLAUDE} içinde ${key} = ${JSON.stringify(valueAt(settings, key))}. Sistem ${JSON.stringify(value)} bekliyor; değeri değiştirmedim.`));
  return done;
}
