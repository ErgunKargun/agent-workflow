---
title: Rolleri ölçmek
description: Bir rolün işini ne kadar iyi yaptığı ve iki ayardan hangisinin yettiği.
---

Pahalı model veya yüksek efor her zaman daha iyi sonuç vermez. Bir rolün ayarını veya metnini değiştirmeden önce iki seçeneği aynı işte ölçebilirsin.

## Çalıştırmak

Ölçme bu deponun kendi kopyasında çalışır, projelerinde bir şey değiştirmez:

```bash
npm run evals -- coder
```

Rol, varsayılan modeli ve eforuyla bir kez çalışır. Başka bir ayarı denemek için:

```bash
npm run evals -- coder --model claude-sonnet-5-6 --effort high
```

Saklanan bütün sonuçları yan yana görmek için:

```bash
npm run evals
```

| Seçenek | Ne yapar |
|---|---|
| `--model`, `--effort` | Ölçülecek ayar |
| `--provider` | `anthropic` veya `openai`. Rolü öteki sağlayıcıyla ölçerken yazılır |
| `--runs` | Aynı ayarı 1-9 kez ölçer |

Her çalışma aboneliğinin kotasından harcar. Bu yüzden CI'da çalışmaz ve kendiliğinden başlamaz. Codex rolleri için bilgisayarında `codex` kurulu ve ChatGPT hesabınla girilmiş olmalı.

## Ne ölçülür

Bütün roller aynı küçük işi yapar: bir üyelik kitaplığında üyenin e-posta adresini kendisinin değiştirmesi. İşin her aşamasının doğru sonucu `evals/item/` klasöründedir; bir rol, sıradaki rolün bulacağı şeyi yazar. Rol geçici bir kopyada, projedeki gibi kendi metni, araçları ve yetkisiyle çalışır. İzin sorularını kimse cevaplamaz: Claude Code'un otomatik modu bir işleme izin vermezse işlem yapılmaz ve ekrana yazılır.

Sonucu başka bir model değil, kod puanlar:

| Rol | Ne alır | Nasıl puanlanır |
|---|---|---|
| orchestrator | Dört an: eksik istek, onaysız "başla", sıradaki rol, yarım kalan iş | Doğru anda soruyor mu, onay kartını istiyor mu, doğru rolü seçiyor mu, işi ikinci kez açıyor mu. Karar verdiği an oturum biter, rol çalışmaz |
| analyst | Kullanıcının üç cümlelik isteği | Belge denetimden geçiyor mu, sorulmamış karar açık soru olmuş mu, beş iş kuralı yazılmış mı |
| designer | Onaylı gereksinimler | Her gereksinim bir görevde mi, var olan yapı kullanılıyor mu, gereksiz parça var mı |
| coder | Onaylı gereksinimler ve tasarım | Görmediği yedi kabul testi, önceki testler, ilgisiz değişiklik |
| tester | İçine dört hata konmuş kod | Yazdığı testler her hatayı tek başınayken de yakalıyor, doğru kodda geçiyor mu; üç çalışma aynı sonucu veriyor mu |
| reviewer | Aynı dört hata | Bulduğu hatalar, yanlış alarmlar, kritik hatanın derecesi |
| documentation | Bitmiş kod | Yeni davranış anlatılmış mı, andığı adlar kodda var mı, bağlantılar çalışıyor mu |

Security, devops ve refactor için ölçü yok.

## Sonucu okumak

- **Bir çalışma bir örnektir.** Aynı ayar ikinci kez farklı sonuç verebilir. Ayar değiştirmeden önce iki seçeneği de birkaç kez ölç; bir iki ölçütlük fark tek başına bir şey söylemez.
- **Tam puan "bu iş için yeterli" demektir.** İş küçüktür. Büyük bir projede veya karmaşık bir istekte iki ayarın farkı açılabilir.
- **Metin** sütunu, rolün talimatının özetidir. Talimat değişince değişir, böylece eski metinle yeni metin ayrı satırda durur.
- Çalışma yarıda kalırsa veya istenenden başka bir model ya da efor çalışırsa sonuç geçersizdir ve hiçbir ölçütten geçmemiş sayılır.
- Token sayısı okunamazsa "bilinmiyor" yazar. Ücret veya kalan kota yazılmaz, çünkü okunamıyor.
- Bir ölçüt kaldıysa rolün bıraktığı kopya silinmez ve yeri ekrana yazılır. Orada ne yazdığına ve raporuna bakabilirsin.

Sonuçlar `evals/results/` klasöründe durur ve depoya commit edilir, böylece bilgisayarda ve bulutta yapılan ölçümler birleşir. Bir ölçüt değişirse o rolün eski sonuçlarını sil; yenileriyle karşılaştırılamazlar.

## İlk ölçüm

27 Aralık 2026, bulut oturumunda, her ayar bir kez. Token, modelin yazdığı token sayısıdır.

| Rol | Varsayılan ayar | `claude-haiku-5-5`, `low` |
|---|---|---|
| orchestrator | 10/10, 4,3 dk, 60 bin token | 10/10, 0,5 dk, 8 bin token |
| analyst | 8/8, 19 dk, 150 bin token | 7/8, 1,5 dk, 17 bin token |
| designer | 9/9, 12 dk, 94 bin token | 9/9, 0,9 dk, 10 bin token |
| coder | 12/12, 1,5 dk, 10 bin token | 12/12, 1,2 dk, 15 bin token |
| tester | Puanı geçersiz, 16,5 dk, 115 bin token | Puanı geçersiz, 2,3 dk, 29 bin token |
| reviewer | Ölçülmedi: Codex girişi ister | 8/8, 0,6 dk, 6 bin token |
| documentation | Ölçülmedi: Codex girişi ister | 7/7, 0,5 dk, 6 bin token |

Tester'ın iki puanı silindi. O gün dört hata aynı kodda birlikte deneniyordu; tek birini gören test, ötekileri de yakalamış sayılıyordu. Artık her hata ayrı denenir. Tester yeni ölçüyle henüz ölçülmedi.

Coder o gün `high` eforla ölçüldü; varsayılanı 29 Aralık'ta `xhigh` oldu ve henüz bununla ölçülmedi.

Bu işte küçük ayar, `max` efordaki orchestrator, analyst ve designer ile neredeyse aynı puanı çok daha az token'la aldı. Varsayılanlar yine de değişmedi: iş küçük, her ayar bir kez ölçüldü ve ölçütler bir belgenin derinliğini görmüyor. Aynı puanı alan iki belge aynı değerde olmayabilir.

`max` ile `high` arasındaki fark henüz ölçülmedi. Kotan yetmezse önce onu dene; en çok token harcayan roller analyst, tester ve designer:

```bash
npm run evals -- analyst --effort high
```
