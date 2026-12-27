import { secure } from './secure.mjs';
import { fetchScanners } from './tools.mjs';

await secure(await fetchScanners());
