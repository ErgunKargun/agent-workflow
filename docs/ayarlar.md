---
title: Ayarlar
description: Hangi ayar nereye yazılır, varsayılanı nedir, ne yapar.
---

Projenin ayarı `.agentic/config.json` dosyasındadır. Yalnızca varsayılandan farklı değerler yazılır. Roller, kancalar, kapı ve GitHub'daki denetimler bu dosyayı **varsayılan daldan** okur; bir dalda veya PR'da yapılan değişiklik kuralı gevşetemez.

```json
{
  "version": 1,
  "agents": { "coder": { "effort": "max" } },
  "release": { "enabled": false },
  "cloud": { "agents": { "documentation": { "provider": "anthropic", "model": "claude-opus-5-6" } } }
}
```

## Hangi değer geçerli

Sonraki öncekini ezer:

1. Bu sayfadaki varsayılanlar
2. Projenin ayarı
3. `local` (bilgisayar) veya `cloud` (bulut) bölümü. Yalnızca `agents` ve `skills` bu bölümlere yazılabilir
4. Açık oturumun geçici ayarı

Bilinmeyen bir alan veya yanlış bir değer varsa hiçbir rol başlamaz ve hata olduğu gibi gösterilir.

## Değiştirmek

Orchestrator'a söylemen yeterli: "Coder'ın eforunu max yap". İzin sorusu çıkar, değer bir sonraki mesajından itibaren ve yalnızca o oturumda geçerli olur. Model veya efor önce denenir, çalışmıyorsa eskisi kalır.

"Bu ayar kalıcı olsun" dersen bir PR açılır, onu sen birleştirirsin. Dosyayı kendin de düzenleyebilirsin; o da PR ile gelmeli.

## Roller

Varsayılanlar:

| Rol | Çalıştıran | Model | Efor | Durum |
|---|---|---|---|---|
| orchestrator | Claude | claude-opus-5-6 | max | açık |
| analyst | Claude | claude-opus-5-6 | max | açık |
| designer | Claude | claude-opus-5-6 | max | açık |
| coder | Claude | claude-opus-5-6 | xhigh | açık |
| reviewer | Codex | gpt-6.3-astra | max | açık |
| tester | Claude | claude-opus-5-6 | max | açık |
| security | Claude | claude-opus-5-6 | max | açık |
| documentation | Codex | gpt-6.3-astra | xhigh | açık |
| devops | Claude | claude-opus-5-6 | xhigh | açık |
| refactor | Codex | gpt-6.3-astra | xhigh | kapalı |

Rollerin yazabildiği yerler, süreleri ve araçları depodaki [defaults.json](https://github.com/ErgunKargun/agent-workflow/blob/master/defaults.json) dosyasındadır. Bir rolün ayarı `agents.<rol>` altına yazılır:

| Alan | Değer | Ne yapar |
|---|---|---|
| `provider` | `anthropic`, `openai` | Rolü Claude mu Codex mi çalıştırır |
| `model` | Modelin tam adı | `opus` gibi kısa adlar kabul edilmez, çünkü zamanla başka modeli gösterirler |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | Düşünme eforu |
| `enabled` | `true`, `false` | Kapalı rol başlamaz. Orchestrator kapatılamaz |
| `mode` | `auto`, `manual`, `scheduled` | `manual` olan rol başlamadan önce sana sorulur. `scheduled` yalnızca refactor içindir |
| `schedule` | `weekly`, `monthly` | Zamanlanmış refactor'ün sıklığı. Ayar tek başına bir şey başlatmaz; [görevi](kullanim.md#refactor) orchestrator claude.ai'de kurar |
| `tools` | Claude Code araçlarının adları | Claude rolünün kullanabildiği araçlar. `Agent` eklenemez, rol başka ajan başlatamaz |
| `write` | Yol kuralları | Rolün değiştirebildiği dosyalar. Son uyan kural geçerlidir, `!` dışarıda bırakır, eğik çizgisi olmayan kural her klasörde uyar |
| `timeoutMinutes` | 1 ile 600 | Süresi dolan rol durdurulur |
| `retries` | 0 ile 5 | Başarısız rolün aynı işte kaç kez yeniden denenebileceği |
| `maxTurns` | 1 ile 500 | Claude rolünün en çok kaç adım atabileceği. Codex rollerinde etkisi yoktur |
| `approval` | `requirements`, `design` | Rolün başlaması için geçerli olması gereken onaylar. Designer, coder ve tester'dan istenenler kaldırılamaz, refactor'e eklenemez |

Orchestrator'ın yalnızca `provider`, `model`, `effort`, `enabled` ve `write` alanları vardır; `provider` hep `anthropic`'tir. Modelini ve eforunu sen değiştirirsin: `/model` ve `/effort`. Ayar, beklenen değeri söyler; farklıysa rol başlamaz.

Codex'i kurmak istemiyorsan reviewer ve documentation rollerini, açacaksan refactor'ü de Claude'a geçir. İnceleme o zaman kodu yazan modelle aynı aileden gelir:

```json
{
  "version": 1,
  "agents": {
    "reviewer": { "provider": "anthropic", "model": "claude-opus-5-6", "effort": "max" },
    "documentation": { "provider": "anthropic", "model": "claude-opus-5-6", "effort": "xhigh" }
  }
}
```

Bu, GitHub'daki otomatik Codex incelemesini değiştirmez; kapı onu yine bekler.

## Projenin tamamı için

| Ayar | Varsayılan | Ne yapar |
|---|---|---|
| `checks` | `check`, `security`, `acceptance` | Birleştirmeden önce geçmesi gereken CI işleri. Listeden çıkarılan denetim birleştirmeyi durdurmaz |
| `security.blockAt` | `high` | Bağımlılıkta bu düzeyden başlayan bilinen açık, birleştirmeyi ve sürümü durdurur: `low`, `medium`, `high`, `critical`. Düzeyi bilinmeyen açık ve gizli bilgi her zaman durdurur |
| `release.enabled` | `true` | Sürüm adımı. Projenin sürümü başka yoldan çıkıyorsa kapat |
| `release.production` | `false` | Sürümden sonra yayın |
| `release.rollback` | `docs/rollback.md` | Geri alma adımlarının yazılı olduğu dosya |
| `portfolio.enabled` | `true` | Çıkan sürümü `<hesabın>.github.io` sitesinde gösterir. Özel depo yalnızca projenin ayarında `true` yazıyorsa gösterilir |
| `skills.<ad>` | [Beceriler](beceriler.md) sayfasındaki durum | Bir beceriyi açar veya kapatır |

`release.production` açılmadan önce projede şunlar hazır olmalı; biri eksikse sürüm çıkmaz:

- Depo herkese açık. GitHub, yayını bir kişinin onaylamasını kişisel planlarda yalnızca orada sunuyor.
- `release.yml` içinde projenin yayın komutu ve yayın sonrası kontrolü.
- `release.rollback` dosyasında denenmiş geri alma adımları.
- GitHub'da `production` adlı ortam: seni "Required reviewers" altında onaylayan yapar, "Allow administrators to bypass configured protection rules" kapalıdır.

## Kapının kendi ayarları

Birleştirme kapısı projede `review-gate.yml` içinden çağrılır ve [action.yml](https://github.com/ErgunKargun/agent-workflow/blob/master/action.yml) dosyasındaki girdileri alır:

| Girdi | Varsayılan | Ne yapar |
|---|---|---|
| `reviewer` | `chatgpt-codex-connector[bot]` | Temiz sonucu sayılan inceleyen |
| `required-check` | `check` | Geçmesi gereken CI işi. `.agentic/config.json` varsa onun `checks` listesi geçerlidir |
| `max-rounds` | `10` | Temiz sonuç çıkmadan sana sorulacak tur sayısı |
| `after-merge` | | Birleştirmeden sonra başlatılacak iş akışları, virgülle ayrılır. Sürümünü kendi CI'ında çıkaran projede `post-merge.yml, ci.yml` |
| `job` | `gate` | Kapıyı çalıştıran işin adı, kendini beklemesin diye |
| `token` | Çalışmanın kendi anahtarı | GitHub yetkisi |

Projede kapının tanımadığı bir ayar varsa kapı hata verir ve hiçbir şeyi birleştirmez. Yeni bir ayarı bu yüzden ancak projenin kullandığı action sürümü de onu tanıyorsa yaz.
