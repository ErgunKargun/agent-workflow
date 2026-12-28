# 4. adım: kapı, testler, güvenlik ve yayın

> Uygulama: `superpowers:executing-plans` ile, görev görev. Kutular ilerlemeyi gösterir.

**Amaç:** Onaylı olmayan veya kabul kriteri testle kanıtlanmayan iş birleşmesin. Birleştikten sonra bozulan şey kayda geçsin ve düzelmeden sürüm çıkmasın.

**Yaklaşım:** Kurallar saf fonksiyonlardır; `aw` ile GitHub Actions aynı fonksiyonları kullanır. Actions tarafı dört küçük action'dır: kapı, `acceptance`, `security`, `post-merge` ve `release`. Projeler bunları `v1` etiketiyle çağırır.

**Kullanılanlar:** 2. ve 3. adımın modülleri, OSV-Scanner 2.8.1, gitleaks 8.30.1, CodeQL.

**Tasarım:** [design.md](../design.md), bölüm 7, 8, 9 ve 12; senaryo 6, 7, 8 ve 15.

## Denenerek doğrulananlar

- Node, Vitest ve Playwright JUnit raporu üretiyor. Node iç içe testte üst testi `testsuite` olarak yazıyor ve üst testin kendi hatasını raporda göstermiyor; komut yine de 1 ile bitiyor. Bu yüzden `acceptance` tek başına yetmez, `check` de aranır.
- gitleaks geçersiz bir commit aralığında "no leaks found" yazıp 0 ile bitiyor. Aralık önceden denetlenmeli, hata satırı da başarısızlık sayılmalı.
- OSV-Scanner ağa ulaşamayınca boş sonuç dosyası yazıyor ve 127 ile bitiyor. Bozuk bir kilit dosyasını, başka bulgu varsa yalnızca hata satırında bildiriyor.
- OSV'deki npm kayıtlarının yaklaşık 750'sinde puan yok, düzey yalnızca `database_specific.severity` alanında. Kötü niyetli paket kayıtlarında (`MAL-`) hiçbiri yok.
- İş akışı başlatma isteği (`dispatches`) bulut oturumundan GitHub'a ulaşıyor. Ortam ayarları (`environments`) buluttan okunamıyor.
- `GITHUB_TOKEN` ile yapılan birleştirme `push` iş akışını başlatmıyor, `workflow_dispatch` başlatıyor.

## Genel kısıtlar

- 2. ve 3. adımın kısıtları geçerlidir.
- `.agentic/config.json` olmayan projede kapı bugünkü gibi çalışır. Tek fark korunan dosyalardır: `.claude/`, `.agentic/config.json` ve tarayıcıların istisna dosyaları (`.gitleaks.toml`, `.gitleaksignore`, `osv-scanner.toml`).
- Actions tarafı ayarı varsayılan daldan okur. Ayar hatalıysa kapı hiçbir şey birleştirmez.
- İndirilen tarayıcı, sürümü ve SHA-256 değeriyle sabittir; uymayan dosya çalıştırılmaz.
- Bulunan gizli bilginin kendisi günlüğe, özete veya Issue'ya yazılmaz.
- Birleştirme, sürüm ve production kendiliğinden yinelenmez.

## Gözden kaçabilecek durumlar

1. PR açıklaması başka bir işi gösterebilir. İşin kaydındaki dal ile PR'ın dalı aynı değilse kapı beklemeli. (Görev 1)
2. `AC-12-1` testi yokken `AC-12-10` testi geçebilir. Kriter karşılanmış sayılmamalı. (Görev 2)
3. Test adında XML işareti, hata metninde test gibi görünen bir satır olabilir. Rapor yanlış okunmamalı. (Görev 2)
4. Tarayıcı çalışamadığı hâlde temiz görünebilir. Denetim başarısız olmalı. (Görev 3)
5. Aynı hata iki çalışmada görülebilir. İkinci Issue açılmamalı. (Görev 4)
6. Kart açıkken `master` ilerleyebilir. Eski commit için verilen onay yeni commit'i yayınlamamalı. (Görev 5)
7. `production` ortamı hiç kurulmamışsa GitHub onu korumasız oluşturur. Yayın o durumda başlamamalı. (Görev 5)

## Görev 1: ayarlar ve kapı

**Dosyalar:** `defaults.json`, `scripts/config.mjs`, `scripts/project.mjs`, `scripts/record.mjs`, `decide.mjs`, `gate.mjs`, `actions/hub.mjs`, `action.yml`; testleri

**Arayüz:**

- Yeni ayarlar ve varsayılanları: `checks: ["check", "security", "acceptance"]`, `security.blockAt: "high"`, `release.enabled: true`, `release.production: false`, `release.rollback: "docs/rollback.md"`. Bunlar yalnızca projenin tamamı için yazılır, `local` ve `cloud` bölümüne yazılamaz.
- `project.rules`: geçici ayarlar olmadan ayar. Aşama hesabı bunu kullanır, çünkü GitHub'daki iş akışları geçici ayarı bilmez.
- `linkOf(text) → number | null`: metindeki ilk `Work item: #12` satırı.
- `toWork(issue, owner)`: `work.mjs`'ten `record.mjs`'e taşınır, iki taraf da kullanır.
- `itemProblem({ item, branch, files }, documentation) → { code, reason } | null`: kodlar `none`, `other`, `unreadable`, `closed`, `blocked`, `branch`, `unapproved`, `documents`, `docs`. `item`: `{ number, known, open, record, documents: { requirements, design }, debt }`. Aşama hesabı da aynı fonksiyonu kullanır.
- `missingRoles({ number, record, debt }) → string[]`: onaylanan belgelerin bugünkü sürümüyle bitmemiş roller. Aşama hesabı da kapı da bunu kullanır.
- `rolesProblem({ item }) → { code: 'roles', reason } | null`: eksik rol varsa kapı bekler.
- `decide(pr, { reviewer, checks, maxRounds, documentation })`: `pr.item` tanımsızsa iş koşulu aranmaz. `none` ve `other` için `ask`, diğerleri için `wait`.
- `actions/hub.mjs`: `api`, `all`, `input`, `fileAt(path, ref)`, `readSettings(branch) → config | null`.

- [x] Testler: `a project without settings is judged as before`, `every check the settings name has to pass`, `a pull request without a work item goes to a person`, `a work item without a valid approval waits`, `another text on the branch than the approved one waits`, `a pull request of another branch than the item's waits`, `documentation the design asks for has to be there or be owed`, `waits for every role that has not worked with the approved documents`, `settings that cannot be read merge nothing`, `the settings of the workflows cannot differ by environment`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 2: `acceptance`

**Dosyalar:** `scripts/junit.mjs`, `scripts/criteria.mjs`, `scripts/documents.mjs`, `actions/acceptance/`, `actions/reports.mjs`, `actions/output.mjs`; testleri

**Arayüz:**

- `readJUnit(text) → { name, suites, result }[]`: `result` `passed`, `failed` veya `skipped`. Bozuk raporda hata verir.
- `readRequirements(...)` ayrıca `criteria: { id, requirements, marks }[]` döndürür.
- `judge(criteria, tests, mark) → { id, requirements, marks, result, tests }[]`: `result` `passed`, `failed`, `skipped`, `missing`, `manual` veya `later`. Bir testin adında veya üst başlıklarında kriterin numarası geçiyorsa test o kriterindir. Adında `-` yazılamayan diller için `AC_12_1` da sayılır.
- `verification.json`: `{ version: 1, repository, commit, pull, workItem, run, result, problems, criteria, checks }`. `result` `passed`, `failed` veya `not-applicable`.

**Kurallar**

- `[test]` işaretli her kriterin geçen bir testi olmalı, başarısız testi olmamalı.
- İş kaydı olmayan PR'da sonuç `not-applicable` olur ve denetim geçer. Kaydı okunamayan, onaysız, kapalı veya başka dala ait işte denetim başarısız olur.

- [x] Testler: `reads the reports of Node, Vitest and Playwright`, `a report that is cut off is an error`, `text that looks like a test is none`, `a criterion needs a test of its own number`, `one failed test is enough to fail a criterion`, `a criterion that nobody tests is missing`, `writes the report and fails the job when a criterion is open`, `does not apply without a work item`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 3: `security`

**Dosyalar:** `scripts/scan.mjs`, `actions/security/`; testleri

**Arayüz:**

- `readOsv(report, blockAt) → { id, package, version, source, level, fixed, blocks }[]`: düzey puandan, yoksa `database_specific.severity` alanından gelir. İkisi de yoksa engeller.
- `readLeaks(report) → { file, line, rule, commit }[]`: her bulgu engeller.
- `scan({ tools, root, range, blockAt }) → { findings, leaks, problems }`: `problems` tarayıcının kendisinin çalışamadığı durumlardır ve denetimi başarısız yapar.
- `actions/security/tools.json`: Linux x64 ve arm64 için adres ve SHA-256.

**Kurallar**

- `.gitignore`'a yazılmış ama depoda duran kilit dosyası da taranır. Birleştirme commit'inde elle eklenen satır ve Git'in ikili saydığı dosya da gizli bilgi için okunur. Üçü de gerçek araçlarla denendi; ek seçenek olmadan gözden kaçıyorlardı.
- PR'da yalnızca PR'ın commit'leri, diğer durumlarda dosyaların bugünkü hâli gizli bilgi için taranır. Satır içi `gitleaks:allow` sayılmaz.
- CodeQL proje şablonunda ayrı iştir ve yalnızca public depoda çalışır.

- [x] Testler: `a finding at or above the limit blocks`, `a finding without any level blocks`, `a scanner that did not finish is a problem, not a clean result`, `an unknown range of commits is a problem`, `a secret is never repeated`, `a download with another content is not run`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 4: birleştirmeden sonra

**Dosyalar:** `scripts/defect.mjs`, `scripts/after.mjs`, `scripts/repair.mjs`, `scripts/stage.mjs`, `scripts/work.mjs`, `scripts/flow.mjs`, `scripts/items.mjs`, `actions/post-merge/`; testleri

**Arayüz:**

- `failuresOf({ jobs, reported, tests, problems, criteria }) → { name, criterion, item? }[]`
- `compare(failures, issues) → { fresh, known, gone }`: yeni hatalar, hatası süren kayıtlar, hatası kalmayan kayıtlar.
- `report(failures, { item, pull, commit, run, criteria }) → { title, body }`
- `readAfter(project, number, pull) → { tests: { state, url }, defects, debts, others }`
- Kayıtta yeni alan: `fixes: { number, label, since, pull, head }`. Birleşmiş işin sonraki dalını gösterir.
- `aw test <no>`, `aw fix <no> <kayıt> [dal]`, `aw debt <no> <neden>`, `aw defect <no> <başlık>`.

**Kurallar**

- `post-merge` `master`'da çalışır. Başarısız test, başarısız iş ve testi olmayan `[post-merge]` kriteri, iş başına tek bir `defect` kaydına yazılır.
- Kaydı, hatanın giderildiğini gören çalışma kapatır: aynı test geçmiş, aynı iş başarılı olmuş veya aynı rapor okunmuş olmalı. Hatanın artık çıkmaması yetmez, çünkü testi atlanmış veya kaldırılmış olabilir. Bunu yalnızca `master`'ın son commit'indeki, testleri sonuna kadar çalışmış bir çalışma yapabilir. PR'a `Fixes #15` yazılmaz, çünkü GitHub kaydı testlerden önce kapatırdı.
- Eksik dokümanı ve elle bulunan hatayı hiçbir test göstermez. O kaydı, onu gideren PR'ın birleşmesi kapatır.
- `aw fix` yeni bir onay istemez. Dal güncel `master`'dan açılır, PR'a `Düzelttiği kayıt: #15` satırı eklenir ve rollerin eski çalışmaları sayılmaz.
- Düzeltme sürerken işin `[post-merge]` kriterleri aranmaya devam eder.
- `aw done` yalnızca aşama COMPLETED iken çalışır.

- [x] Testler: `a failure that is on record is not reported again`, `a record stays open when its test was skipped, renamed or taken out`, `a run proves only what it has seen in order`, `a job that failed without a test is a failure too`, `a criterion for after the merge needs its test there`, `the stage follows the tests after the merge`, `a defect leads to a new branch without a new approval`, `a debt of documentation needs only the documentation role`, `an item with an open step cannot be closed`, `a criterion stays due while its correction is under way`, `what the user finds after the merge becomes a record like any other`, `a session with one branch uses it again after the merge`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 5: elle kontrol ve sürüm

**Dosyalar:** `scripts/cards.mjs`, `scripts/approval.mjs`, `scripts/release.mjs`, `scripts/after.mjs`, `scripts/stage.mjs`, `scripts/flow.mjs`, `scripts/hook.mjs`, `scripts/policy.mjs`, `actions/release/`; testleri

**Arayüz:**

- `cards.mjs`: bütün kartların ortak yolu. Her tür dört işlev verir: `prepare`, `show`, `approve`, `decline`. Türler: `requirements`, `design`, `small`, `manual`, `release`.
- `aw card <no> manual`: `[elle]` işaretli kriterleri kartta sorar. Onay, gereksinim metninin parmak izi ve birleşen commit ile kayda yazılır.
- `aw release`: sürümün içindeki işleri, engelleri ve önerilen numarayı gösterir. `aw release 1.4.0`: kartı hazırlar.
- `hubOf(project)` ve `actions/hub.mjs` içindeki `hub`: aynı biçimde `{ owner, get, all }`. Sürüm ve birleştirme sonrası kodu böylece oturumda da iş akışında da çalışır.
- `readRelease(hub, branch) → { commit, last, records, tests, items, unreadable, security }`, `releaseProblems(facts, { version, commit }, settings) → string[]`: `aw`, kanca ve action aynı fonksiyonları kullanır.
- `productionProblems({ owner, isPrivate, environment, rollback }, settings) → string[]`: yalnızca action.
- `notesOf(changelog, version) → string | null`: `CHANGELOG.md` içindeki sürüm bölümü, yoksa "Unreleased" veya "Yayınlanmadı" bölümü. GitHub'ın PR listesi her durumda eklenir.
- Rol kaydında yeni alan `commit`: rolün başlarken gördüğü, üstünde başka değişiklik olmayan commit.
- `aw resume <no>` birleşmiş işte varsayılan dalın son hâline geçer. Orada yalnızca yazma yetkisi olmayan roller başlar.
- `aw test` numara almaz, testler her zaman varsayılan dalın son commit'inde çalışır.
- `release` action girdisi: `version`, `commit`. Çıktısı: `tag`, `production`.

**Kurallar**

- Kart onaylanınca kanca `release.yml` iş akışını sürüm ve commit ile başlatır. Başka bir yol kancada kapalıdır.
- Commit, `master`'ın son commit'i olmalı, `post-merge` onda geçmeli, açık `defect` ve `docs-debt` olmamalı, security rolü o commit'e bakmış olmalı, elle bakılacak kriter kalmamalı.
- Kart açılırken, onaylanırken ve iş akışında koşullar yeniden okunur.
- İş akışını yalnızca deponun sahibi, yalnızca varsayılan daldan başlatabilir. Var olan sürüm yeniden çıkarılmaz, etiket taşınmaz.
- Production için depo public olmalı, `production` ortamında onaylayan biri bulunmalı ve yönetici korumayı atlayamamalı, geri alma dokümanı depoda olmalı. Biri eksikse sürüm de çıkmaz.
- `chore` ve `docs` türündeki iş sürüm beklemez.

- [x] Testler: `a release needs the newest commit, its tests and no open defect`, `an answer for an older commit releases nothing`, `only the card starts the release`, `a release that exists is not made again`, `production needs a protected environment and a written way back`, `the notes come from the changelog`, `criteria checked by hand need the user's word`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 6: kurulum ve metinler

**Dosyalar:** `templates/` (`ci.yml`, `post-merge.yml`, `release.yml`, `dependabot.yml`, `pull_request_template.md`, `review-gate.yml`, `AGENTS.review.md`), `scripts/workflows.mjs`, `scripts/init.mjs`, `scripts/doctor.mjs`, `scripts/aw.mjs`, `actions/release/` (çıktı `rollback`), `skills/setup/`, `skills/release/`, `roles/`, `README.md`, `design.md`, `.github/workflows/ci.yml`; testleri

**Arayüz:**

- `readWorkflows(root, commit?) → { [ad]: metin }`: çalışma kopyasının veya bir commit'in iş akışları.
- `workflowProblems(files, { checks, release }) → string[]`: `aw init` çalışma kopyası için, `aw doctor` varsayılan dal için aynı denetimi kullanır.
- `rulesetFor(checks)`, `ruleProblems(rules, checks) → string[]`.

**Kurallar**

- `aw init` eksik iş akışlarını ekler, var olanı değiştirmez ve neyin eksik kaldığını yazar. Kapı veya `check` işi başka adlı bir dosyadaysa ikincisi eklenmez.
- `aw ruleset`: `master` kural setini projenin `checks` ayarıyla yazdırır.
- `aw doctor`: varsayılan daldaki iş akışlarını, `junit` çıktısını, etkin kural setini ve CodeQL'i denetler. GitHub'ın planı veya anahtar izin vermiyorsa hata saymaz, nedenini yazar.
- Zorunlu bir iş yalnızca PR'da çalışan bir iş akışındaysa sayılır.
- Bu deponun CI'ında `security` ve `acceptance` işleri kendi action'larıyla çalışır.
- CodeQL için ayrı iş akışı yazılmaz, GitHub'ın hazır kurulumu kullanılır: projenin dillerini kendisi bulur, derleme adımı ve action güncellemesi istemez.

- [x] Testler: `init adds the workflows and keeps the project's own`, `the rule on the default branch waits for every check and nobody can bypass it`, `names what keeps the workflows of a project from working together`, `doctor names what is missing on GitHub`, `every third-party action is pinned to a full commit` (action dosyalarını da kapsar).
- [x] Yazılır, testler geçer, commit edilir.

## Görev 7: kanıt

- [ ] Actions'ta: bu deponun PR'ında dört iş gerçek çalıştırıcıda geçer.
- [ ] Deneme deposunda senaryo 8: onaylı ve testli PR kendiliğinden birleşir, `post-merge` başlar.
- [ ] Deneme deposunda senaryo 6: Codex bulgusu düzelir, denetimler yeniden çalışır.
- [ ] Deneme deposunda senaryo 7: bozulan test `defect` kaydı açar, `aw fix` ile düzelir, ikinci kayıt açılmaz.
- [ ] Deneme deposunda senaryo 15: açığı bilinen bir paket birleştirmeyi durdurur.
- [ ] Deneme deposunda sürüm: kart, etiket ve GitHub sürümü; korumasız `production` ortamında durma.
