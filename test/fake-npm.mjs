/** Stands in for npm in tests. FAKE_NPM holds the answer for each command, such as { "run build": { code, out, err, meanwhile } }, and `seen`, a file that gets how it was called.
 * `meanwhile` holds what else happens on this computer while the command runs: scripts as { args, input }. What they print goes to `seen` too. */
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const plan = JSON.parse(process.env.FAKE_NPM);
const command = process.argv.slice(2).join(' ');
if (plan.seen) appendFileSync(plan.seen, `${JSON.stringify({ command, cwd: process.cwd(), ci: process.env.CI, secrets: Object.keys(process.env).filter((name) => /^AW_TEST_/.test(name)) })}\n`);
const { code = 0, out = '', err = '', meanwhile = [] } = plan[command] ?? {};
for (const { args, input = '' } of meanwhile) {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { input, encoding: 'utf8' });
  appendFileSync(plan.seen, `${JSON.stringify({ status, text: stdout + stderr })}\n`);
}
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = code;
