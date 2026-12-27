/** Stands in for npx in tests. FAKE_NPX holds the answer for each command of the Mintlify tool, { code, out, err }, and `seen`, a file that gets how it was called. */
import { appendFileSync } from 'node:fs';

const plan = JSON.parse(process.env.FAKE_NPX);
const [yes, spec, line, node, launcher, ...args] = process.argv.slice(2);
if (plan.seen) appendFileSync(plan.seen, `${JSON.stringify({ npx: [yes, spec, line, node, launcher], args, cwd: process.cwd(), site: process.env.MINT_SITE, before: process.env.npm_config_before, secrets: Object.keys(process.env).filter((name) => /^AW_TEST_/.test(name)) })}\n`);
const fine = { validate: { out: '{"passed":true,"summary":{"errors":0,"warnings":0,"byRule":{}},"diagnostics":[],"build":{"ran":true,"passed":true}}\n' }, 'broken-links': { out: 'success no broken links found\n' } };
const { code = 0, out = '', err = '' } = plan[args[0]] ?? fine[args[0]];
process.stdout.write(out);
process.stderr.write(err);
process.exitCode = code;
