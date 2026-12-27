/** What an action shows on the page of its run and hands to later steps. */
import { appendFileSync } from 'node:fs';

const append = (name, text) => { if (process.env[name]) appendFileSync(process.env[name], `${text}\n`); };
/** Text from outside, such as the name of a test, as one line. A line of its own could be a command to the runner. */
export const oneLine = (text, limit = 200) => text.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, limit);
/** The same as code in a table. */
export const quoted = (text) => `\`${oneLine(text).replaceAll('`', '\'').replaceAll('|', '\\|')}\``;

/** Adds lines to the summary of the run. */
export const show = (...lines) => append('GITHUB_STEP_SUMMARY', lines.flat().join('\n'));
export const setOutput = (name, value) => append('GITHUB_OUTPUT', `${name}=${oneLine(String(value))}`);
/** Marks the job as failed and says why in one line. */
export function fail(reason) {
  console.log(`::error::${oneLine(reason, 1_000).replaceAll('%', '%25')}`);
  process.exitCode = 1;
}

/** The page of this run. */
export const page = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
