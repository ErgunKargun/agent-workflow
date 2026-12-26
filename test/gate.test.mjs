import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const BOT = 'chatgpt-codex-connector[bot]';

/** Runs the real action against a small stand-in for the GitHub API and returns what it wrote. */
async function run({ files = [{ filename: 'src/a.ts' }], comments = [{ user: { login: BOT }, body: `Didn't find any major issues. Reviewed commit: ${SHA.slice(0, 10)}` }], open = 0, broken = false } = {}) {
  const writes = [];
  const pull = (number) => ({ number, draft: false, labels: [], head: { sha: SHA, repo: { full_name: 'me/app' } } });
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const path = request.url.split('?')[0].replace('/repos/me/app', '');
    const send = (value, status = 200) => { response.writeHead(status); response.end(status === 204 ? undefined : JSON.stringify(value)); };
    if (path === '/graphql') return send(broken ? { errors: ['down'] } : { data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: Array(open).fill({ isResolved: false }) } } } } });
    if (request.method !== 'GET') {
      writes.push([request.method, path, JSON.parse(body)]);
      return send({}, path.endsWith('/dispatches') ? 204 : 200);
    }
    if (path === '') return send({ default_branch: 'main' });
    if (path === '/pulls') return send([pull(7), pull(8)]);
    if (path.endsWith('/check-runs')) return send({ check_runs: [{ name: 'check', status: 'completed', conclusion: 'success' }, { name: 'gate', status: 'in_progress', conclusion: null }] });
    if (path.endsWith('/status')) return send({ statuses: [] });
    if (path.endsWith('/comments')) return send(comments);
    if (path.endsWith('/reviews')) return send([]);
    if (path.endsWith('/files')) return send(files);
    return send({}, 404);
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const child = spawn(process.execPath, [fileURLToPath(new URL('../gate.mjs', import.meta.url))], {
    env: {
      GITHUB_REPOSITORY: 'me/app', GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, INPUT_TOKEN: 'test', INPUT_REVIEWER: BOT,
      'INPUT_REQUIRED-CHECK': 'check', 'INPUT_MAX-ROUNDS': '5', 'INPUT_AFTER-MERGE': 'ci.yml', INPUT_JOB: 'gate',
    },
  });
  const [code] = await once(child, 'exit');
  server.close();
  return { code, writes };
}

test('merges one pull request at the reviewed commit, then starts CI', async () => {
  const { code, writes } = await run();
  assert.equal(code, 0);
  assert.deepEqual(writes, [
    ['PUT', '/pulls/7/merge', { sha: SHA, merge_method: 'squash' }],
    ['POST', '/actions/workflows/ci.yml/dispatches', { ref: 'main' }],
  ]);
});
test('writes nothing while a conversation is open', async () => assert.deepEqual((await run({ open: 1 })).writes, []));
test('asks once about protected files', async () => {
  const first = await run({ files: [{ filename: 'docs/x.md', previous_filename: '.github/workflows/ci.yml' }] });
  assert.deepEqual(first.writes.map((w) => w[1]), ['/issues/7/comments', '/issues/8/comments']);
});
test('fails without merging when GitHub cannot be read', async () => {
  const { code, writes } = await run({ broken: true });
  assert.notEqual(code, 0);
  assert.deepEqual(writes, []);
});
