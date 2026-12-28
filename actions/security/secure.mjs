/** Scans the checked-out repository, shows what was found and fails the job when something blocks. */
import { readFileSync } from 'node:fs';
import { LEVELS } from '../../scripts/config.mjs';
import { scan } from '../../scripts/scan.mjs';
import { api, input, readSettings, repository } from '../hub.mjs';
import { fail, quoted, setOutput, show } from '../output.mjs';

const NAMES = { low: 'düşük', medium: 'orta', high: 'yüksek', critical: 'kritik' };

export async function secure(tools) {
  const { pull_request: pull } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const { default_branch: branch } = await api(`repos/${repository}`);
  const blockAt = (await readSettings(branch))?.security.blockAt ?? input('block-at');
  if (!LEVELS.includes(blockAt)) throw new Error(`"block-at" şunlardan biri olmalı: ${LEVELS.join(', ')}`);
  const { findings, leaks, problems } = await scan({ tools, root: process.cwd(), blockAt, range: pull ? `${pull.base.sha}..${pull.head.sha}` : null });

  const blocking = findings.filter(({ blocks }) => blocks);
  const result = problems.length ? 'tamamlanamadı' : blocking.length || leaks.length ? 'engelleyen bulgu var' : 'temiz';
  const row = ({ id, package: name, version, source, dev, level, fixed, blocks }) => `| ${quoted(`${name} ${version}`)}${dev ? ' (geliştirme)' : ''} | ${NAMES[level] ?? 'bilinmiyor'} | ${blocks ? 'evet' : 'hayır'} | ${quoted(id)} | ${fixed ? quoted(fixed) : 'yok'} | ${quoted(source)} |`;
  show(
    `## Güvenlik taraması: ${result}`, '',
    `Gizli bilgi için ${pull ? 'PR\'ın commit\'leri' : 'deponun bugünkü dosyaları'}, bağımlılıklar için kilit dosyaları tarandı. ${NAMES[blockAt][0].toLocaleUpperCase('tr')}${NAMES[blockAt].slice(1)} ve üstü düzey engeller, düzeyi bilinmeyen de.`,
    problems.length ? ['', ...problems.map((problem) => `- ${quoted(problem)}`)] : [],
    findings.length ? ['', '| Paket | Düzey | Engelliyor | Kayıt | Düzeltilen sürüm | Dosya |', '|---|---|---|---|---|---|', ...findings.map(row)] : [],
    leaks.length ? ['', '| Gizli bilgi | Kural | Commit |', '|---|---|---|', ...leaks.map(({ file, line, rule, commit }) => `| ${quoted(`${file}:${line}`)} | ${quoted(rule)} | ${commit?.slice(0, 7) ?? ''} |`), '', 'Depoya giren bir anahtar artık gizli değildir. Önce servisinde iptal et, sonra dosyadan çıkar.'] : [],
  );
  setOutput('result', result === 'temiz' ? 'passed' : 'failed');
  console.log(`Güvenlik taraması: ${result}`);
  const reasons = [...problems, ...blocking.map(({ id, package: name, version, level }) => `${name} ${version}: ${id}, düzey ${NAMES[level] ?? 'bilinmiyor'}.`), ...leaks.map(({ file, line, rule }) => `Gizli bilgi: ${file}:${line} (${rule}).`)];
  if (reasons.length) fail(reasons.join(' '));
}
