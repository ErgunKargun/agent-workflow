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

Sonra herhangi bir projede Claude'a "agent-workflow'u bu projeye kur" de. Claude dosyaları ekleyip bir pull request açar; onu sen birleştirirsin. Codex ayarlarında da projeyi bağla ve otomatik incelemeyi aç.

Varsayılan dalı korumak için `templates/ruleset.json` dosyasını GitHub'da Settings > Rulesets > New ruleset > Import a ruleset ile içe aktar. Kural PR'ı, `check` denetimini ve çözülmüş yorumları zorunlu tutar; silmeyi ve force push'u kapatır. Projende zorunlu iş başka bir ad taşıyorsa dosyadaki `check` adını değiştir.

## Ne zaman birleştirmez?

- Codex'in temiz sonucu son commit'e ait değilse.
- CI veya başka bir denetim yeşil değilse, açık bir yorum varsa.
- Pull request bir fork'tan geliyorsa, taslaksa veya `hold` etiketi taşıyorsa.
- `.github/`, `AGENTS.md`, `CLAUDE.md` veya `LICENSE` değişiyorsa: ajan kendi kurallarını gevşetemesin diye bunları sen birleştirirsin.
- Beş turda temiz sonuç çıkmazsa: sana sorar.

GitHub'dan bilgi okuyamazsa da birleştirmez.

Kapının ayarları `action.yml` içindedir: `reviewer`, `required-check`, `max-rounds`, `after-merge`, `job`.

## Roller (yapım aşamasında)

> İstekten birleştirmeye kadar olan yol çalışır. Yeni kapı koşulları, sürüm, doküman ve portföy adımları henüz yok. Sistem gerçek bir projede denenene kadar `aw init` komutunu yalnızca deneme projesinde çalıştır. Bütün plan: [tasarım](docs/agentic-workflow/design.md).

`.agentic/config.json` bulunan projede konuştuğun oturum orchestrator olur ve işi on role dağıtır. Her rolün modeli, eforu ve yazabildiği dosyalar ayardan gelir. Ayardan sapan bir rol durdurulur; sistem onun yerine başka model seçmez. Bu dosyanın olmadığı projelerde hiçbir şey değişmez.

Bir iş şöyle ilerler:

1. İsteğini yazarsın. Orchestrator depoyu okur, eksikleri sorar ve işi GitHub Issue olarak açar.
2. Gereksinimler yazılır ve **onay kartı** gelir. Onaylarsan tasarım yazılır, onun da kartı gelir. Yalnızca karttaki "Onayla" onay sayılır; sohbete yazmak saymaz. Metin sonradan değişirse onay düşer ve yeni kart gelir.
3. Güncel varsayılan daldan iş dalı açılır. Coder ve tester çalışır, taslak PR açılır, gereken roller bitince incelemeye gider.
4. Codex inceler, CI çalışır, koşullar tamamsa kapı birleştirir. Orchestrator sana ne yapıldığını özetler ve Issue'yu kapatır.

Onaylar ve ilerleme Issue'da durduğu için işe başka bir bilgisayarda veya bulutta kaldığı yerden devam edebilirsin. Issue ve belgeler deponun görünürlüğünü taşır: public depoda herkes okur.

**Gerekenler:** Node 22, Git 2.29, Claude Code 2.1.345, deponun sahibi olan hesapla giriş yapılmış `gh` ve Codex rolleri için `codex login` yapılmış Codex CLI. Daha yenileri de olur.

Orchestrator `max` eforla çalışır, ama Claude Code bu değeri oturumlar arasında saklamaz. Her yeni oturumda bir kez `/effort max` yaz; yazmazsan rol başlamaz ve bunu sana hatırlatır. `xhigh` yeterliyse ayarda `agents.orchestrator.effort` değerini `xhigh` yap.

Orchestrator'a söyleyebileceklerin:

| Sen dersin | Çalışan komut |
|---|---|
| "Kurulumu kontrol et" | `aw doctor`: programları, girişleri, ayarı ve modelleri denetler. Her Claude modeline tek kelimelik gerçek bir soru sorar |
| "Ajanları ve modellerini göster" | `aw agents` |
| "Coder'ın eforunu max yap" | `aw config set agents.coder.effort max` |
| "Security ajanını kapat" | `aw config set agents.security.enabled false` |
| "Bu ayar kalıcı olsun" | `aw config publish`: PR açar, onu sen birleştirirsin |
| "İşler ne durumda?" | `aw status`: açık işler, aşamaları ve kimden ne beklendiği |
| "12 numaradan devam et" | `aw resume 12` |
| "12'yi şimdilik durdur" | `aw block 12 <neden>`; sürdürmek için `aw block 12` |
| "12'den vazgeç" | `aw cancel 12`: Issue ve açık PR kapanır, dal durur |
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

Sistemi kapatmak için bu dosyayı varsayılan daldan sil.
