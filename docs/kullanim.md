---
title: Kullanım
description: Ne söyleyebilirsin, iş hangi yoldan geçer, hangi komut ne yapar.
---

Projede bir oturum aç ve isteğini yaz. Komut bilmen gerekmez; aşağıdaki `aw` komutlarını orchestrator çalıştırır. İstersen sen de çalıştırabilirsin.

## Ne söyleyebilirsin

| Sen dersin | Ne olur | Komut |
|---|---|---|
| "İşler ne durumda?" | Açık işler, aşamaları ve kimden ne beklendiği | `aw status` |
| "12 numaradan devam et" | İşin dalı ve belgeleri bu oturuma gelir | `aw resume 12` |
| "12'yi şimdilik durdur" | Hiçbir adım başlamaz. "Sürdür" deyince devam eder | `aw block 12 <neden>`, `aw block 12` |
| "12'den vazgeç" | Issue ve açık PR kapanır, dal durur | `aw cancel 12` |
| "Birleşen 12'de şu bozuk" | Hata kaydı açılır, sonra düzeltecek dal | `aw defect 12 <başlık>`, `aw fix 12 <kayıt>` |
| "Testleri yeniden çalıştır" | Birleştirmeden sonraki testler yeniden başlar | `aw test` |
| "Sürüm çıkaralım" | Sürümün içindekiler, engeller ve önerilen numara | `aw release` |
| "Portföyü güncelle" | Son sürüm için sitende bir PR açılır, onu sen birleştirirsin | `aw portfolio` |
| "Bu sürüm portföyde görünmesin" | Güncelleme kaydı kapanır | `aw portfolio skip <neden>` |
| "Refactor agent'ı aktif et" | Rol açılır ve sen isteyince çalışır | `aw config set agents.refactor.enabled true` |
| "Refactor agent haftalık çalışsın" | Ayar değişir, claude.ai'de zamanlanmış görev kurulur | [Refactor](#refactor) |
| "Refactor agent'ı durdur" | Rol kapanır, zamanlanmış görev duraklatılır | `aw config set agents.refactor.enabled false` |
| "Şurayı sadeleştir" | Rol açıksa ayrı bir dalda ve PR'da ele alınır | `aw refactor start` |
| "Bunun için yeni bir depo aç" | Adı ve görünürlüğü sana sorulur, sonra boş bir depo açılır | [Yeni depo](#yeni-depo) |
| "Bu iş ne kadar kullandı?" | Rollerin modeli, süresi ve token sayısı | `aw usage 12` |
| "Hangi roller çalıştı?" | Son çalışmalar ve sonuçları | `aw runs` |
| "Ajanları göster" | Roller, modelleri ve eforları | `aw agents` |
| "Hangi beceriler var?" | Açık mı, kim kullanır, kurulu mu | `aw skills` |
| "Coder'ın eforunu max yap" | Yalnızca bu oturumda geçerli olur | `aw config set agents.coder.effort max` |
| "Bu ayar kalıcı olsun" | PR açılır, onu sen birleştirirsin | `aw config publish` |
| "Kurulumu kontrol et" | Eksikler ve nasıl tamamlanacağı | `aw doctor` |

Ayarı değiştiren, işten vazgeçen, sürümü portföyden çıkaran veya deneme sınırını kaldıran komutlar çalışmadan önce sana sorulur.

## Onay

Kart yalnızca belgenin o anki metnini onaylar. "Onayla" dışındaki her cevap değişiklik isteğidir. Metin sonradan değişirse onay kendiliğinden düşer ve yeni kart gelir. İki onay da geçerli olmadan kod yazan hiçbir rol başlamaz.

Tek davranışı değiştiren, veriye, dış arayüze, bağımlılığa ve güvenliğe dokunmayan iş **küçüktür**. Onda iki belge kısa yazılır ve tek kart gelir. Analyst, designer ve tester çalışmaz; inceleme, denetimler ve birleştirme koşulları aynen uygulanır.

Belgede bir kriterin sonundaki işaret, neyle doğrulanacağını söyler:

| İşaret | Ne zaman aranır |
|---|---|
| `[test]` | Birleştirmeden önce, adında kriterin numarası geçen bir testle |
| `[post-merge]` | Birleştirmeden sonraki geniş testlerde |
| `[elle]` | Sürümden önce sen denersin ve kartla cevaplarsın |

## İş nerede

`aw status 12` bir aşama ve sıradaki adımı yazar. Aşama hiçbir yerde saklanmaz, her seferinde GitHub'daki durumdan hesaplanır.

| Aşama | Anlamı | Beklenen |
|---|---|---|
| DISCOVERY | Gereksinimler yazılıyor veya onayını bekliyor | orchestrator, sen |
| REQUIREMENTS_APPROVED, DESIGNING | Tasarım yazılıyor veya onayını bekliyor | orchestrator, sen |
| DESIGN_APPROVED, IMPLEMENTING | Dal açılıyor, kod yazılıyor | orchestrator |
| PR_OPEN | Taslak PR açık, roller çalışıyor | orchestrator |
| REVIEWING, CI_VALIDATION | Codex inceliyor, denetimler çalışıyor | GitHub |
| CHANGES_REQUESTED | Bulgular düzeltiliyor. On turdan sonra sana sorulur | orchestrator, sen |
| READY_TO_MERGE | Koşullar tamam. Kuralları belirleyen dosya varsa sen birleştirirsin | GitHub, sen |
| MERGED, POST_MERGE_TESTING | Geniş testler çalışıyor veya hata bulundu | GitHub, orchestrator |
| DOCUMENTING | Doküman eksik | orchestrator |
| RELEASE_READY, DEPLOYING | Sürüm veya production için kararın gerekiyor | sen |
| PORTFOLIO_UPDATING | Sürüm çıktı, portföy sitende henüz gösterilmiyor | orchestrator, GitHub, sen |
| COMPLETED | İş bitti | |
| BLOCKED, FAILED | Bir engel var veya deneme sınırı doldu. Nedeni yazar | sen |

Onaylar ve ilerleme Issue'da durduğu için işe başka bir bilgisayarda veya bulutta kaldığı yerden devam edebilirsin. Issue ve belgeler deponun görünürlüğünü taşır: herkese açık depoda herkes okur. Kayıt değişirken Issue'da kısa bir süre 👀 görünür; ikinci bir kopya o sırada bekler.

Bir oturum tek işte çalışır. İki işi aynı anda yürütmek için ikinci oturumu `Worktree` açık başlat.

## Birleştirme

Kapı bir PR'ı ancak son commit'i için bütün koşullar tamamsa birleştirir. Şunlardan biri varsa beklerler:

- Codex'in temiz sonucu son commit'e ait değil, bir denetim yeşil değil veya açık bir yorum var.
- PR taslak, bir fork'tan geliyor veya `hold` etiketi taşıyor. Etiketi kaldırdığında kapı hemen yeniden bakar.
- PR onayladığın bir işe bağlı değil. Dependabot PR'ları da bu yüzden sana gelir.
- Daldaki belgeler onayladığın metin değil veya bir kriterin geçen testi yok.
- Bağımlılıkta yüksek düzeyde bir açık veya commit'lerde gizli bilgi var.
- Tasarım doküman istiyor, ama PR'da doküman yok.
- Kuralları belirleyen bir dosya değişiyor: `.github/`, `.claude/`, `.agentic/config.json`, `AGENTS.md`, `CLAUDE.md`, `LICENSE` ve güvenlik taramasının istisna dosyaları.
- PR 3.000 veya daha çok dosya değiştiriyor. GitHub daha fazlasını listelemez, bu yüzden kural dosyası olup olmadığı bilinemez.
- GitHub'dan bir bilgi okunamıyor.

Yalnızca kapının kurulu olduğu projede iş kaydı, doküman ve kabul kriteri koşulları aranmaz.

## Doküman

Tasarım doküman istiyorsa documentation rolü sayfaları aynı dalda günceller. Rol commit yapamaz: sayfalar önce Mintlify'ın iki denetiminden geçer, diğer Markdown dosyalarında kırık bağlantı aranır. Sorun varsa hiçbir şey commit edilmez ve liste role geri verilir. Doküman o anda yazılamıyorsa `aw debt` bunu kayda geçirir; PR birleşebilir, ama kayıt kapanana kadar sürüm çıkmaz.

`aw docs` aynı denetimi istediğin zaman yapar.

## Sürüm ve production

Sürüm kartı ancak engel yoksa gelir: son commit'in testleri ve güvenlik taraması geçmiş, security rolü o commit'e bakmış, açık hata, eksik doküman ve bekleyen elle kontrol kalmamış olmalı. Etiketi ve GitHub sürümünü iş akışı oluşturur. Çıkan sürüm geri alınmaz, etiketi taşınmaz; hata yeni sürümle düzelir.

Production kapalı gelir. [Ayardan](ayarlar.md) açılırsa iş akışı sürümden sonra durur ve GitHub'daki sayfasında onayını bekler. Yayın başarısız olursa projenin yazdığı geri alma adımları aynı sayfada gösterilir. Önceki sürüme dönmek için o sürümün çalışmasını GitHub'da yeniden başlatırsın.

## Portföy

Çıkan her sürüm `<hesabın>.github.io` sitende gösterilir. Coder sitenin geçici bir kopyasında çalışır, sonra o depoda PR açılır. Siteyi o deponun GitHub'daki denetimleri derler ve dener; düşen denetim coder'a döner. PR'ı sen birleştirirsin; site o zaman yayımlanır. Sayfadaki her bilgi çıkan sürümün dosyalarından gelir, orada olmayan bir özellik veya ekran görüntüsü yazılmaz.

Sürüm bunu beklemez. Güncelleme yarıda kalırsa sürüm geçerli kalır ve projede `portfolio` etiketli bir kayıt açık durur; `aw portfolio` oradan sürer. Bir iş, sürümü portföyde göründüğünde veya sen istemediğini söylediğinde biter.

Özel bir proje, [ayarında](ayarlar.md) açıkça yazmadıkça gösterilmez.

## Refactor

Refactor, kodun ne yaptığını değiştirmeden onu sadeleştirmektir. Bu rol kapalı gelir ve sen açmadan hiçbir şey başlatmaz. Açıkken iki yoldan çalışır:

- **Sen isteyince.** "Refactor agent'ı aktif et" rolü açar. İstediğinde tek bir konuyu ele alır.
- **Haftalık veya aylık.** claude.ai'de bir zamanlanmış görev kurulur. Görev bulutta çalışır, bilgisayarının açık olması gerekmez ve aboneliğinin kotasını kullanır. [Görevin sayfasında](https://claude.ai/code/routines) modeli ve eforu bir kez sen seçersin, eksikse depoyu da eklersin. Model veya efor ayardakinden farklıysa rol başlamaz. Ayar da varsayılan dalda olmalı, bu yüzden "bu ayar kalıcı olsun" PR'ını birleştirmen gerekir. Rol varsayılan olarak Codex ile çalışır, ama zamanlanmış bulut oturumunda Codex'e giriş yapacak kimse yoktur. Zamanlama kurarken orchestrator bu yüzden rolün Claude ile çalışmasını isteyip istemediğini sorar.

Her refactor kendi dalında ve kendi PR'ında durur, bir özellik işiyle karışmaz. Testler, Codex incelemesi ve denetimler aynen uygulanır. Arkasında onayladığın bir iş olmadığı için PR'ı kapı değil, sen birleştirirsin. O PR açıkken yenisi başlamaz. PR'ı açılmadan yarıda kalan refactor da sonraki seferde aynı dalda sürer.

"Durdur" dersen rol kapanır ve görev duraklatılır. Her zamanlanmış çalışma önce varsayılan daldaki ayara bakar, rol kapalıysa hiçbir şey yapmadan biter.

## Yeni depo

Sen istediğinde veya onayladığın tasarım ayrı bir depo gerektirdiğinde orchestrator adını ve kimin görebileceğini sorar. Depo yalnızca bir README ile açılır, bu projenin dosyaları oraya gitmez.

- **Bilgisayarda** depoyu orchestrator açar. Komut çalışmadan önce ad ve görünürlük sana bir kez daha sorulur. GitHub anahtarının [yetkisi yoksa](kurulum.md) doldurulmuş GitHub formunun bağlantısını verir.
- **Bulutta** uygulama bir form gösterir, depoyu sen oluşturursun.

Sistem yeni depoya ayrıca kurulur: orada bir oturum aç ve "agent-workflow'u bu projeye kur" de. Dal kuralını GitHub'da yine sen içe aktarırsın.

## Bütün komutlar

`aw`, eklentideki `scripts/aw.mjs` dosyasıdır; tam yolunu orchestrator bilir. Terminalde `node <yol>/scripts/aw.mjs` olarak çalışır.

```text
Kullanım:
  aw init                        sistemin eksik dosyalarını bu projeye ekler, var olana dokunmaz
  aw doctor                      kurulumu, GitHub ayarlarını ve modelleri denetler
  aw ruleset                     varsayılan dalı koruyan kural dosyasını yazar; GitHub'da kullanıcı içe aktarır
  aw agents                      rolleri, modellerini ve eforlarını gösterir
  aw skills [ad]                 becerileri gösterir: açık mı, kim ne zaman kullanır, kurulu mu
  aw config                      geçerli ayarı gösterir
  aw config set <yol> <değer>    ayarı bu oturum için değiştirir, örneğin agents.coder.effort max
                                 (birbirine bağlı ayarlar için birden çok yol ve değer yazılabilir)
  aw config publish              oturumun ayarını kalıcı yapan PR'ı açar
  aw run <rol>                   Codex rolünü çalıştırır; görevi standart girdiden okur
  aw runs                        rollerin son çalışmalarını gösterir
  aw runs end <kimlik>           yarıda kalmış bir çalışmanın kaydını kapatır

İşler:
  aw new [fix|chore|docs] <başlık>
                                 iş açar; isteğin özetini standart girdiden okur
  aw card <no> <requirements|design|small|manual>
                                 belgeyi denetler, kayda yazar ve onay kartını hazırlar; manual, birleşen işte
                                 yalnızca kullanıcının bakabileceği kriterleri sorar
  aw start <no> [dal]            onaylı işin dalını açar, onaylanan belgeleri commit eder
  aw docs [no]                   doküman sayfalarını denetler; iş numarası yazılırsa, denetim temizse commit eder
  aw pr <no> [başlık]            dalı gönderir, taslak PR'ı açar veya günceller; açıklamayı standart girdiden okur
  aw pr <no> ready               gereken roller bittiyse PR'ı incelemeye açar
  aw status [no]                 açık işleri veya bir işin aşamasını gösterir
  aw resume <no>                 işi bu oturuma alır ve kaldığı yeri hazırlar
  aw release [sürüm]             sürümün içindekileri ve engelleri gösterir; sürüm yazılırsa kartını hazırlar
  aw wait <no>                   sıra GitHub'dan çıkana kadar bekler; Codex 15 dakikada başlamazsa veya yarım saat haber gelmezse bırakır
  aw test                        birleştirmeden sonraki testleri varsayılan dalda yeniden başlatır
  aw fix <no> <kayıt> [dal]      birleşen işte bulunan hatayı veya eksik dokümanı düzeltecek dalı açar
  aw debt <no> <neden>           şimdi yazılamayan dokümanı kayda geçirir; kayıt açıkken sürüm çıkmaz
  aw defect <no> <başlık>        birleşen işte elle bulunan hatayı kayda geçirir; açıklamayı standart girdiden okur
  aw usage <no>                  rollerin modelini, süresini ve token sayısını gösterir
  aw block <no> [neden]          işi durdurur; neden yazılmazsa sürdürür
  aw retry [no] <rol>            rolün deneme sayısını sıfırlar; numara, portföy ve refactor çalışmasında yazılmaz
  aw done <no>                   birleşen işi kapatır; özeti standart girdiden okur
  aw cancel <no>                 işten vazgeçer; açık PR'ı da kapatır

Portföy ve refactor:
  aw portfolio                   çıkan sürüm için portföy sitesinin kopyasını hazırlar veya kaldığı yerden açar
  aw portfolio send              kopyayı commit eder, gönderir ve PR'ını açar; açıklamayı standart girdiden okur
  aw portfolio skip <neden>      son sürümü portföyde göstermez; açık portföy PR'ını kapatır
  aw refactor                    refactor rolünün ve açık PR'ının durumunu gösterir
  aw refactor start [dal] [--scheduled]
                                 rol açıksa yeni bir dal açar, bitmemiş refactor varsa onun dalına geçer; --scheduled,
                                 ayarda zamanlama yoksa ve PR başkasını bekliyorsa hiçbir şey yapmaz
  aw refactor pr <başlık>        dalı gönderir, PR'ı incelemeye açar veya günceller; açıklamayı standart girdiden okur
  aw refactor wait               refactor PR'ı için GitHub'ı bekler; Codex 15 dakikada başlamazsa veya yarım saat haber gelmezse bırakır
```
