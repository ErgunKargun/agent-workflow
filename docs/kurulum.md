---
title: Kurulum
description: Bilgisayarda, bulutta, GitHub'da ve Codex'te yapılacaklar.
---

## Gerekenler

| Program | En az | Ne için |
|---|---|---|
| Node | 22 | Kancalar ve `aw` komutu. Mintlify sitesi olan projede 22.20 |
| Git | 2.29 | |
| Claude Code | 2.1.345 | Kancaların gerçek modeli görebilmesi |
| GitHub CLI (`gh`) | | Deponun sahibi olan hesapla giriş yapılmış olmalı |
| Codex CLI | | Yalnızca Codex rolleri için: reviewer, documentation ve açarsan refactor |

Yalnızca birleştirme kapısını kullanacaksan Claude Code ve Node yeter. Node'u atlama: eklenti açıkken bulunamazsa Claude Code hiçbir projede alt ajan başlatmaz.

## 1. Eklentiyi kur

Bilgisayarında bir kez:

```bash
claude plugin marketplace add ErgunKargun/agent-workflow
```

```bash
claude plugin install agent-workflow@agent-workflow --scope user
```

Bulut oturumları bilgisayardaki eklentileri görmez. Bulutta da çalışacaksan eklentiyi hesabına ekle: [claude.ai/customize/plugins](https://claude.ai/customize/plugins) sayfasında marketplace olarak `ErgunKargun/agent-workflow` adını gir, `agent-workflow` eklentisini aç ve yeni bir oturum başlat. Hesaba eklenen eklenti bilgisayarda da görünür; o zaman yukarıdaki iki komut gerekmez.

## 2. Projeye kur

Projede bir oturum aç ve "agent-workflow'u bu projeye kur" de. Yalnızca kapıyı mı, rolleri de mi istediğini sorar, dosyaları ekleyip PR açar. Kuralları bu PR belirlediği için onu sen birleştirirsin.

Rollerle kurulumda `aw init` şu dosyaları ekler. Var olanın üzerine yazmaz; yalnızca `AGENTS.md` dosyasının sonuna inceleme kurallarını, `.claude/settings.json` dosyasına eksik ayarları koyar:

| Dosya | Görevi |
|---|---|
| `.agentic/config.json` | Projenin [ayarları](ayarlar.md). Sistem bu dosyanın bulunduğu projede çalışır |
| `.claude/settings.json` | Başlangıç eforu ve başka modele geçişi kapatan iki ayar |
| `.github/workflows/ci.yml` | Derleme ve testler, güvenlik taraması, kabul kriterlerinin denetimi |
| `.github/workflows/review-gate.yml` | Birleştirme kapısı |
| `.github/workflows/label.yml` | `hold` gibi bir etiket kalkınca kapıya haber verir |
| `.github/workflows/post-merge.yml` | Birleştirmeden sonraki geniş testler |
| `.github/workflows/release.yml` | Sürüm ve istenirse production |
| `.github/dependabot.yml`, `.github/pull_request_template.md` | Bağımlılık güncellemeleri, PR başlıkları |
| `AGENTS.md`, `CLAUDE.md` | Codex'in inceleme kuralları |

`ci.yml` ve `post-merge.yml` içine projenin kendi komutlarını yazman gerekir. Yazılmadıkça bu işler bilerek başarısız olur.

## 3. GitHub ve Codex ayarları

Proje başına bir kez:

1. Codex ayarlarında projeyi bağla ve her push için otomatik incelemeyi aç.
2. Varsayılan dalı koru: Settings > Rulesets > New ruleset > Import a ruleset. Dosyayı `aw ruleset` yazar; yalnızca kapıyı kullanıyorsan depodaki `templates/ruleset.json` dosyasını al ve zorunlu işin adı `check` değilse değiştir. Kural PR'ı, zorunlu denetimleri ve çözülmüş yorumları şart koşar; silmeyi ve force push'u kapatır. Özel depoda ücretli GitHub planı ister.
3. Herkese açık depoda kod taramasını aç: Settings > Advanced Security > CodeQL analysis > Set up > Default.

## 4. GitHub girişi

`gh`'nin olağan girişi her şeyi yapabilir, production onayını da. Ajanlar için yalnızca gereken izinleri taşıyan, süreli bir anahtar kullan:

1. [İzinleri doldurulmuş sayfayı aç](https://github.com/settings/personal-access-tokens/new?name=agent-workflow&description=agent-workflow&expires_in=90&contents=write&pull_requests=write&issues=write&actions=write&workflows=write&repository_advisories=write&statuses=read&security_events=read), "Only select repositories" altında projelerini ve portföy siteni seç, anahtarı oluştur. Deployments, Environments, Administration ve Secrets izinlerini verme. Orchestrator [yeni depo](kullanim.md#yeni-depo) da açabilsin istersen listeye "Repository creation" iznini "Read and write" olarak ekle; bu izin bağlantıyla doldurulamıyor. Vermezsen depoyu hazır bir formdan sen açarsın. Yeni depoyu sonra anahtarın listesine eklemeyi unutma.
2. Terminalde `gh auth login` yaz, "Paste an authentication token" seç ve anahtarı oraya yapıştır. Sohbete yapıştırma.

Bulut oturumunda bu gerekmez; orada claude.ai'nin GitHub bağlantısı kullanılır.

## 5. Codex girişi

Codex rolleri ChatGPT aboneliğinle çalışır. Bilgisayarda bir kez:

```bash
codex login
```

Bulut oturumunda giriş kalıcı değildir. Codex rolü gereken her yeni oturumda `codex login --device-auth` çalışır ve sana tarayıcıda onaylayacağın bir kod verir. Bulut ortamının ağ ayarında `chatgpt.com`, `auth.openai.com` ve `api.openai.com` adreslerine izin verilmelidir. Bir API anahtarı bulunsa bile kullanılmaz, çünkü o ayrıca ücretlendirilir.

## 6. Efor

Orchestrator `max` eforla çalışır, ama Claude Code bu değeri oturumlar arasında saklamaz. Her yeni oturumda bir kez `/effort max` yaz. Yazmazsan rol başlamaz ve bunu sana hatırlatır. `xhigh` yeterliyse ayarda `agents.orchestrator.effort` değerini `xhigh` yap.

## 7. Beceriler ve doküman sitesi

- Rollerin kullandığı üçüncü taraf beceriler ayrıca kurulur. Hangilerinin eksik olduğunu ve kurma komutlarını `aw skills` yazar: [Beceriler](beceriler.md).
- Doküman sayfalarının denetimi için Mintlify hesabı gerekmez. Yayınlamak istersen [Mintlify](https://mintlify.com) hesabında depoyu bağla ve doküman klasörü olarak `/docs` yaz. Yayını ve hesabı sen yönetirsin, ajanlara kapalıdır.

## 8. Denetle

"Kurulumu kontrol et" de veya `aw doctor` çalıştır. Programları, girişleri, ayarı, iş akışlarını, dal korumasını ve modelleri denetler; eksik olanı nasıl tamamlayacağını yazar. Her Claude modeline tek kelimelik gerçek bir soru sorar.

## Kaldırmak

`.agentic/config.json` dosyasını varsayılan daldan sil; roller ve kancalar o projede kapanır. Kapıyı da kaldırmak için `.github/workflows/` altındaki iş akışlarını sil.
