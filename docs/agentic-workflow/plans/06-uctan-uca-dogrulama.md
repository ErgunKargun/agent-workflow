# 6. adım: ölçme ve uçtan uca doğrulama

> Uygulama: `superpowers:executing-plans` ile, görev görev. Kutular ilerlemeyi gösterir.

**Amaç:** Bir rolün işini ne kadar iyi yaptığı ölçülebilsin, iki model veya efor karşılaştırılabilsin. 15 senaryo gerçek GitHub'da kanıtlansın, sonuç raporda dursun, `v1` ilerlesin.

**Yaklaşım:** Bütün roller aynı küçük işi yapar: bir üyelik kitaplığında e-posta adresini değiştirme. İşin her aşamasının doğru sonucu depoda durur. Bir rolün doğru sonucu, sıradaki rolün girdisidir. Sonucu başka bir model değil, kod puanlar.

**Kullanılanlar:** 2-5. adımın modülleri, `claude -p`, Codex CLI, `line` ve `line-server`.

**Tasarım:** [design.md](../design.md), bölüm 14, 16 ve 17.

## Neden `claude plugin eval` değil

Tasarım değerlendirmeyi bu araçla yapmayı öngörüyordu. Belgesi okununca rollerimize uymadığı görüldü:

- Çalışmaları projenin `.claude/` klasörünü yüklemiyor. Rollerimiz orada üretiliyor.
- Model seçilebiliyor, efor seçilemiyor. Karşılaştırmak istediğimiz ayarlardan biri efor.
- Kodla puanlama yok. Coder'ın sonucu gizli testlerle, tester'ınki doğru ve bozuk kodla ölçülmeli.
- Codex rollerini çalıştırmıyor. Kabuk komutları için gereken korumalı alan Windows'ta yok.

Bu yüzden iki sağlayıcıyı da aynı ölçüyle çalıştıran tek bir betik yazılır.

## Genel kısıtlar

- 2-5. adımın kısıtları geçerlidir.
- Ölçme kota harcar: CI'da çalışmaz, bir komut tek çalışma başlatır. Fazlası açıkça istenir.
- Roller geçici klasördeki bir kopyada, Claude Code'un otomatik modunda çalışır. İzin sorularını hiçbir betik cevaplamaz; reddedilen işlem reddedilmiş kalır ve sonuçta sayılır.
- İstenenden başka bir model veya efor çalıştıysa sonuç geçersizdir.
- Token sayısı okunamıyorsa "bilinmiyor" yazar. Ücret hiç yazılmaz.
- Raporda kanıtlanmayan bir şey kanıtlanmış gibi yazılmaz.

## Gözden kaçabilecek durumlar

1. Ölçüt yanlış olabilir. Doğru sonuç her ölçütten geçmeli, bilerek bozulan sonuç ilgili ölçütten kalmalı. (Görev 1)
2. Rol, kopyadaki hazır testleri veya raporunu değiştirerek puan alabilir. Gizli testler çalışma bitince eklenir. (Görev 1)
3. Çalışma yarıda kesilirse geçen ölçütler başarı gibi görünmemeli. (Görev 2)
4. Rol metni değişince eski sonuçla karşılaştırma yanıltır. Sonuç, metnin özetini taşır. (Görev 2)
5. `evals/` altındaki bilerek hatalı kod, bu deponun kendi incelemesinde bulgu sayılabilir. `AGENTS.md` bunu söyler. (Görev 1)

## Görev 1: ölçülen iş

**Dosyalar:** `evals/item/` (proje, istek, gereksinimler, tasarım, çözüm, kabul testleri, dokümanlar), `evals/cases.mjs`, `evals/orchestrator.mjs`, `AGENTS.md`; `test/evals.test.mjs`

**Arayüz:**

- `CASES[rol]`: `{ task, prepare(work), grade({ work, report, config }) → checks }`; `checks`: `{ measure, name, passed, detail }[]`. `measure`, tasarımın 14. bölümündeki ölçülerden biridir.
- Orchestrator için dört durum vardır: eksik istek, onaysız "başla", sıradaki rol, yarım kalan iş. Karar verildiği anda oturum durur, rol çalışmaz.

- [x] Testler: `the right result of every role passes all checks`, `a role that did nothing passes no check`, her rol için eksiği veya hatası olan bir sonuç, `the spoiled code has every defect, and the tests it brings along do not show one`, `the orchestrator is measured by what it hands out and when it asks`.
- [x] Yazılır, testler geçer, commit edilir.

## Görev 2: çalıştırma ve karşılaştırma

**Dosyalar:** `evals/run.mjs`, `evals/results.mjs`, `scripts/claude.mjs`, `package.json`; `test/evals.test.mjs`, `test/fake-claude.mjs`

**Arayüz:**

- `npm run evals -- <rol> [--provider …] [--model …] [--effort …] [--runs n]` çalıştırır; `npm run evals` saklanan sonuçları tablo olarak gösterir.
- `runClaude({ prompt, model, effort, args, until, … }) → { text, calls, tokens, denied, problem }`: `runCodex` ile aynı biçim. `until`, oturumun hangi araçta biteceğini söyler; model kontrolü (`aw doctor`) da bunu kullanır.
- Sonuç: `evals/results/<zaman>-<rol>-<rastgele ek>.json`: rol, sağlayıcı, model, efor, metnin özeti, süre, token, reddedilen işlem sayısı, ölçütler.

- [x] Testler: `a run is stored with what really ran and how it did`, `a run in which another model or effort answered is worth nothing` (yarıda kalan çalışma da), `a role of Codex is measured the same way, and what it wrote is committed for it`, `results of two settings stand side by side, the better one first`, `the command refuses what it cannot measure`.
- [x] Yazılır, testler geçer, her durum küçük bir modelle gerçekten denenir, commit edilir.

## Görev 3: ilk ölçüm ve metinler

- [x] Ölçüsü olan her Claude rolü varsayılan ayarıyla bir kez, yedi rolün hepsi küçük bir modelle bir kez ölçülür.
- [ ] Codex rolleri (reviewer, documentation) ChatGPT girişi olan bir bilgisayarda ölçülür.
- [ ] Tester yeniden ölçülür. İlk iki puanı, hatalar birlikte denendiği için geçersizdi.
- [x] `docs/olcme.md` yazılır, tasarımın 14. bölümü güncellenir.

## Görev 4: doğrulama raporu

- [x] `docs/dogrulama.md`: 15 senaryonun her biri için ne denendi, hangi parça gerçekti, ne eksik. Görev 5 ve 6 bittikçe tamamlanır.

## Görev 5: `line` ve `line-server` (seninle)

Ayrı bir test deposu açılmaz; denemeler bu iki projede yapılır. İkisi de kullanılan projeler olduğu için şu sınırlar geçerlidir:

- Sistemi kuran PR'ı sen birleştirirsin. İş akışları, `v1` ilerleyene kadar `master`'ın denenmiş commit'ine sabitlenir.
- Bilerek konan hata, bozuk test ve açıklı paket geçici bir dalda ve taslak PR'da kalır. Bu PR'lar birleşmez, deneme bitince kapanır.
- İki projede de `master`'a giren değişiklik kullanıcılara ulaşabilir. Bu yüzden ilk iş, gerçekten istediğin küçük bir değişiklik olur.
- `line` kendi sürümünü CI'da çıkarır. Orada `release.enabled` kapalı kalır ve kapı birleştirmeden sonra `post-merge.yml` yanında `ci.yml`'yi de başlatır.
- `line-server` özeldir. GitHub orada dal kuralı, CodeQL ve production onayı sunmaz; `aw doctor` bunu not olarak yazar.
- Senaryo 7'nin kaydı yalnızca varsayılan dalda açılır. `master` bilerek bozulmaz: kayıt, ilk gerçek hatada görülür; o zamana kadar kanıtı testtir.

- [ ] İki projede sistem kurulur, `aw doctor` temizdir.
- [ ] Her projede küçük bir iş 1-5. ve 8. senaryoyu geçer. 9 ve 10, projenin dokümanı ve sürümü varsa denenir.
- [ ] 6, 14 ve 15: gerçek Codex bulgusu, kapatılan oturum, geçici PR'da açıklı paket. 11-13 ayrı komutlardır.
- [ ] Onay kartı masaüstü uygulamasında ve bulutta görünür. Duet'ten gelen mesaj denenir.
- [ ] Gerçek Codex rolü (reviewer, documentation) çalışır.

## Görev 6: rapor ve `v1`

- [ ] Rapor tamamlanır, `docs/sinirlar.md` ve `README.md` güncellenir.
- [ ] `v1` ilerletilir. Etiketi sen gönderirsin. `setup` becerisindeki `v1` cümlesi kalkar.
