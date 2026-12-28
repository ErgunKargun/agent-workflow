# 5. adım: beceriler, doküman, portföy ve refactor

> Uygulama: `superpowers:executing-plans` ile, görev görev. Kutular ilerlemeyi gösterir.

**Amaç:** Roller incelenmiş becerileri kullansın. Doküman denetlenmeden commit edilmesin. Çıkan sürüm portföyde görünsün. Refactor yalnızca sen açınca, istersen zamanlanmış çalışsın.

**Yaklaşım:** Üçüncü taraf hiçbir şey kendi sürümünü seçemez: beceriler commit'e, Mintlify aracı sürüme ve tarihe sabitlenir. Portföy ve refactor var olan parçaları kullanır (Issue kaydı, geçici kopya, PR); yeni bir durum dosyası yoktur.

**Kullanılanlar:** 2-4. adımın modülleri, `mint` 4.3.202, claude.ai'nin zamanlanmış görevleri.

**Tasarım:** [design.md](../design.md), bölüm 10 ve 11; senaryo 9, 10, 11 ve 12.

## Denenerek doğrulananlar

- Marketplace'teki `git-subdir` kaydı `sha` ile yalnızca o commit'teki beceri klasörünü kuruyor; kanca gelmiyor. Kurulu sürümün adı commit'in ilk 12 hanesiyle başlıyor.
- Bir eklentinin `dependencies` listesindeki eklenti kurulamazsa eklentinin kendisi de yüklenmiyor. Beceriler bu yüzden bağımlılık yapılmaz, yoksa kancalar da kaybolurdu.
- `security-audit` becerisinin tek değişiklik incelemesi çalışıyor: yalnızca `git` okuyor, ağa çıkmıyor, depoya yazmıyor. Tam denetimi alt ajan başlattığı için rollere uygun değil.
- `impeccable` ilk adımında derlenmiş bir programı indirip çalıştırıyor. Bu program incelenemedi. Beceri, program çalışmadığında izlenecek yolu kendisi yazıyor.
- `mint` hesap olmadan çalışıyor. `npm_config_before` ile alt bağımlılıkları da belli bir güne sabitleniyor (124 paket, ilk çalışma 10 saniye, sonrakiler 2 saniye).
- `mint validate` bozuk sayfayı ve ayarı buluyor, kırık bağlantıyı bulmuyor. `mint broken-links` kırık bağlantıyı buluyor, `docs.json` okunamıyorsa hiçbir şeye bakmadan 0 ile bitiyor. İkisi birlikte gerekir.
- `npx`, çalıştığı klasördeki `.npmrc` dosyasına uyuyor: `docs/.npmrc` içindeki `script-shell` satırı orada yazan programı çalıştırdı. Documentation rolü `docs/` altına yazabildiği için bu, Codex'in korumalı alanından çıkış olurdu. `npx` bu yüzden eklentinin kendi klasöründe başlatılır; site klasörüne `scripts/mint.mjs` geçer. Aynı dosyayla yeniden denendi, program çalışmadı.
- `mint`'in metin çıktısı ajanlara siteyi yayınlamalarını söylüyor. Yalnızca JSON çıktısı okunur; yayın ve hesap komutları kancada kapatılır.
- Göreli `kurulum.md` bağlantısı hem GitHub'da hem Mintlify'da çalışıyor.
- Bulut oturumu, deponun ayarında yazan marketplace'leri yüklemiyor. Eklentiler claude.ai'de hesaba eklenir.
- Zamanlanmış görevin modeli ve eforu claude.ai'deki sayfasından seçiliyor. Kancanın model kuralı bu yüzden gevşemez.
- Bulut oturumundaki araç görevi depo olmadan kuruyor. Depoyu da görevin sayfasında kullanıcı ekler; beceri bunu söyler.

## Genel kısıtlar

- 2-4. adımın kısıtları geçerlidir.
- İncelenmeyen beceri açılamaz. İnceleme bir commit içindir; yeni commit yeni inceleme ister.
- Denetim çalışamadıysa sonuç "geçti" değildir.
- Portföy sürümü geciktirmez, bozmaz ve geri almaz.
- Özel deponun adı portföye ancak projenin kendi ayarı açıkça isterse gider.
- Gerçek portföy deposunda PR açmadan önce sana sorulur.

## Gözden kaçabilecek durumlar

1. Bir beceri role önerilip kancada reddedilebilir. İkisi aynı listeden gelmeli. (Görev 1)
2. `aw run documentation` başarısız olunca dosyalar kalır. Sonraki denemede önceki dosyalar da commit edilmeli. (Görev 2)
3. `npx` hiç çalışamadığında sayfalar temiz görünmemeli. (Görev 2)
4. Portföy PR'ı açıkken yeni sürüm çıkabilir. İkinci PR açılmamalı, var olan yeni sürüme taşınmalı. (Görev 4)
5. Portföy işindeki coder projenin kendi dosyalarını değiştirebilir. Reddedilmeli, kabuktan yaptıysa sonunda bulunmalı. (Görev 4)
6. Portföy deposu okunamadığında işin aşaması yine görünmeli. (Görev 4)
7. Haftalık çalışma, önceki refactor PR'ı hâlâ açıkken başlayabilir. İkincisi açılmamalı. (Görev 5)
8. Bir rol yazarken aynı kopyadaki ikinci oturum dalı değiştirebilir; rolün commit'leri yanlış dala düşerdi. Dal değişmemeli. (Görev 5)
9. Codex'e geçirilen yazan rol commit edemez. Yazdıkları kaybolmamalı, başkasının dosyası da karışmamalı. (Görev 7)

## Görev 1: beceri kaydı

**Dosyalar:** `skills.json`, `scripts/skills.mjs`, `scripts/config.mjs`, `scripts/agents.mjs`, `scripts/policy.mjs`, `scripts/hook.mjs`, `scripts/claude.mjs`, `scripts/doctor.mjs`, `scripts/aw.mjs`, `actions/hub.mjs`, `.claude-plugin/marketplace.json`, `templates/AGENTS.review.md`; testleri

**Arayüz:**

- `skills.json`: `{ <ad>: { source, path, commit, version, license, enabled, when: { <rol>: <koşul> }, blocked?, marketplace?, review: { date, result, notes } } }`. `result`: `passed`, `limited`, `open` veya `rejected`. Rol atanması `when` içindeki rol adıdır.
- `defaults` (`config.mjs`): `defaults.json` ile becerilerin ilk durumu (`skills.<ad>: true | false`). `resolve` onu kendisi kullanır, kimse ayrıca okumaz.
- `skills` ayarı `local` ve `cloud` bölümüne de yazılabilir. İncelemesi geçmeyen veya kayıtta olmayan ad hatadır.
- `skillsOf(config, role) → { name, when }[]`: rolün açık becerileri. `instructions(role, config)` bunları yazar.
- `skillProblem(config, role, name) → string | null`: kapalı veya role ait olmayan kayıtlı beceriyi reddeder. Kayıtta olmayan beceri için olağan izinler geçerlidir.
- `BLOCKED`: kaydın çalıştırılmasını yasakladığı programlar. Kanca onları `npx`, `npm exec` veya bir kabuk üzerinden de tanır.
- `installedPlugins() → { name, version }[] | null`; `aw skills [ad]`; `aw doctor` içinde "Beceriler" satırı (eksikler not olarak, kurma komutuyla).

- [x] Testler: `every skill that can be switched on is pinned to the commit that was reviewed`, `the marketplace installs exactly the reviewed folders`, `a role learns only of the skills that are on for it`, `a skill is refused for a role it was not given to`, `a program that nobody could review does not run`, `an unreviewed skill cannot be switched on`, `aw skills shows what is on, for whom and whether it is installed`, `doctor names missing skills without calling that a fault`.
- [x] Yazılır, testler geçer, commit edilir. Altı beceri bu marketplace dosyasından gerçek Claude Code ile ayrı bir klasöre kuruldu; sürümleri incelenen commit'ler.

## Görev 2: doküman bağdaştırıcısı

**Dosyalar:** `scripts/pages.mjs`, `scripts/mint.mjs`, `scripts/flow.mjs`, `scripts/aw.mjs`, `scripts/items.mjs`, `scripts/policy.mjs`, `scripts/run.mjs`, `roles/documentation.md`, `roles/orchestrator.md`; `test/pages.test.mjs`, `test/fake-npx.mjs`

**Arayüz:**

- `siteOf(root) → string | null`: köke en yakın Mintlify sitesinin klasörü. Başka araçların `docs.json` dosyaları sayılmaz.
- `pagesOf(root, rules) → string[]`: bir rolün yazabildiği Markdown dosyaları.
- `checkPages(root, paths) → { site, problems }`: site için `mint validate --format json` ve `mint broken-links --check-anchors`, sitenin dışındaki `paths` için kırık göreli bağlantı. Çalışamayan denetim de `problems` içindedir.
- `commitDocs(project, number) → { files, problems }` (`flow.mjs`): rolün yazabildiği, commit edilmemiş dosyaları denetimden geçerse commit eder. Sorun varsa hiçbirini etmez.
- `aw docs`: sayfaları denetler, herkes çalıştırabilir, ayar dosyası istemez. `aw docs 12`: denetler ve commit eder, yalnızca orchestrator. `aw run documentation` sonunda bunu kendisi yapar. `aw pr 12 ready`, denetlenmemiş doküman varsa bunu söyler.
- Documentation rolü commit ve push yapamaz.
- `mint` komutlarından yalnızca `validate`, `broken-links`, `a11y`, `format`, `dev` ve `version` serbesttir.

- [x] Testler: `finds the site wherever the project keeps it`, `a page that is wrong and a link that leads nowhere are both named`, `a check that cannot run does not pass`, `commits only documentation, and only when it is in order`, `files of a failed try are part of the next commit`, `an agent cannot publish the site or use the account`.
- [x] Yazılır, testler geçer, commit edilir. Gerçek araçla küçük sitelerde de denendi: kırık bağlantı, yanlış `docs.json`, temiz site.

## Görev 3: bu deponun dokümanı

**Dosyalar:** `docs/docs.json`, `docs/.mintignore`, `docs/index.md`, `docs/kurulum.md`, `docs/kullanim.md`, `docs/ayarlar.md`, `docs/beceriler.md`, `docs/mimari.md`, `docs/sorun-giderme.md`, `docs/sinirlar.md`, `README.md`, `AGENTS.md`, `.github/workflows/ci.yml`; `test/texts.test.mjs`

- README tanıtım, hızlı başlangıç ve bağlantılardır. Ayrıntı tek yerde, sayfalarda durur.
- `sinirlar.md` bilinen sınırları ve ileride API ajanlarına geçişi anlatır.
- CI'da `docs` işi `aw docs` çalıştırır; `check` onu da bekler.

- [x] Testler: `every command the texts name exists, and the page about using it shows them all`, `the page about the settings names each of them with its default`, `the page about the skills shows the registry as it is`, `the pages name every stage and only messages that exist`, `every page of the site can be reached from its navigation`. Bilerek bozulan on sayfanın onunu da fark ettiler.
- [x] Yazılır, gerçek `mint` denetiminden ve testlerden geçer, commit edilir.

## Görev 4: portföy

**Dosyalar:** `scripts/portfolio.mjs`, `scripts/site.mjs` (sitenin kopyası), `scripts/pulls.mjs` (PR okuma, `flow.mjs` içinden), `scripts/stage.mjs`, `scripts/work.mjs`, `scripts/labels.mjs`, `scripts/config.mjs`, `defaults.json`, `scripts/items.mjs`, `scripts/policy.mjs`, `scripts/hook.mjs`, `scripts/approval.mjs`, `scripts/runs.mjs`, `scripts/doctor.mjs`, `skills/release/SKILL.md`, `skills/setup/SKILL.md`, `roles/orchestrator.md`, `docs/`; testleri

**Arayüz:**

- `portfolio.enabled`, varsayılan `true`, projenin tamamı için. Portföy deposu `<sahip>/<sahip>.github.io`. Özel proje yalnızca kendi ayarında `true` yazıyorsa gösterilir.
- Kayıt: `portfolio` etiketli Issue, ilk satırı `Release: v1.4.0`. Aynı anda en çok bir açık kayıt olur; dalı `portfolio/<depo>-<kayıt no>`, PR'ı o dalınkidir.
- `readPortfolio(project, tag) → { state, record?, pull?, problem? } | null`: `state` `none`, `open`, `review`, `closed`, `unknown` veya `done`.
- `preparePortfolio(project, session)`: kaydı ve geçici kopyayı hazırlar ya da sürdürür. `sendPortfolio(project, session, text)`: dosyaları denetler, commit eder, push ve PR. Kopyadaki hiçbir şeyi çalıştırmaz: `npm` bile oradaki `.npmrc` dosyasının yazdığı programı başlatır. Siteyi o deponun denetimleri derler. Bitene kadar kopya kilitlidir ve orada hiçbir rol başlamaz veya sürmez. Olmazsa nedeni kayda yazar. `skipPortfolio(project, session, reason)`: kaydı ve açık PR'ı kapatır.
- Oturum kaydında `portfolio: <klasör>` varken coder yalnızca o klasöre yazabilir, iş onayı aranmaz ve çalışması işin rollerinden sayılmaz.
- Aşama `PORTFOLIO_UPDATING`, yayından sonra ve `COMPLETED` aşamasından önce.

- [x] Testler: `a release that is out leads to the portfolio, and the merge there to the end`, `the update is prepared once and continued after an interruption`, `what an earlier session has pushed is sent without another run`, `what the site has changed too is settled before it is sent`, `the coder writes only in the copy`, `what may not be sent stays open`, `nothing that stands in the copy runs on this computer`, `nobody works in the copy while it is being sent`, `another release moves the open pull request on`, `a finding of the review goes back to the coder, and a closed pull request to the user`, `a private project shows up only when its settings say so`, `the portfolio shows only a release that was validated`, `the stage of an item shows although the portfolio cannot be read`, `the user may leave a release out` ve dört küçük test daha.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 5: refactor

**Dosyalar:** `scripts/refactor.mjs`, `scripts/branches.mjs`, `scripts/pulls.mjs`, `scripts/extras.mjs`, `scripts/flow.mjs`, `scripts/policy.mjs`, `scripts/approval.mjs`, `scripts/items.mjs`, `skills/refactor/SKILL.md`, `roles/orchestrator.md`, `roles/refactor.md`; testleri

**Arayüz:**

- `aw refactor start [dal] [--scheduled]`: rol açıksa ve çalışma kopyası temizse güncel daldan yeni dal açar. Bulutta dalın adı `claude/refactor-<gün>`, bilgisayarda `refactor/<gün>`. Açık refactor PR'ı varsa yenisi başlamaz, onun dalına geçilir. `--scheduled` ile yalnızca ayar `scheduled` ise başlar; açık PR sıradaki adımı GitHub'dan veya kullanıcıdan bekliyorsa durur.
- `aw refactor pr <başlık>`: dalı gönderir, incelemeye açık PR'ı açar veya günceller. PR'ın iş kaydı yoktur; kapı onu bu yüzden sana bırakır.
- `aw refactor wait`: sıra GitHub'dan çıkana kadar bekler. `aw refactor`: rolün durumunu ve açık PR'ı gösterir.
- Refactor rolü yalnızca bu komutun açtığı dalda başlar. Bir iş üzerinde olmadığı için deneme sınırını bu bilgisayardaki kayıtlar sayar; sınırı `aw retry refactor` kaldırır.
- `requireIdle(project, name)` (`branches.mjs`): kopyada bir rol çalışırken dalı değiştiren her komut durur. `alone` (`runs.mjs`) bu komutları ve rollerin başlangıcını sıraya koyar.
- Beceri, üç cümlenin ("aktif et", "haftalık çalışsın", "durdur") hangi ayarı ve zamanlanmış görevi değiştireceğini anlatır. Görevin adı `agent-workflow refactor: <sahip>/<depo>` olduğu için ikinci kez oluşturulmaz. Durdurmak görevi duraklatır, geçmişi kalır.

- [x] Testler: `nothing starts while the role is off`, `a refactoring gets a branch of its own`, `an open refactoring holds up the next one`, `the role works only on that branch`, `its pull request names no work item, so the merge is up to the user`, `a refactoring that was broken off goes on where it was`, `a role that keeps failing waits for the user, also without an item`, `nobody changes the branch under a role that is at work`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 6: yeni depo

Tasarımın 3. bölümünde yazıyor, önceki planlarda atlanmış.

**Dosyalar:** `scripts/policy.mjs`, `skills/setup/SKILL.md`, `roles/orchestrator.md`, `docs/kurulum.md`, `docs/kullanim.md`; testleri

- Depo açan komutu yalnızca orchestrator çalıştırır; kanca her seferinde adı ve görünürlüğü göstererek sana sorar. İkisinden biri komutta açık yazmıyorsa komut çalışmaz.
- Yeni depo boş açılır, bu projenin dosyaları oraya gitmez. Sistem orada yeni bir oturumda kurulur.
- Yetki yetmezse beceri, adı doldurulmuş GitHub formunun bağlantısını verdirir. Bulutta bu işin kendi aracı vardır.

- [x] Testler: `a new repository is made only after the user agreed to its name and to who can see it`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 7: metinler ve kanıt

- [x] Codex'e geçirilen yazan rolün dosyalarını iş akışı commit eder. Testler: `what a role has written with Codex is committed by the workflow`, `a writing role that Codex runs learns that the workflow commits for it`.
- [x] Orchestrator talimatı, `setup` becerisi, tasarım ve bütün testler son hâliyle uyumlu.
- [x] Senaryo 9: küçük bir projede gerçek `mint` ile doküman commit'i; bozuk sayfa commit edilmez.
- [x] Senaryo 10: yerel bir portföy deposuyla baştan sona. Gerçek depoda PR, sana sorulduktan sonra 6. adımda.
- [x] Senaryo 11: kapalı rol ne elle ne zamanlanmış çalışmada başlar.
- [x] Senaryo 12: gerçek bir zamanlanmış görev oluşturulur, listede görülür, deneme sonunda kaldırılır.

### Kanıt (27 Aralık 2026)

Denemelerde GitHub ve Codex taklit, rollerin başlaması ve bitmesi kancaya verilen olaylarla canlandırılmıştı. Gerçek olanlar her satırda yazıyor. Rollerin gerçek oturumda çalışması 6. adımda denenir.

| Senaryo | Gerçek olan | Sonuç |
|---|---|---|
| 9 | `mint` 4.3.202, Git | Kapanmayan etiketli sayfa (`docs/siralama.md:8: Expected a closing tag for <Note>`) ve olmayan sayfaya bağlantı (`found 1 broken links`) commit edilmedi. Düzelen sayfa `docs: update the documentation of #12` olarak commit edildi, iş `aw pr 12 ready` adımına geçti |
| 10 | Portföy sitesinin b0e9563 kopyası; kendi `npm ci`, `npm run build` ve `npm run test` komutları | Coder yalnızca kopyaya yazabildi, `git push` reddedildi. Sitenin üç komutu kopyada 70 saniyede geçti ve PR açıldı. O gün komutları `aw portfolio send` çalıştırıyordu; artık coder ve sitenin GitHub'daki denetimleri çalıştırır. İnceleme temiz çıkınca birleştirme kullanıcıya bırakıldı, birleşince kayıt kapandı ve iş tamamlandı. Sitede değişiklik getirmeyen ikinci sürümde komut ne yapılacağını söylemiyordu; mesaj ve beceri düzeltildi |
| 11 | Hesaptaki görev listesi | Refactor görevi yok. `aw refactor start` ve `aw refactor start --scheduled` 1 ile bitti, kanca rolü başlatmadı, dal açılmadı |
| 12 | claude.ai'deki zamanlanmış görev | `agent-workflow refactor: ErgunKargun/agent-workflow (deneme)` her cumartesi 04.17 için oluşturuldu, okundu, duraklatıldı ve silindi. Hiç çalışmadı. Listede yalnızca önceki görevler kaldı |
