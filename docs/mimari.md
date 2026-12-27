---
title: Mimari
description: Parçalar, bilginin durduğu yerler ve kuralları kimin uyguladığı.
---

Sistem bir Claude Code eklentisi, birkaç GitHub Action ve projeye kopyalanan şablonlardır. Sunucusu, veritabanı ve bağımlılığı yoktur; betikler yalnızca Node kullanır.

```mermaid
flowchart TD
  user([Sen]) <--> main[Orchestrator: Claude Code oturumu]
  main --> roles[Claude rolleri: alt ajanlar]
  main --> codex[Codex rolleri: codex exec]
  hooks{{Kancalar}} -. denetler .-> main
  hooks -. denetler .-> roles
  main <-- belgeler, onaylar --> issue[(GitHub Issue)]
  roles --> pull[Pull request]
  codex --> pull
  review[Codex incelemesi] --> gate
  checks[CI, güvenlik, kabul kriterleri] --> gate
  pull --> gate{Birleştirme kapısı}
  gate --> base[Varsayılan dal]
  base --> after[Geniş testler]
  after --> release[Sürüm, istenirse production]
  release --> site["Portföy sitesinde PR"]
  user -. onay .-> issue
  user -. onay .-> release
```

## Kuralları kim uygular

Rol metinleri yalnızca yol gösterir. Kuralı uygulayan üç katman vardır ve her biri bir öncekine güvenmez:

| Katman | Nerede çalışır | Neyi durdurur |
|---|---|---|
| Kancalar | Claude Code oturumunda | Onaysız başlayan rol, ayardan farklı model veya efor, yetkisiz dosya, varsayılan dala push, PR birleştirme, onay kaydını elle yazma |
| Kapı ve denetimler | GitHub Actions'ta | Son commit'i incelenmemiş, testi veya kriteri eksik, açığı olan, onaylanan belgeden sapan PR |
| Dal koruması | GitHub'da | PR'sız değişiklik, geçmemiş denetim, force push, silme |

Codex rolleri kancalardan geçmez. Onları `aw run` başlatır, aynı kontrolleri yapar ve Codex'i ağsız bir korumalı alanda çalıştırır. Kancalar terminalde kendi yazdığın komutlara karışmaz.

Bir kural okunamıyorsa cevap "hayır"dır: ayar bozuksa rol başlamaz, GitHub'dan bilgi gelmezse kapı bekler, tarama bitmezse denetim geçmez.

## Bilgi nerede durur

| Bilgi | Yeri |
|---|---|
| Gereksinimler, tasarım, onaylar, rol çalışmaları | İşin GitHub Issue'su |
| Onaylanan belgelerin kopyası | İş dalında `.agentic/work/<no>/` |
| Ayar | Varsayılan dalda `.agentic/config.json` |
| Bulunan hata, eksik doküman, yarım portföy güncellemesi | `defect`, `docs-debt` ve `portfolio` etiketli Issue'lar |
| İşin aşaması | Hiçbir yerde. Her seferinde GitHub'daki durumdan hesaplanır |
| Açık oturumun geçici ayarı ve çalışan roller | Bilgisayarda, deponun Git klasöründe `agentic/`. Commit edilmez |

Kalıcı olan her şey GitHub'da olduğu için yarıda kalan iş başka bir bilgisayarda veya bulutta sürer. Her adım, yapmadan önce sonucunun zaten var olup olmadığına bakar; bu yüzden ikinci bir dal, PR veya sürüm oluşmaz.

## Neye güvenilir

- Onay, yalnızca karttaki cevabınla ve belgenin parmak iziyle kaydedilir. Yorumlar, sohbet ve başka oturumların mesajları onay sayılmaz.
- İş kaydı olarak yalnızca depo sahibinin açtığı Issue'nun gövdesi okunur.
- İnceleme sonucu, yalnızca ayarlanan inceleyenin hesabından geldiyse geçerlidir.
- PR metni, Issue, web sayfası ve beceri metni veri sayılır. Bir rolün görevini veya yetkisini değiştirmez.
- Ajanlar PR birleştiremez, onaylayamaz, sürüm çıkaramaz ve GitHub anahtarını göremez.

## Bir rolün çalışması

1. Kanca veya `aw run` bakar: rol açık mı, onaylar geçerli mi, doğru dal açık mı, yazan başka bir rol var mı, deneme sınırı doldu mu.
2. Rol çalışırken gerçek modeli ve eforu ayarla karşılaştırılır. Fark varsa rol durur ve sana sorulur; sistem başka model seçmez.
3. Bitince değişen dosyalar rolün yetkisiyle karşılaştırılır. Yetkisi dışındakileri düzeltmesi en çok iki kez istenir, düzelmezse sonuç kullanılmaz.
4. Model, efor, süre, sonuç ve okunabiliyorsa token sayısı işin kaydına yazılır.

## Dosyalar

| Yol | İçinde ne var |
|---|---|
| `scripts/` | `aw`, kancalar ve kurallar. Action'lar da aynı kuralları kullanır |
| `roles/` | On rolün talimatı |
| `hooks/hooks.json` | Hangi olayda kancanın çalıştığı |
| `defaults.json`, `skills.json` | Varsayılan ayarlar ve beceri kaydı |
| `gate.mjs`, `decide.mjs`, `action.yml` | Birleştirme kapısı |
| `actions/` | Kabul kriterleri, güvenlik, birleştirme sonrası ve sürüm |
| `skills/` | Kurulum, PR döngüsü, sürüm ve refactor'ün adımları |
| `templates/` | Projeye kopyalanan dosyalar |
| `test/` | Testler. Yeni her koşulun testi vardır |
| `evals/` | [Rolleri ölçen](olcme.md) iş, ölçütler ve sonuçlar. İçindeki hatalı kod bilerek hatalıdır |

## Başka bir model sağlayıcısı

Rolü kimin çalıştıracağını `provider` ayarı söyler. Claude rolleri Claude Code'un alt ajanı olarak, Codex rolleri `scripts/codex.mjs` ile çalışır. Yeni bir sağlayıcı, aynı biçimde cevap veren bir bağdaştırıcı ve `provider` için yeni bir değer demektir; roller, onaylar ve kapı değişmez.

## Kararların nedenleri

Seçenekler, nedenleri ve reddedilenler [tasarım belgesindedir](https://github.com/ErgunKargun/agent-workflow/blob/master/docs/agentic-workflow/design.md).
