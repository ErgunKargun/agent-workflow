/** What the actions need from GitHub. Their requests use the token of the workflow. */
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseSettings, resolve } from '../scripts/config.mjs';

export const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
export const repository = process.env.GITHUB_REPOSITORY;
export const owner = repository?.split('/')[0];

/** Asks GitHub. Only questions are tried again, because the first try of anything else may have worked. */
async function request(path, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
  const asks = method === 'GET' || path === 'graphql';
  for (let tries = asks ? 3 : 1; ; ) {
    tries -= 1;
    const response = await fetch(`${process.env.GITHUB_API_URL}/${path}`, {
      method,
      headers: { authorization: `Bearer ${input('token')}`, accept, 'x-github-api-version': '2022-11-28' },
      ...(body && { body: JSON.stringify(body) }),
    }).catch((error) => { if (tries === 0) throw error; });
    if (response?.ok) return response;
    if (response && (response.status < 500 || tries === 0)) throw Object.assign(new Error(`${method} ${path}: ${response.status} ${await response.text()}`), { status: response.status });
    await sleep(1_000);
  }
}

export async function api(path, options) {
  const response = await request(path, options);
  return response.status === 204 ? null : response.json();
}

/** Every entry of a list that comes in pages. `pick` takes the entries out of an answer that is not a plain list. */
export async function all(path, pick = (page) => page) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = pick(await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`));
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

const withQuery = (path, query) => `repos/${repository}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
/** The repository for code that also runs in a session, see hubOf in scripts/github.mjs. */
export const hub = { owner, get: (path, query) => api(withQuery(path, query)), all: (path, query, pick) => all(withQuery(path, query), pick) };

/** Turns the answer that something does not exist, or not any more, into null. */
export const unlessMissing = (promise) => promise.catch((error) => { if ([404, 410].includes(error.status)) return null; throw error; });

/** The text of a file in a commit or a branch, or null when it is not there. */
export async function fileAt(path, ref) {
  const response = await unlessMissing(request(`repos/${repository}/contents/${path}?ref=${encodeURIComponent(ref)}`, { accept: 'application/vnd.github.raw+json' }));
  return response && response.text();
}

/** The settings on the default branch, or null when the project has none. Nobody may go on with settings that are wrong. */
export async function readSettings(branch) {
  const text = await fileAt('.agentic/config.json', branch);
  if (text === null) return null;
  const defaults = JSON.parse(readFileSync(new URL('../defaults.json', import.meta.url), 'utf8'));
  const { config, errors } = resolve({ defaults, project: parseSettings(text), environment: 'local' });
  if (errors.length) throw new Error(`The settings in .agentic/config.json are not valid:\n- ${errors.join('\n- ')}`);
  return config;
}
