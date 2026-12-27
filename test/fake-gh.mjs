/** Stands in for the GitHub command in tests. FAKE_GH holds { log, pulls, refuse }; `refuse` is part of a request, and every write is added to the file `log`. */
import { appendFileSync, readFileSync } from 'node:fs';

const plan = JSON.parse(process.env.FAKE_GH);
const [, , , , method, path] = process.argv; // gh api --method <method> <path>
if (plan.refuse && `${method} ${path}`.includes(plan.refuse)) {
  console.error('gh: Not Found (HTTP 404)');
  process.exit(1);
}
if (method === 'GET') console.log(JSON.stringify(path.includes('/pulls') ? plan.pulls ?? [] : { ok: true }));
else {
  appendFileSync(plan.log, `${JSON.stringify({ method, path, body: JSON.parse(readFileSync(0, 'utf8')) })}\n`);
  console.log(JSON.stringify({ number: 7, html_url: 'https://github.com/o/r/pull/7' }));
}
