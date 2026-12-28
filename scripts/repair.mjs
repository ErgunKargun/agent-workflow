/** What can be done about a work item after its merge, when something turned out to be wrong or missing. */
import { runsOf, TESTS } from './after.mjs';
import { approvedWork, openWork, slug, startOn } from './flow.mjs';
import { all, api, hubOf, placeOf, unlessMissing } from './github.mjs';
import { DEBT, DEFECT } from './labels.mjs';
import { linkOf, owed } from './record.mjs';
import { alone } from './runs.mjs';
import { pullOf } from './work.mjs';

/**
 * Opens a new branch for an item that is merged, to put right what an open issue is about. The approvals still hold, because what is expected has not changed.
 * @param issue the number of an issue with the label "defect" or "docs-debt" that names the item
 * @returns the name of the branch
 */
export const fix = alone(async (project, number, issue, wanted) => {
  const work = await approvedWork(project, number);
  const { branch, fixes } = work.record.state;
  const pull = await pullOf(project, work);
  // An interrupted try left the branch in the record.
  if (fixes?.number === issue && pull?.state !== 'merged') return startOn(project, work, wanted);
  if (pull?.state !== 'merged') throw new Error(`#${number} işinin PR'ı henüz birleşmedi. Hatayı ${branch ? `${branch} dalında` : 'o dalda'} düzelt.`);
  const { path, options } = placeOf(project);
  const found = await unlessMissing(api('GET', `${path}/issues/${issue}`, {}, options));
  const label = [DEFECT, DEBT].map(({ name }) => name).find((name) => found?.labels.some((other) => other.name === name));
  if (!label || found.state !== 'open' || linkOf(found.body) !== number) throw new Error(`#${issue}, #${number} işine ait açık bir hata veya doküman kaydı değil.`);
  const name = slug(work.title);
  return startOn(project, work, wanted ?? `${label === DEFECT.name ? 'fix' : 'docs'}/${issue}${name && `-${name}`}`, { number: issue, label, since: Date.now(), pull: pull.number });
});

/**
 * Opens an issue that holds up the release, or finds the open one.
 * @param isSame whether an open issue about the item is the one that would be opened
 */
async function hold(project, number, label, { title, text, isSame }) {
  const { path, options } = placeOf(project);
  const known = (await all(`${path}/issues`, { state: 'open', labels: label.name }, options)).find((issue) => linkOf(issue.body) === number && isSame(issue));
  if (known) return { number: known.number, url: known.html_url, found: true };
  if (!await unlessMissing(api('GET', `${path}/labels/${label.name}`, {}, options))) await api('POST', `${path}/labels`, label, options);
  const issue = await api('POST', `${path}/issues`, { title, body: `Work item: #${number}\n\n${text}\n\nBu kayıt açıkken sürüm çıkmaz.\n`, labels: [label.name] }, options);
  // GitHub leaves a label out without a word when the user may not set it.
  if (!issue.labels.some(({ name }) => name === label.name)) throw new Error(`Kayıt açıldı ama "${label.name}" etiketi konamadı, etiketsiz kayıt sürümü durdurmaz. Etiketi elle ekle: ${issue.html_url}`);
  return { number: issue.number, url: issue.html_url, found: false };
}

/** Writes down that the documentation of an item is missing. It does not hold up the merge. */
export async function owe(project, number, reason) {
  const { title } = await openWork(project, number);
  return hold(project, number, DEBT, {
    title: `Eksik doküman: ${title}`, isSame: (issue) => owed([issue], placeOf(project).owner).includes(number),
    text: `#${number} için istenen doküman yazılmadı: ${reason}\n\nNeyin yazılacağı işin tasarımındaki "Doküman etkisi" başlığındadır.`,
  });
}

/** Writes down what somebody has found in an item that is merged. What a test finds, the workflow after the merge writes down by itself. */
export async function complain(project, number, title, text) {
  const work = await openWork(project, number);
  if (!work.record.state.fixes && (await pullOf(project, work))?.state !== 'merged') throw new Error(`#${number} henüz birleşmedi. Bulunan sorun aynı dalda düzeltilir, ayrı kayıt gerekmez.`);
  return hold(project, number, DEFECT, { title, text, isSame: (issue) => issue.title === title });
}

/** Starts the tests on the default branch again, for example after a service was away. They cover every item that is merged. */
export async function test(project) {
  const { path, options } = placeOf(project);
  const runs = await runsOf(hubOf(project), TESTS, { branch: project.defaultBranch });
  if (!runs) throw new Error(`Projede ${TESTS} yok: aw init`);
  const running = runs.find(({ status }) => status !== 'completed');
  if (running) throw new Error(`Testler zaten çalışıyor: ${running.html_url}`);
  const run = await api('POST', `${path}/actions/workflows/${TESTS}/dispatches`, { ref: project.defaultBranch, return_run_details: true }, options);
  return run?.html_url;
}
