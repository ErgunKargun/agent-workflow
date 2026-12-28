/**
 * Runs the Mintlify tool, which npx has just fetched, in the folder of the site.
 * npx itself is started here and not in the project: it obeys an .npmrc it finds there, which may name any program.
 */
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { find } from './run.mjs';

const tool = join(dirname(find('mint')), '..', 'mint', 'index.js');
process.chdir(process.env.MINT_SITE);
await import(pathToFileURL(tool));
