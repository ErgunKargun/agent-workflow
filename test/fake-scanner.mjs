/** Stands in for a scanner. FAKE_SCANNER holds for each one { code, err, out, seen }: `out` is its report as text, `seen` a file that gets its arguments. */
import { writeFileSync } from 'node:fs';

const [name, ...args] = process.argv.slice(2);
const { code = 0, err = '', out = null, seen } = JSON.parse(process.env.FAKE_SCANNER)[name];
if (seen) writeFileSync(seen, JSON.stringify(args));
if (out !== null) writeFileSync(args[args.findIndex((arg) => ['--output-file', '--report-path'].includes(arg)) + 1], out);
process.stderr.write(err);
process.exitCode = code;
