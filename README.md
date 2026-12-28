# agent-workflow

Bir ajan yazar, başka bir ajan inceler, küçük bir GitHub Action birleştirir. Projeler arasında prompt taşımak gerekmez.

1. Claude dal açar, pull request gönderir.
2. Codex, projenin `AGENTS.md` dosyasındaki kurallarla kendiliğinden inceler.
3. Claude bulguları kodda doğrular, düzeltir ve yeniden gönderir.
4. Codex son commit'te sorun bulmazsa, CI yeşilse ve açık yorum yoksa Action birleştirir.

## Bir projeye kurmak

Bilgisayarında bir kez:

```bash
claude plugin marketplace add ErgunKargun/agent-workflow
```

```bash
claude plugin install agent-workflow@agent-workflow --scope user
```

Sonra herhangi bir projede Claude'a "agent-workflow'u bu projeye kur" de. Yalnızca birleştirme kapısını mı, rolleri de mi istediğini sorar, dosyaları ekleyip bir pull request açar; onu sen birleştirirsin.

GitHub'da ve Codex'te proje başına bir kez yapacakların:

1. Codex ayarlarında projeyi bağla ve otomatik incelemeyi aç.
2. Varsayılan dalı koru: Settings > Rulesets > New ruleset > Import a ruleset. Dosya `templates/ruleset.json`, rollerin kurulu olduğu projede ise `aw ruleset` komutunun çıktısıdır. Kural PR'ı, zorunlu denetimleri ve çözülmüş yorumları şart koşar; silmeyi ve force push'u kapatır. Yalnızca kapıyı kullanıyorsan ve zorunlu işin adı `check` değilse dosyada değiştir. Özel depoda bu kural ücretli GitHub planı ister.
3. Public depoda kod taramasını aç: Settings > Advanced Security > CodeQL analysis > Set up > Default.

## Ne zaman birleştirmez?

- Codex'in temiz sonucu son commit'e ait değilse.
- CI veya başka bir denetim yeşil değilse, açık bir yorum varsa.
- Pull request bir fork'tan geliyorsa, taslaksa veya `hold` etiketi taşıyorsa.
- Kuralları belirleyen bir dosya değişiyorsa: `.github/`, `.claude/`, `.agentic/config.json`, `AGENTS.md`, `CLAUDE.md`, `LICENSE` ve güvenlik taramasının istisna dosyaları. Ajan kendi kurallarını gevşetemesin diye bunları sen birleştirirsin.
- Beş turda temiz sonuç çıkmazsa: sana sorar.

Rollerin kurulu olduğu projede ayrıca:

- PR onayladığın bir işe bağlı değilse: sana sorar. Dependabot PR'ları da bu yüzden sana gelir.
- Daldaki belgeler onayladığın metin değilse veya bir kabul kriterinin geçen testi yoksa.
- Bağımlılıkta yüksek düzeyde bir açık veya commit'lerde gizli bilgi varsa.
- Tasarım doküman istiyor ama PR'da doküman yoksa.

GitHub'dan bilgi okuyamazsa da birleştirmez.

Kapının ayarları `action.yml` içindedir: `reviewer`, `required-check`, `max-rounds`, `after-merge`, `job`.

## Roller (yapım aşamasında)

> İstekten sürüme kadar olan yol yazıldı. Doküman sitesi, portföy ve zamanlanmış refactor adımları henüz yok. Sistem gerçek bir projede denenene kadar rolleri yalnızca deneme projesine kur. Bütün plan: [tasarım](docs/agentic-workflow/design.md).

`.agentic/config.json` bulunan projede konuştuğun oturum orchestrator olur ve işi on role dağıtır. Her rolün modeli, eforu ve yazabildiği dosyalar ayardan gelir. Ayardan sapan bir rol durdurulur; sistem onun yerine başka model seçmez. Bu dosyanın olmadığı projelerde hiçbir şey değişmez.

Bir iş şöyle ilerler:

1. İsteğini yazarsın. Orchestrator depoyu okur, eksikleri sorar ve işi GitHub Issue olarak açar.
2. Gereksinimler yazılır ve **onay kartı** gelir. Onaylarsan tasarım yazılır, onun da kartı gelir. Yalnızca karttaki "Onayla" onay sayılır; sohbete yazmak saymaz. Metin sonradan değişirse onay düşer ve yeni kart gelir.
3. Güncel varsayılan daldan iş dalı açılır. Coder ve tester çalışır, taslak PR açılır, gereken roller bitince incelemeye gider.
4. Codex inceler, CI çalışır, koşullar tamamsa kapı birleştirir.
5. Geniş testler ana dalda çalışır. Bir hata çıkarsa kaydı açılır ve düzelene kadar sürüm çıkmaz. Testle doğrulanamayan kriterleri sana kartla sorar.
6. Sürüm de kartla çıkar: numarayı sen seçersin, etiketi ve GitHub sürümünü iş akışı oluşturur. Orchestrator sana ne yapıldığını özetler ve Issue'yu kapatır.

Onaylar ve ilerleme Issue'da durduğu için işe başka bir bilgisayarda veya bulutta kaldığı yerden devam edebilirsin. Issue ve belgeler deponun görünürlüğünü taşır: public depoda herkes okur.

**Gerekenler:** Node 22, Git 2.29, Claude Code 2.1.345, deponun sahibi olan hesapla giriş yapılmış `gh` ve Codex rolleri için `codex login` yapılmış Codex CLI. Daha yenileri de olur.

**GitHub girişi.** `gh`'nin olağan girişi her şeyi yapabilir, production onayını da. Ajanlar için yalnızca gereken izinleri taşıyan, süreli bir anahtar kullan:

1. [İzinleri doldurulmuş sayfayı aç](https://github.com/settings/personal-access-tokens/new?name=agent-workflow&description=agent-workflow&expires_in=90&contents=write&pull_requests=write&issues=write&actions=write&workflows=write&repository_advisories=write&statuses=read&security_events=read), "Only select repositories" altında projelerini seç ve anahtarı oluştur. Deployments, Environments, Administration ve Secrets izinlerini verme.
2. Terminalde `gh auth login` yaz, "Paste an authentication token" seç ve anahtarı oraya yapıştır. Sohbete yapıştırma.

Bulut oturumunda bu gerekmez; orada claude.ai'nin GitHub bağlantısı kullanılır.

Orchestrator `max` eforla çalışır, ama Claude Code bu değeri oturumlar arasında saklamaz. Her yeni oturumda bir kez `/effort max` yaz; yazmazsan rol başlamaz ve bunu sana hatırlatır. `xhigh` yeterliyse ayarda `agents.orchestrator.effort` değerini `xhigh` yap.

Orchestrator'a söyleyebileceklerin:

| Sen dersin | Çalışan komut |
|---|---|
| "Kurulumu kontrol et" | `aw doctor`: programları, girişleri, ayarı, iş akışlarını, dal korumasını ve modelleri denetler. Her Claude modeline tek kelimelik gerçek bir soru sorar |
| "Ajanları ve modellerini göster" | `aw agents` |
| "Coder'ın eforunu max yap" | `aw config set agents.coder.effort max` |
| "Security ajanını kapat" | `aw config set agents.security.enabled false` |
| "Bu ayar kalıcı olsun" | `aw config publish`: PR açar, onu sen birleştirirsin |
| "İşler ne durumda?" | `aw status`: açık işler, aşamaları ve kimden ne beklendiği |
| "12 numaradan devam et" | `aw resume 12` |
| "12'yi şimdilik durdur" | `aw block 12 <neden>`; sürdürmek için `aw block 12` |
| "12'den vazgeç" | `aw cancel 12`: Issue ve açık PR kapanır, dal durur |
| "Birleşen 12'de şu bozuk" | `aw defect 12 <başlık>` kaydı açar, `aw fix 12 <kayıt>` düzeltecek dalı |
| "Testleri yeniden çalıştır" | `aw test` |
| "Sürüm çıkaralım" | `aw release`: sürümün içindekiler, engeller ve önerilen numara |
| "Bu iş ne kadar kullandı?" | `aw usage 12`: rollerin modeli, süresi ve token sayısı |
| "Hangi roller çalıştı?" | `aw runs` |

- `aw config set` izin sorar, yalnızca o oturumda geçerlidir ve çalışmayan bir modeli kaydetmez.
- Kalıcı ayar `.agentic/config.json` dosyasındadır ve varsayılan daldan okunur. Yalnızca [varsayılanlardan](defaults.json) farklı değerler yazılır. `local` ve `cloud` bölümleri bilgisayar ve bulut için ayrı değer verir:

```json
{
  "version": 1,
  "agents": { "coder": { "effort": "xhigh" } },
  "cloud": { "agents": { "documentation": { "provider": "anthropic", "model": "claude-opus-5-6" } } }
}
```

Projeye uygun olmayan adımlar aynı dosyadan kapatılır:

| Ayar | Varsayılan | Ne yapar |
|---|---|---|
| `checks` | `check`, `security`, `acceptance` | Birleştirmeden önce geçmesi gereken CI işleri |
| `security.blockAt` | `high` | Bağımlılıkta bu düzeyden başlayan açık birleştirmeyi durdurur |
| `release.enabled` | `true` | Sürüm adımı. Projenin sürümü başka yoldan çıkıyorsa kapat |
| `release.production` | `false` | Sürümden sonra yayın. Açmak için projede yayın komutu, geri alma dokümanı (`release.rollback`) ve GitHub'da seni onaylayıcı yapan `production` ortamı gerekir. Yalnızca public depoda çalışır |

Sistemi kapatmak için bu dosyayı varsayılan daldan sil.
