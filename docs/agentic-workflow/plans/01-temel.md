# 1. adım: temel

> Uygulama: `superpowers:executing-plans` ile, görev görev. Kutular ilerlemeyi gösterir.

**Amaç:** Projelerin kullandığı `v1` etiketi var olsun, `master` korunsun ve CI güvenilir bir temel versin.

**Yaklaşım:** Kod davranışı değişmez. CI üç işletim sisteminde çalışır, sonucu tek bir `check` işinde toplanır ve `master` kuralı o işi zorunlu tutar. Kural seti projelere de kurulacak bir şablon dosyasıdır.

**Kullanılanlar:** GitHub Actions, GitHub ruleset, Node'un kendi test aracı.

**Tasarım:** [design.md](../design.md), bölüm 7 ve 16.

## Genel kısıtlar

- Bağımlılık eklenmez.
- `master`'a doğrudan push yapılmaz. Deneme amaçlı push da yapılmaz.
- Zorunlu denetimin adı `check` olarak kalır; `line` ve `line-server` aynı adı kullanıyor.
- Üçüncü taraf action'lar tam commit ile yazılır, sürümü yanında yorum olarak durur.
- Kural setinde atlama yetkisi olan kimse bulunmaz, gereken onay sayısı sıfırdır.

## Gözden kaçabilecek durumlar

1. GitHub, atlanan bir zorunlu denetimi geçmiş sayar. Bir işletim sistemi başarısız olunca `check` atlanmamalı, başarısız olmalı.
2. Windows'ta satır sonları değişirse metin karşılaştıran testler bozulur. Depo her yerde LF kullanmalı.
3. Kural, CI'da bulunmayan bir iş adını beklerse hiçbir PR birleşmez.
4. `v1` yanlış commit'e konursa onu kullanan bütün projeler etkilenir.
5. Sabitlenen action'lar güncellenmezse güvenlik düzeltmeleri kaçar.

## Görev 1: CI ve sabitlenmiş action'lar

**Dosyalar:** `.github/workflows/ci.yml`, `.github/dependabot.yml`, `.gitattributes`, `test/workflows.test.mjs`

- [x] Önce test yazılır: `every third-party action is pinned to a full commit`. `.github/workflows/` ve `templates/` içindeki her `uses:` satırında `ErgunKargun/agent-workflow` dışındaki action'lar 40 haneli commit taşır. Bugünkü `@v4` satırlarında başarısız olmalı.
- [x] `test` işi şu ortamlarda çalışır: Ubuntu (Node 22 ve 24), Windows (Node 24), macOS (Node 24). `actions/checkout` v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1`, `actions/setup-node` v7.2.0 `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`.
- [x] `check` işi `if: always()` ile her durumda çalışır ve yalnızca `test` sonucu `success` ise geçer (durum 1).
- [x] `.gitattributes` içinde `* text=auto eol=lf` (durum 2). Dependabot, action'ları haftada bir tek PR'da toplar (durum 5).
- [x] `npm test` geçer, commit edilir. PR'ın CI sonucu dört ortamda yeşil olur.

## Görev 2: `master` kuralı

**Dosyalar:** `templates/ruleset.json`, `skills/pr-loop/SKILL.md`, `README.md`, `test/workflows.test.mjs`

- [x] Önce test yazılır: kural setindeki zorunlu denetim, `ci.yml` içinde `if: always()` taşıyan `check` işidir (durum 3); kaynağı GitHub Actions'tır (`integration_id` 15368); `bypass_actors` boştur.
- [x] Kurallar: silme ve force push yasak, PR zorunlu, bütün konuşmalar çözülmüş, `check` geçmiş. Varsayılan dala uygulanır (`~DEFAULT_BRANCH`).
- [x] Kurulum adımları beceriye ve README'ye eklenir. Commit edilir.
- [ ] Kural seti bu depoda kurulur. Bulut oturumunun buna yetkisi yok (API denemesi 403 döndü), dosyayı kullanıcı içe aktarır.
- [ ] Kanıt: `gh api repos/ErgunKargun/agent-workflow/rules/branches/master` dört kuralı gösterir.

## Görev 3: bu deponun kapısı

**Dosyalar:** `.github/workflows/review-gate.yml`, `.github/workflows/ci.yml`, `test/workflows.test.mjs`

- [x] Önce test yazılır: `the gate of this repository is a fixed commit and waits for its CI`.
- [x] Kapı, projelerin bugün kullandığı `e80775dacb40c1d55d717064fbbd414c99f72672` commit'ine sabitlenir. Böylece bir PR kapıyı değiştirse de kendi değişikliğiyle değerlendirilmez.
- [x] Kapının birleştirmesi başka iş akışı başlatmaz, bu yüzden `ci.yml` elle de başlatılabilir olur ve kapı onu birleştirmeden sonra `master`'da çalıştırır.
- [ ] Kapı `master`'a girince çalışmaya başlar, bu yüzden bu PR'ı kullanıcı birleştirir. Kanıt: 2. adımın PR'ını `github-actions[bot]` birleştirir.

## Görev 4: `v1` etiketi

- [ ] Etiket `e80775dacb40c1d55d717064fbbd414c99f72672` commit'ine konur (durum 4). Dayanak: `line` ve `line-server` bu commit'i kullanıyor. Birleştirme yolu `line-server`'ın 1 numaralı PR'ında bir önceki commit ile çalıştı; aradaki tek fark Codex özetini okuyan bölümdür ve o bölüm bu deponun 2 numaralı PR'ındaki gerçek özetle doğru karar verdi.
- [ ] Bulut oturumu etiket gönderemiyor, komutları kullanıcı çalıştırır.
- [ ] Kanıt: `git ls-remote origin refs/tags/v1` aynı commit'i gösterir.
