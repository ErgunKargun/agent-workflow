# 3. adım: iş kaydı ve onay

> Uygulama: `superpowers:executing-plans` ile, görev görev. Kutular ilerlemeyi gösterir.

**Amaç:** Her iş GitHub'da bir kayıt taşısın. Kod, senin karttan verdiğin onay olmadan başlamasın. Yarıda kalan iş başka bir oturumda yinelenmeden sürsün.

**Yaklaşım:** Kaydın biçimi, belge denetimi, kart metni ve aşama hesabı saf fonksiyonlardır. GitHub'a yalnızca `github.mjs` üzerinden, REST ile gidilir; böylece aynı kod bulutta da çalışır. Onayı yalnızca kanca yazar.

**Kullanılanlar:** 2. adımın modülleri, `gh`, Git.

**Tasarım:** [design.md](../design.md), bölüm 3, 4 ve 6; senaryo 1-5 ve 14.

## Denenerek doğrulananlar

- `PreToolUse` kancası `AskUserQuestion` kartının metnini ve seçeneklerini `ask` ile birlikte `updatedInput` vererek değiştirebiliyor. Modelin önceden doldurduğu cevap bu sırada düşüyor.
- Cevap `PostToolUse` kancasına `tool_response.answers` içinde, sorunun metniyle geliyor. Kapatılan kart `PostToolUse` üretmiyor.
- Rolün token sayısı `agent_transcript_path` dosyasındaki `usage` alanlarından okunabiliyor. Aynı mesaj birden çok satırda geçebiliyor.

## Genel kısıtlar

- 2. adımın kısıtları geçerlidir.
- Kayıt okunamıyorsa onay yok sayılır; onay isteyen rol başlamaz.
- Yalnızca depo sahibinin açtığı Issue iş kaydıdır. Yorumlar hiçbir zaman okunmaz.
- Issue, dal ve PR oluşturmadan önce aynısı aranır. Oluşturan istek kendiliğinden yinelenmez.
- Kayda gizli bilgi, dosya yolu veya hata ayrıntısı yazılmaz; public depoda herkes okuyabilir.

## Gözden kaçabilecek durumlar

1. Kart açıkken belge değişebilir. Eski metne verilen cevap yeni metnin onayı sayılmamalı. (Görev 5)
2. Model, `aw` kullanmadan "Onayla" seçenekli bir kart açabilir. Kullanıcı onayladığını sanmamalı. (Görev 5)
3. GitHub'ın web düzenleyicisi satır sonlarını değiştirir. Metin aynıysa onay düşmemeli. (Görev 1)
4. Belgenin içinde kaydın kendi işaretleri geçebilir, örneğin bu deponun dokümanı yazılırken. Kayıt bozulmamalı. (Görev 1)
5. İki rol aynı anda bitebilir. İkisinin de kaydı kalmalı. (Görev 4)
6. Bağlantı, dal veya PR oluştuktan sonra ama kayıt yazılmadan önce kesilebilir. İkinci deneme var olanı bulmalı. (Görev 6)
7. Yerel taslak kayıttan farklı olabilir. Devam ederken sessizce ezilmemeli. (Görev 6)

## Görev 1: kaydın biçimi

**Dosyalar:** `scripts/record.mjs`, `test/record.test.mjs`

**Arayüz:**

- `EMPTY`: `{ v: 1, type: 'feature', branch: null, approvals: {}, runs: [], retried: {}, blocked: null }`
- `parse(body) → { state, request, requirements, design } | null`: tanımadığı sürüm, eksik veya yinelenen işaret için `null`.
- `render(record) → string`: işaret taşıyan belgede ve 65.000 karakteri aşan kayıtta hata verir.
- `fingerprint(text) → string`: SHA-256. Satır sonu biçimi, satır sonundaki boşluk, baştaki ve sondaki boş satır sonucu değiştirmez.
- `approvals(record) → { requirements: boolean, design: boolean }`: parmak izi bugünkü metne aitse geçerlidir. Tasarım onayı ayrıca o günkü gereksinim metnine bağlıdır; gereksinim değişirse o da düşer.
- `approve(record, documents, at) → record`

- [ ] Testler: `a record survives being written and read`, `an edit on github.com with other line endings keeps the approval`, `any other change of the text ends it`, `a changed requirement also ends the approval of the design`, `anything unknown or damaged is no record`, `a document with our own marks is refused`.
- [ ] Yazılır, testler geçer, commit edilir.

## Görev 2: belgeler ve kart

**Dosyalar:** `scripts/documents.mjs`, `test/documents.test.mjs`

**Arayüz:**

- `readRequirements(text, number, { small }) → { problems: string[], ids: string[], counts }`
- `readDesign(text, number, requirements, { small }) → { problems: string[], size, risk, docs, tasks }`
- `card({ number, title, url, documents, requirements, design }) → { question, header, options, multiSelect }`
- `CARD = /^Onay kartı #(\d+)/`: orchestrator'ın kart istediğini belli eden metin.

**Kurallar**

- `REQ`, `AC` ve `BR` satırlarının iş numarası doğru, sıra numarası tek olmalı. Her gereksinimin en az bir kabul kriteri, her kriterin var olan bir gereksinimi ve `[test]`, `[post-merge]` veya `[elle]` işareti olmalı. Kod bloğu içindeki satırlar sayılmaz.
- Tasarımın ilk üç satırı `size`, `risk` ve `docs` değerlerini taşır. Her gereksinim bir görevde geçer. Riskli iş küçük olamaz.
- Küçük olmayan işte rol talimatındaki başlıkların hepsi aranır.
- Kart, sayıları belgeden kendisi hesaplar. Açık soru varsa sayısı görünür. Küçük işte atlanan adımları yazar.

- [ ] Testler: `counts what a requirements document holds`, `names every gap between requirements and criteria`, `ignores examples in code blocks`, `the design covers every requirement`, `a risky job is never small`, `the card says what is approved and what is left out`.
- [ ] Yazılır, testler geçer, commit edilir.

## Görev 3: aşama

**Dosyalar:** `scripts/stage.mjs`, `decide.mjs` (inceleme sonucu ve denetimler ayrı fonksiyon olur, davranış değişmez), `test/stage.test.mjs`

**Arayüz:**

- `stageOf(facts) → { stage, why, next, waitsFor: 'user' | 'orchestrator' | 'github' }`
- `failures(runs, role, since) → number`: son başarılı çalışmadan veya sıfırlamadan sonraki başarısız denemeler.

Bu adım DISCOVERY'den MERGED'e kadar olan aşamaları, BLOCKED, FAILED ve COMPLETED'ı hesaplar. POST_MERGE_TESTING, RELEASE_READY, DEPLOYING 4. adımda; DOCUMENTING ve PORTFOLIO_UPDATING 5. adımda eklenir. O zamana kadar birleşen iş `aw done` ile kapanır.

- [ ] Testler: tablodaki her satır için bir durum, `an unreadable record is blocked, never ready`, `open threads come before a missing review`, `a closed pull request asks the user`.
- [ ] Yazılır, testler geçer, commit edilir.

## Görev 4: GitHub'daki kayıt

**Dosyalar:** `scripts/github.mjs`, `scripts/store.mjs` (kilit), `scripts/work.mjs`, `test/fake-gh.mjs` (durumunu dosyada tutan küçük bir GitHub), `test/work.test.mjs`

**Arayüz:**

- `api(method, path, data)`: hata `status` taşır. Okuma isteği bağlantı hatasında artan aralıkla dört kez denenir, yazma isteği denenmez.
- `withLock(folder, name, action)`: aynı bilgisayardaki yazmaları sıraya koyar; sahibi ölmüş kilit bir dakika sonra düşer.
- `readWork(project, number) → work`, `listWork(project) → work[]`, `createWork(project, { type, title, request }) → work`, `changeWork(project, number, change) → work`: değiştirmeden hemen önce yeniden okur.
- `readFacts(project, work) → facts`: PR, inceleme, açık yorum, denetim. Açık yorumlar bulutta Claude'un REST adresinden, bilgisayarda GraphQL'den okunur. Anahtar "Checks" iznini vermiyorsa denetimler Actions işlerinden okunur.
- `syncRuns(project, number)`: bu bilgisayardaki çalışmaları kayda ekler; ulaşamazsa sonraki komutta yeniden dener.

- [ ] Testler: `only an issue of the owner is a record`, `a second try finds the item it made`, `two roles that end together are both kept`, `runs that could not be written follow later`, `checks are read from Actions when the key may not read them`.
- [ ] Yazılır, testler geçer, commit edilir.

## Görev 5: onay kartı ve rol koşulları

**Dosyalar:** `scripts/approval.mjs`, `scripts/policy.mjs`, `scripts/hook.mjs`, `hooks/hooks.json`, `test/policy.test.mjs`, `test/hook.test.mjs`

**Kurallar**

- `aw card` belgeyi kayda yazar ve kartı oturum dosyasına koyar. Kanca kartı açmadan önce kaydı yeniden okur; metin aynıysa soruyu ve seçenekleri kendisi yazar.
- `aw card` olmadan "Onayla" seçeneği taşıyan kart reddedilir.
- Cevap "Onayla" ise ve metin hâlâ aynıysa kanca onayı yazar. Başka her cevap değişiklik isteğidir.
- Onay isteyen rol için: oturumda seçili iş, geçerli onay, çalışma kopyasında onaylanan metnin aynısı, `designer` dışındakiler için kayıttaki dal, dolmamış deneme sınırı.
- Küçük işte coder kabul testlerini de yazabilir.
- Kaydı `aw` dışında değiştirmek (`gh issue edit --body`, bağlantı araçları) ve kancayı elle çalıştırmak reddedilir. Issue kapatmak, deneme sınırını sıfırlamak, işi iptal etmek ve başka oturumun işini devralmak sana sorulur.

- [ ] Testler: `the card shows what aw prepared, whatever the model wrote`, `an answer counts only for the text it was given to`, `a card that only looks like one is refused`, `a role starts only on the approved text and branch`, `a role that keeps failing is not started again`.
- [ ] Yazılır, testler geçer. Gerçek oturumda ucuz bir modelle: onay, değişiklik isteği, kapatılan kart. Commit edilir.

## Görev 6: iş komutları

**Dosyalar:** `scripts/flow.mjs`, `scripts/aw.mjs`, `roles/orchestrator.md`, `roles/coder.md`, `test/flow.test.mjs`, `README.md`, `design.md`

| Komut | İş |
|---|---|
| `aw new [fix\|chore\|docs] <başlık>` | İş açar ve oturuma seçer; isteğin özetini standart girdiden okur. Depo herkese açıksa bunu söyler |
| `aw card <no> <requirements\|design\|small>` | Belgeyi denetler, kayda yazar, kartı hazırlar |
| `aw start <no> [dal]` | Onaylı iş için güncel varsayılan daldan dal açar, onaylanan belgeleri ilk commit yapar |
| `aw pr <no>` | Dalı gönderir, taslak PR'ı açar veya bulur; açıklamayı standart girdiden okur ve yedi başlığı arar |
| `aw pr <no> ready` | Gereken roller bittiyse ve her şey gönderildiyse PR'ı incelemeye açar |
| `aw status [no]` | Açık işleri veya bir işin aşamasını, nedenini ve kimden ne beklendiğini gösterir |
| `aw resume <no>` | İşi oturuma alır, dala geçer, eksik belgeleri kayıttan yazar, sıradaki adımı söyler |
| `aw wait <no>` | Aşama değişene kadar bekler (arka plan için) |
| `aw usage <no>` | Rollerin modelini, süresini ve token sayısını gösterir; okunamayan değer "bilinmiyor" olur |
| `aw block <no> [neden]` | İşi durdurur; neden yazılmazsa sürdürür |
| `aw retry <no> <rol>` | Deneme sayısını sıfırlar |
| `aw done <no>`, `aw cancel <no>` | Birleşen işi özetiyle kapatır; işi iptal eder |

- [ ] Testler: `the branch starts at the newest default branch and holds the approved documents`, `start, pr and new find what an interrupted try left`, `resume never overwrites a draft`, `ready names the roles that are missing`, `another session's unfinished role stops resume`, `status shows the stage of every open item`.
- [ ] Orchestrator talimatı ve README güncellenir. Oturum başındaki metin 10.000 karakteri aşmaz.
- [ ] Gerçek konuşma: istekten onaya, daldan taslak PR'a kadar (GitHub yerine deneme programı). İkinci oturum aynı işi sürdürür; Issue, dal ve PR sayısı değişmez (senaryo 14).
- [ ] Commit edilir.

## Görev 7: seninle yapılacak denemeler

- [ ] Kart, masaüstü uygulamasında ve bulut oturumunda açılır ve cevabı kayda geçer.
- [ ] Duet açık bir oturuma mesaj gönderir. Mesajın kancaya ve oturum kaydına nasıl göründüğü okunur. Gönderen güvenilir biçimde ayırt ediliyorsa `approvals.duet` ayrı bir PR ile eklenir, edilmiyorsa sonuç tasarıma yazılır.

## Bitiş koşulu

`npm test` dört CI ortamında geçer. Gerçek oturumda onaysız designer ve coder başlamaz, karttan onaylanınca başlar. Yarıda kesilen iş ikinci oturumda yinelenmeden sürer.
