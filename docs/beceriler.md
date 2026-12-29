---
title: Beceriler
description: Rollerin kullandığı üçüncü taraf beceriler, inceleme sonuçları ve kurulumları.
---

Beceri, bir role belli bir işi nasıl yapacağını anlatan metindir. Sistem üçüncü taraf becerilerden yalnızca incelenmiş olanları kullanır ve her birini incelenen commit'e sabitler. Beceri kurulu değilse rol onsuz çalışır.

## Kayıt

| Beceri | Durum | Roller | İnceleme | Not |
|---|---|---|---|---|
| [superpowers](https://github.com/obra/superpowers) | açık | orchestrator, coder, tester | sınırlı | Eklentinin tamamı kurulur. Tek kancası oturum başında kendi tanıtımını ekler. Kendi belge yeri, onay sırası ve alt ajanları var; çakışınca bu iş akışı geçerlidir, kayıtlı olmayan ajanı kanca başlatmaz. |
| [ponytail](https://github.com/DietrichGebert/ponytail) | açık | coder, refactor | geçti | Yalnızca metin. Eklentinin tamamı kanca da getirir, bu yüzden yalnızca beceri klasörü kurulur. |
| [domain-modeling](https://github.com/mattpocock/skills) | açık | analyst | sınırlı | Yalnızca metin. Kendi dosyalarını oluşturmak ister, rolün yazma izni buna kapalıdır. |
| [codebase-design](https://github.com/mattpocock/skills) | açık | designer | sınırlı | Yalnızca metin. Bir bölümü alt ajan başlatmak ister, kanca buna izin vermez. |
| [security-audit](https://github.com/cloudflare/security-audit-skill) | açık | security | sınırlı | Tek değişiklik incelemesi denendi: yalnızca git okuyor, ağa çıkmıyor, depoya yazmıyor. Tam denetimi alt ajan başlatıyor, `deps/scan-deps.cjs` paket adlarını osv.dev adresine soruyor. |
| [impeccable](https://github.com/pbakaus/impeccable) | açık | coder | sınırlı | Metni incelendi. Başlatıcısı GitHub'dan derlenmiş bir program indirip çalıştırıyor; içi okunamadığı için kanca bu programı durdurur. |
| [archify](https://github.com/tt-a1i/archify) | kapalı | designer | sınırlı | Chrome başlatır, archify.si adresinden güncelleme sorar, kod çözümlemesi api.github.com adresine gider. Tasarım belgesi için Mermaid yettiği için kapalı gelir. |
| [database-skills](https://github.com/planetscale/database-skills) | kapalı | designer, coder | sınırlı | Yalnızca metin. Yeni veritabanı için kendi ürününü önerir. Veritabanı olan projede açılır. |
| [taste-skill](https://github.com/Leonxlnx/taste-skill) | kapalı | — | yapılmadı | İçeriği incelenmedi, çünkü `impeccable` aynı işi yapıyor. |
| [ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | kapalı | — | yapılmadı | İçeriği incelenmedi, çünkü `impeccable` aynı işi yapıyor. |
| [andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) | kapalı | — | kurulmaz | `ponytail` ile aynı öğütleri veriyor. |
| [gsd](https://github.com/open-gsd/gsd-core) | kapalı | — | kurulmaz | Kendi planlama ve yürütme akışı bu iş akışıyla çakışıyor. Depo, gsd-build/get-shit-done adresinden taşındı. |
| [spartan-ai-toolkit](https://github.com/c0x12c/ai-toolkit) | kapalı | — | kurulmaz | Kendi planlama ve yürütme akışı bu iş akışıyla çakışıyor. |

- **geçti** ve **sınırlı** olanlar açılabilir. Sınırlı olan, kayıtta yazan koşulla kullanılır.
- **yapılmadı**: içeriği incelenmedi, bu yüzden açılamaz.
- **kurulmaz**: başka bir beceriyle veya bu iş akışıyla çakıştığı için alınmadı.

İncelenen commit'ler ve lisanslar depodaki [skills.json](https://github.com/ErgunKargun/agent-workflow/blob/master/skills.json) dosyasındadır. Bir becerinin ayrıntısını `aw skills <ad>` gösterir.

## Kim ne zaman kullanır

Her beceri belli rollere ve bir koşula bağlıdır, örneğin "kullanıcının göreceği bir arayüz yapılırken". Rol, koşul yoksa beceriyi yüklemez. Kapalı olan veya başka bir role ait beceriyi yüklemek isterse kanca durdurur. Codex ile çalışan roller (reviewer, documentation, refactor) beceri kullanmaz.

Beceri yalnızca öğüttür. Çelişki olursa sıra şudur:

1. Güvenlik kuralları
2. Onayladığın gereksinimler
3. Projenin kuralları
4. Onayladığın tasarım
5. Rolün talimatı
6. Beceri

## Kurmak

Projede `aw skills` çalıştır. Açık olup kurulu olmayanların komutlarını yazar, örneğin:

```bash
claude plugin install ponytail@agent-workflow
```

Bu depo aynı zamanda bir marketplace'tir: yalnızca incelenen klasörü, yalnızca incelenen commit'ten kurar. `superpowers` ise Claude'un resmî marketplace'inden gelir. Bulutta kullanmak için becerileri [claude.ai/customize/plugins](https://claude.ai/customize/plugins) sayfasında, eklentiyi eklediğin yerden aç.

## Açmak ve kapatmak

"archify becerisini aç" veya "ponytail'i kapat" demen yeterli. Kalıcı yapmak ayardaki gibidir: `aw config publish`.

## Yeni sürüm ve yeni beceri

Sürümler kendiliğinden yenilenmez. Yeni bir sürüm veya beceri için:

1. Kaynağın doğru depo olduğu ve lisansı kontrol edilir. Aynı adla birden çok proje olabilir.
2. Metni, kancaları, betikleri ve ağ erişimi okunur. Yeni sürümde eskiden beri değişenler yeter.
3. Sonuç ve commit `skills.json` dosyasına, aynı commit `.claude-plugin/marketplace.json` dosyasına yazılır. İkisi farklıysa testler geçmez.
4. Değişiklik PR ile gelir.
