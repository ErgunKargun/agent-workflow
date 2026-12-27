# 2. adım: ayar ve roller

> Uygulama: `superpowers:executing-plans` ile, görev görev. Kutular ilerlemeyi gösterir.

**Amaç:** On rol, projedeki ayarda yazan model, efor ve yetkiyle çalışsın; ayardan sapan bir çalışma sessizce geçmesin.

**Yaklaşım:** Kararları veren kod saf fonksiyonlardadır ve testle doğrulanır. Kancalar bu fonksiyonları çağıran ince bir kabuktur. Claude rolleri ayardan üretilen alt ajan dosyalarıyla, Codex rolleri `codex exec` bağdaştırıcısıyla çalışır.

**Kullanılanlar:** Node 22 ve üzeri (bağımlılıksız), Git, Claude Code 2.1.345 ve üzeri, Codex CLI.

**Tasarım:** [design.md](../design.md), bölüm 4, 5, 12 ve 13.

## Genel kısıtlar

- Bağımlılık eklenmez. Windows, macOS ve Linux'ta aynı komut çalışır.
- Ayar, projenin varsayılan dalından okunur (`origin/master`). Çalışma kopyasındaki dosya değişse de geçerli ayar değişmez. Uzak deposu olmayan projede çalışma kopyası okunur.
- Varsayılan dalda `.agentic/config.json` yoksa kancalar hiçbir şey yapmadan çıkar.
- Okunamayan veya geçersiz ayar, bilinmeyen rol, farklı model ve eksik onay bilgisi "başlatma" anlamına gelir.
- Model adı tam yazılır (`claude-opus-5-6`). `opus` gibi kısa adlar sürüm değiştirdiği için reddedilir.
- Onay kaydı 3. adımda gelir. O zamana kadar onay isteyen roller başlamaz.
- Kullanıcıya giden metinler Türkçe, kod ve rol talimatları İngilizcedir.
- Geçici ayar onu yapan oturuma aittir. Aynı projede açılan başka bir oturum onu ne kullanır ne de bitirir.

## Gözden kaçabilecek durumlar

1. Masaüstü uygulamasının worktree oturumunda kanca ana kopyada çalışır, dosyalar ise worktree'dedir. Yazma yetkisi dosyanın bulunduğu kopyaya göre hesaplanmalı. (Görev 3)
2. Korunan dosyaya `..`, sembolik bağlantı, Windows ters bölüsü veya farklı büyük/küçük harfle ulaşılabilir. Hepsi aynı dosya sayılmalı. (Görev 3)
3. Yasak bir komut commit mesajında veya heredoc içinde yalnızca geçiyorsa engellenmemeli; `bash -c`, `$(...)` veya `&&` ardında gerçekten çalışıyorsa engellenmeli. (Görev 3)
4. Rol çalışırken kullanıcı kendi editöründe dosya değiştirebilir. Rol bu değişikliği geri almamalı. (Görev 4)
5. Eklenti oturum başladıktan sonra yüklenebilir veya durum dosyası bozulabilir. Sistem sessizce kapalı kalmamalı. (Görev 4)
6. API hatasıyla duran bir rol `SubagentStop` olayına ulaşmaz. Kaydı açık kalıp sonraki rolü bekletmemeli. (Görev 4)

## Görev 1: ayar

**Dosyalar:** `defaults.json`, `scripts/config.mjs`, `test/config.test.mjs`

**Arayüz:**

- `ROLES: string[]`, `EFFORTS: string[]`
- `resolve({ defaults, project, environment, overrides }) → { config, errors: string[] }`. Sıra: varsayılan, proje, `local` veya `cloud`, geçici ayar.
- `withValue(settings, path, value) → settings`: `agents.coder.effort` gibi bir yolu değiştirir, asıl nesneye dokunmaz.
- `sameModel(a, b) → boolean`: `[1m]` ekini ve modelin tarih ekini yok sayar.

**Kurallar**

- Proje dosyası `{ "version": 1 }` ile başlar; başka sürüm reddedilir.
- Rol alanları: `provider` (`anthropic`, `openai`), `model`, `effort` (`low`, `medium`, `high`, `xhigh`, `max`), `enabled`, `mode` (`auto`, `manual`, `scheduled`), `schedule` (`weekly`, `monthly`), `tools`, `write`, `timeoutMinutes` (1-600), `retries` (0-5), `maxTurns` (1-500), `approval` (`requirements`, `design`).
- Nesneler birleşir, listeler olduğu gibi değişir.
- `orchestrator` kapatılamaz ve `anthropic` olmak zorundadır. `scheduled` yalnızca `refactor` içindir ve `schedule` ister.
- `tools` boş olamaz ve `Agent` içeremez: boş liste bütün araçları açardı, roller ise başka ajan başlatamaz. Codex rolleri `tools` ve `maxTurns` değerlerini kullanmaz; değerler, rol Claude'a çevrilirse geçerli olsun diye durur.
- `designer` en az gereksinim onayını, `coder` ve `tester` iki onayı da ister; ayar bunları kaldıramaz.

- [x] Testler: `the defaults hold the ten roles with the models and efforts the owner asked for`, `later layers win and lists are replaced`, `the environment section applies only there`, `names every wrong field instead of guessing` (bilinmeyen alan, kısa model adı, yanlış efor, yanlış sürüm), `approvals can be added but not removed`.
- [x] `defaults.json` ve `config.mjs` yazılır, testler geçer, commit edilir.

## Görev 2: rol talimatları ve alt ajan dosyaları

**Dosyalar:** `roles/*.md` (on rol ve ortak kurallar), `scripts/agents.mjs`, `test/agents.test.mjs`

**Arayüz:**

- `instructions(role, settings) → string`: ortak kurallar, rol metni ve yazabildiği yollar.
- `render(role, settings) → string`: alt ajan dosyası. `model`, `effort`, `tools`, `maxTurns` ayardan gelir.
- `writeAgents(projectRoot, excludeFile, config) → { errors: string[] }`: açık Claude rollerini `.claude/agents/` altına yazar, artık gerekmeyenleri siler, dosyaları Git'in yerel dışlama listesine ekler. İşaretimizi taşımayan aynı adlı dosyaya dokunmaz ve hata verir.

- [x] Testler: `every role has instructions and the orchestrator text fits into a hook` (en çok 7.000 karakter), `the agent file carries the configured model, effort, tools and turns`, `a changed setting rewrites the file and a disabled role loses it`, `a file written by hand is kept and reported`, `generated files never show up in git status`.
- [x] Rol metinleri kullanıcının isteğindeki 3, 7-16 ve 20. bölümlere göre yazılır.
- [x] `claude plugin validate` üretilen klasörü kabul eder. Commit edilir.

## Görev 3: kararlar

**Dosyalar:** `scripts/globs.mjs`, `scripts/shell.mjs`, `scripts/policy.mjs`, `test/shell.test.mjs`, `test/policy.test.mjs`

**Arayüz:**

- `allowed(patterns, path) → boolean`: son eşleşen kural geçerlidir, `!` çıkarır, büyük/küçük harf ayrılmaz.
- `commands(text) → { argv: string[], writes: string[] }[] | null`: kabuk metnindeki basit komutlar ve yönlendirmeyle yazdıkları dosyalar; çözülemezse `null`.
- `checkStart({ config, errors, role, runs, root, now, approvals }) → { decision, reason } | null`: Codex rolleri için de geçerli olan koşullar.
- `checkSpawn({ call, caller, ...start }) → { decision, reason } | null`
- `checkModel({ config, role, model, effort }) → string | null`, `checkRun({ config, errors, run, runs, model, effort, now }) → string | null`: doluysa rol durdurulur.
- `checkWrite({ config, role, path }) → string | null`, `checkChanges({ config, run, runs, paths }) → string[]`: kimsenin değiştirmemesi gereken dosyalar.
- `checkCommand({ config, role, text, branch, defaultBranch }) → { decision, reason } | null`
- `checkTool(name, input) → string | null`: GitHub bağlayıcısının araçları için aynı kurallar.

**Başlatma sırası:** ayar hatası; çağıran ana oturum mu; salt okuyan hazır ajan mı (`Explore`, `Plan`, `web-fetch`, `claude-code-guide`); rol kayıtlı ve açık mı; Codex rolü mü; çağrıda `model`, `effort` veya `isolation` var mı; ana oturum ayardaki model ve eforda mı; onaylar; yazan başka rol. `manual` rol kullanıcıya sorularak başlar.

**Engellenen komutlar:** varsayılan dala, etikete veya zorlayarak push; `gh pr merge`; onaylayan inceleme; sürüm, kural, ortam, gizli bilgi, iş akışı başlatma ve depo ayarı; `gh auth token`; `gh api` ile bunların karşılığı olan yazmalar; doğrudan `codex` ve `claude`. Salt okuyan roller ve orchestrator commit ve push yapamaz. `aw config set` rollerde engellenir, ana oturumda kullanıcıya sorulur.

- [x] Testler: her başlatma kuralı için bir izin ve bir ret; `reads the commands that really run`; `text that only mentions a command is no command` (durum 3).
- [x] Yazılır, testler geçer, commit edilir.

## Görev 4: kancalar

Durum 1 ve 2'deki yol sorunları burada çözülür, çünkü dosya sistemini okumak gerekir: `a path is judged by the file it reaches`.

**Dosyalar:** `hooks/hooks.json`, `scripts/git.mjs`, `scripts/store.mjs`, `scripts/project.mjs`, `scripts/runs.mjs`, `scripts/changes.mjs`, `scripts/hook.mjs`, `test/changes.test.mjs`, `test/hook.test.mjs`

**Arayüz:**

- `readProject({ dir, session, env, online }) → project | { notice } | null`: varsayılan daldaki ayarı yeniden okur. `openProject({ dir, session, env })` son okunan hâlini verir. Durum `<ortak git klasörü>/agentic/` altındadır.
- `writeRoles(project, root) → { errors, changed }`: rol dosyalarını ayara uydurur.
- `readSession(place, id)`, `saveSession(place, session)`: oturumun başladığı klasör ve geçici ayarı.
- `begin(run)`, `inspect(project, run)`, `news(project, session)`: rol kayıtları.
- `snapshot(root) → object | null`, `changedSince(root, before, defaultBranch) → { [yol]: 'new' | 'deleted' | 'changed' } | null`

**Olaylar**

| Olay | Yapılan |
|---|---|
| SessionStart, UserPromptSubmit | Ayar ve rol dosyaları hazırlanır, orchestrator talimatı eklenir. İkincisi yalnızca ilki çalışmadıysa devreye girer (durum 5). Biten bir rolün sorunu varsa orchestrator'a bildirilir |
| PreToolUse `Agent` | `checkSpawn`; rol dosyası ayarla aynı değilse yeniden yazılır ve çağrı sonraki mesaja bırakılır; kanca çökerse çağrı engellenir (`onFailure: "block"`) |
| PreToolUse, diğer araçlar | `checkRun`, `checkWrite`, `checkCommand`, `checkTool` |
| SubagentStart | Başlangıç zamanı ve çalışma kopyasının hâli kaydedilir |
| StopFailure | API hatasıyla duran rolün kaydı kapanır, hata olduğu gibi bildirilir (durum 6) |
| SubagentStop, PreToolUse `SubagentHandback` | Yetki dışı değişiklik varsa rol en çok iki kez düzeltmeye gönderilir. "Değişikliği sen yapmadıysan dokunma, raporla" denir (durum 4). Düzelmezse sonuç geçersiz sayılır |
| PostToolUse `Agent` | Durdurulan rolün sorunu orchestrator'a bildirilir |

- [x] Testler gerçek bir geçici Git deposunda, kancayı ayrı süreç olarak çalıştırır: yönetilmeyen depoda sessizlik; geçersiz ayarda ret; model sapmasında durdurma; worktree içindeki dosya; kabukla yapılan yetkisiz değişiklik; başkasının değişikliği; bozuk durum dosyası; geç yüklenen eklenti.
- [x] Gerçek deneme: `claude -p --plugin-dir .` ile ucuz bir modelde izin verilen, reddedilen ve modeli sapan rol.
- [x] Commit edilir.

## Görev 5: Codex bağdaştırıcısı

**Dosyalar:** `scripts/run.mjs`, `scripts/codex.mjs`, `test/fake-codex.mjs`, `test/codex.test.mjs`

**Arayüz:**

- `run(name, args, { cwd, input, timeoutMs, env }) → { code, stdout, stderr, timedOut, missing }`: Windows'ta npm kısayolunu da çalıştırır, süre dolunca bütün alt süreçleri kapatır.
- `codexProblems([{ model, effort }]) → string[]`: giriş ve model listesi. Modele istek göndermez.
- `runCodex({ prompt, model, effort, writes, cwd, timeoutMs }) → { text, usage, problem }`: `problem` doluysa metin kullanılmaz. Yetki dışı dosyayı bunu çağıran `aw run` arar.

**Kurallar:** `codex exec --model --effort --sandbox --ephemeral --ignore-user-config --ignore-rules --web-search disabled --no-subagents --json -`. Korumalı alan, rol yazabiliyorsa `workspace-write`, yazamıyorsa `read-only`. Çalıştırmadan önce giriş ve model listesi kontrol edilir; API anahtarı Codex'e geçirilmez, anahtarla yapılmış giriş reddedilir. Yönlendirme mesajı, başarısız tur, süre aşımı ve yetki dışı dosya sonucu geçersiz kılar.

- [x] Testler sahte bir `codex` programıyla: başarılı çalışma ve kullanım değerleri; giriş yok; listede olmayan model veya efor; yönlendirilen model; süre aşımı; yetki dışı dosya.
- [ ] Yazılır, üç işletim sisteminde geçer, commit edilir.

## Görev 6: `aw` komutu ve kurulum denetimi

**Dosyalar:** `scripts/aw.mjs`, `scripts/init.mjs`, `scripts/claude.mjs`, `scripts/doctor.mjs`, `scripts/github.mjs`, `scripts/publish.mjs`, `templates/config.json`, `templates/settings.json`, `test/support.mjs`, `test/fake-claude.mjs`, `test/fake-gh.mjs`, `test/aw.test.mjs`, `README.md`, `.claude-plugin/plugin.json`

| Komut | İş |
|---|---|
| `aw init` | `.agentic/config.json` ve `.claude/settings.json` dosyalarını ekler; var olan ayarları korur |
| `aw agents` | Rolleri, modelleri, eforları ve durumlarını gösterir |
| `aw config` | Etkin ayarı ve nereden geldiğini gösterir |
| `aw config set <yol> <değer> …` | Oturumun geçici ayarını yazar, rol dosyalarını yeniler. Hatalı değerde ve çalışmayan modelde hiçbir şey yazılmaz |
| `aw config publish` | Geçici ayarı varsayılan dala giden, `hold` etiketli bir PR yapar; çalışma kopyasına dokunmaz |
| `aw run <rol>` | Codex rolünü çalıştırır; görevi standart girdiden okur |
| `aw runs`, `aw runs end <kimlik>` | Son çalışmaları gösterir, yarıda kalmış kaydı kapatır |
| `aw doctor` | Node, Git, Claude Code, `gh`, Codex, ayar ve modelleri denetler. Her Claude modeli ve eforu için küçük bir gerçek çağrı yapar; cevap veren modeli ve eforu Claude Code'un kancaya bildirdiği değerden okur |

- [ ] Testler: `init adds what is missing and keeps what is there`, `set refuses a wrong value and writes nothing`, `set changes the settings of this session only and at once`, `set names a model or an effort that does not run and keeps the old one` (senaryo 13), `publish opens a pull request without touching the working copy`, `doctor passes a complete set-up and names whatever is missing` (senaryo 13).
- [ ] README'de kurulum ve komutlar güncellenir, eklenti sürümü 1.1.0 olur.
- [ ] `aw doctor` bu ortamda gerçek modellerle çalıştırılır. Commit edilir.

## Bitiş koşulu

`npm test` dört CI ortamında geçer. Geçici bir projede gerçek oturumla: izinli rol ayardaki model ve eforla çalışır, başka model istenince ret gelir, uydurma model adı hem `aw doctor` hem kanca tarafından bildirilir ve başka model çağrılmaz.
