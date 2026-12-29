/** The test reports that earlier jobs of a run left. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJUnit } from '../scripts/junit.mjs';

/**
 * Reads the reports below a folder.
 * @returns {{ tests: object[], files: string[], problems: { file: string | null, text: string }[] }} every test, the `files` that were read to their end, and
 *   what is wrong with the others. `file` is null when there is no report at all
 */
export function readReports(folder) {
  const found = existsSync(folder) ? readdirSync(folder, { recursive: true }).filter((name) => name.endsWith('.xml')).sort() : [];
  const files = [];
  const problems = found.length ? [] : [{ file: null, text: 'There is no test report. The job that runs the tests has to upload its JUnit report under the name "junit".' }];
  const tests = found.flatMap((name) => {
    const file = name.replaceAll('\\', '/');
    try {
      const read = readJUnit(readFileSync(join(folder, name), 'utf8'));
      files.push(file);
      return read;
    } catch (error) {
      problems.push({ file, text: `${file} could not be read: ${error.message}` });
      return [];
    }
  });
  return { tests, files, problems };
}

/** The results of the jobs an action waited for, from toJSON(needs). */
export const resultsOf = (needs) => Object.fromEntries(Object.entries(JSON.parse(needs || '{}')).map(([name, { result }]) => [name, result]));
