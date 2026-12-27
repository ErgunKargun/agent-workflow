/** The test reports that earlier jobs of a run left. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJUnit } from '../scripts/junit.mjs';

/** @returns every test of the reports below a folder, and `problems` with the reports themselves */
export function readReports(folder) {
  const files = existsSync(folder) ? readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.xml')).sort() : [];
  const problems = files.length ? [] : ['Test raporu yok. Testleri çalıştıran iş, JUnit raporunu "junit" adıyla yüklemeli.'];
  const tests = files.flatMap((name) => {
    try {
      return readJUnit(readFileSync(join(folder, name), 'utf8'));
    } catch (error) {
      problems.push(`${name} okunamadı: ${error.message}`);
      return [];
    }
  });
  return { tests, problems };
}

/** The results of the jobs an action waited for, from toJSON(needs). */
export const resultsOf = (needs) => Object.fromEntries(Object.entries(JSON.parse(needs || '{}')).map(([name, { result }]) => [name, result]));
