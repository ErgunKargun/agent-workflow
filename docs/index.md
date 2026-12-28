---
title: Başlangıç
description: İstekten sürüme kadar, kararları sende bırakan ajan sistemi.
---

agent-workflow, bir projede konuştuğun Claude Code oturumunu **orchestrator** yapar. Orchestrator isteğini netleştirir, gereksinimi ve tasarımı sana onaylatır, sonra işi rollere dağıtır. Kod pull request (PR) olarak gelir, Codex inceler, koşullar tamamsa GitHub Actions birleştirir.

Ayrı sunucu, panel veya ücretli API gerekmez. Claude ve ChatGPT aboneliklerin kullanılır, işin durumu GitHub'da durur.

## İki boyda kurulur

- **Yalnızca birleştirme kapısı.** Claude yazar, Codex inceler, kapı birleştirir. Projeye bir iş akışı ve inceleme kuralları eklenir.
- **Rollerle.** Buna onay kartları, on rol, kabul testleri, güvenlik taraması, doküman, sürüm ve portföy eklenir.

Sistem yalnızca kurduğun projede çalışır. Eklenti açık olsa da diğer projelerinde bir şey değişmez.

## Bir iş nasıl ilerler

1. İsteğini yazarsın. Orchestrator depoyu okur, eksikleri tek seferde sorar ve işi GitHub Issue olarak açar.
2. Gereksinimler yazılır ve **onay kartı** gelir. Onaylarsan tasarım yazılır, onun da kartı gelir.
3. Güncel varsayılan daldan iş dalı açılır. Coder ve tester çalışır, taslak PR açılır, gereken roller bitince incelemeye gider.
4. Codex inceler, denetimler çalışır, koşullar tamamsa kapı birleştirir.
5. Geniş testler varsayılan dalda çalışır. Bir hata çıkarsa kaydı açılır ve düzelene kadar sürüm çıkmaz.
6. Sürüm kartla çıkar ve portföy sitende gösterilir. Orchestrator ne yapıldığını özetler ve Issue'yu kapatır.

## Neye sen karar verirsin

| Karar | Nasıl |
|---|---|
| Gereksinimler ve tasarım | Onay kartındaki "Onayla". Sohbete yazmak onay sayılmaz. Metin sonradan değişirse onay düşer |
| Kuralları belirleyen dosyalar | O PR'ı kapı değil, sen birleştirirsin |
| Sürüm | Kart. Numarayı sen seçersin |
| Production yayını | GitHub'daki çalışma sayfasında, ayrıca |
| Portföy sitesi | Oradaki PR'ı sen birleştirirsin |
| Refactor | Rol, sen açana kadar kapalıdır. PR'ını sen birleştirirsin |
| Rollerin modeli ve eforu | Ayar. Sistem senin yerine başka model seçmez |

## Buradan sonra

- [Kurulum](kurulum.md): bilgisayarda, bulutta ve GitHub'da yapılacaklar
- [Kullanım](kullanim.md): ne söyleyebilirsin, hangi komut ne yapar
- [Sorun giderme](sorun-giderme.md): bir şey durduğunda ne yapılır
- [Ayarlar](ayarlar.md), [beceriler](beceriler.md) ve [mimari](mimari.md)
- [Rolleri ölçmek](olcme.md): iki model veya eforu aynı işte karşılaştırmak
- [Doğrulama raporu](dogrulama.md): ne denendi, ne eksik
- [Sınırlar](sinirlar.md): neyin yapılamadığı ve ileride neyin değişebileceği
