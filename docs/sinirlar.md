---
title: Sınırlar
description: Neyin henüz kanıtlanmadığı, neyin yapılamadığı ve ileride neyin değişebileceği.
---

## Henüz denenmeyenler

Kurallar testlerle, rollerin ve kartların akışı gerçek Claude Code oturumlarıyla denendi; ayrıntısı [doğrulama raporunda](dogrulama.md). Şunlar gerçek hesap veya proje istediği için henüz kanıtlanmadı:

- Bir işin gerçek bir projede istekten sürüme kadar yürümesi. Testler GitHub'ın yerine geçen bir programla çalışır.
- Codex rollerinin (reviewer, documentation, refactor) gerçek bir ChatGPT hesabıyla çalışması.
- Onay kartının masaüstü uygulamasında ve bulut arayüzünde gösterilmesi.
- Production yayını.
- Portföy PR'ının gerçek sitede açılması.
- Zamanlanmış refactor görevinin claude.ai'de kendiliğinden çalışması.

Bunlar tamamlanana kadar rolleri küçük bir işle dene. Birleştirme kapısı tek başına gerçek projelerde kullanılıyor.

## Bilinen sınırlar

**Koruma**

- Ajanlar GitHub'da senin adınla çalışır. Kancalar yanlışlıkla veya kandırılarak sıra atlamayı durdurur, ama bilerek dolanan bir ajanı GitHub senden ayırt edemez. Kesin sınır, ajanın anahtarında olmayan yetkilerdir: production onayı ve dal koruması.
- Kanca bir komutu okur, çalıştırılan programın içine bakmaz. Rolün değiştirdiği dosyalar bu yüzden bitişte ayrıca denetlenir.
- Bu denetim projenin klasörünü ve onun içindeki diğer çalışma kopyalarını kapsar. Klasörün dışına ve Git'in kendi klasörüne (`.git`) bakılmaz. İzini bilerek gizleyen bir programı yakalamaz; ona karşı koruma, komutlara verdiğin izinler ve PR'daki denetimlerdir.
- Git'in yok saydığı dosyalardan yalnızca `.env*`, `CLAUDE.local.md`, `.mcp.json` ve bir rolün `!` kuralıyla kapatılan yerler denetlenir. Paketler ve derleme çıktısı denetlenmez. Bütünüyle yok sayılan bir klasördeki dosyayı korumak için kural onu yoluyla anmalıdır, örneğin `!secrets/key.json`.
- GitHub'daki otomatik Codex incelemesinin modeli ve eforu dışarıdan görülemez. Codex ayarlarından bakabilirsin.

**GitHub**

- Kişisel hesabın özel deposunda dal kuralı ücretli plan ister. CodeQL ve production onayı orada hiç sunulmaz, bu yüzden production yayını yalnızca herkese açık depodan yapılır.
- Herkese açık depoda iş kaydı, gereksinimler ve tasarım da herkese açıktır.
- Bir işin iki belgesi birlikte 65.536 karakteri geçemez. Geçerse iş bölünür.
- Dependabot PR'ları bir işe bağlı olmadığı için birleştirme sana kalır.
- PR açıldıktan sonra `master` ilerlediyse GitHub onu `master`'ın eski hâliyle karşılaştırabilir. Kapı o zaman `master`'da zaten olan bir `.github/` dosyasını PR'ın değişikliği sanıp sana sorar. `gh api -X PATCH repos/<sahip>/<depo>/pulls/<numara> -f base=master` listeyi tazeler.
- Bir oturum, başladığı projenin kurallarıyla çalışır. Orchestrator yeni bir depo açabilir ama sistemi aynı oturumdan oraya kuramaz.

**Oturumlar ve kota**

- `max` efor saklanamadığı için her yeni oturumda `/effort max` gerekir.
- Bir oturum tek işte çalışır, aynı kopyada tek rol yazar. Bir rol çalışırken o kopyada dal değişmez. İki işi aynı anda yürütmek için ikinci bir kopya aç.
- Token kaydına ana oturum ve GitHub'daki Codex incelemesi girmez. Aboneliğin kalan kotası okunamaz, tahmin de edilmez.
- Codex'e geçirdiğin bir rol ağa erişemez: bağımlılık kuramaz ve PR'daki bir yorumu kendisi cevaplayamaz. Yazdıklarını iş akışı commit eder ve projenin yerel Git kancaları (husky gibi) bu commit'te çalışmaz; denetimi GitHub yapar.
- Codex'in korumalı alanı yalnızca rol çalışırken geçerlidir. Yazdığı kodu sonra testlerle veya push kancasıyla çalıştıran komutlar bilgisayarında senin izinlerinle çalışır.
- Codex rolü bitince arkada bıraktığı programlar da kapatılır. macOS'ta kendini ayıran bir program, Windows'ta ise Codex'ten sonra kalan herhangi bir program çalışmaya devam edebilir.
- Onay yalnızca karttan verilir. Claude Duet'in oturuma ilettiği mesajı Claude Code senin onayın saymaz.

**Ölçme**

- [Rollerin ölçüldüğü](olcme.md) iş küçüktür. İki ayar da tam puan alıyorsa, büyük bir işteki farklarını göstermez.
- Security, devops ve refactor rolleri için ölçü yoktur.

**Doküman**

- Projede birden çok Mintlify sitesi varsa yalnızca köke en yakın olanı denetlenir.
- Sayfaların denetimi iş akışında yapılır. Elle değiştirdiğin sayfaları projenin CI'ı kendiliğinden denetlemez; `aw docs` bunu yapar.
- Mintlify, Türkçe harf taşıyan bir başlığa verilen iç bağlantıyı kırık sayabilir. Sayfaya bağlantı ver.

**Portföy**

- Site `<hesabın>/<hesabın>.github.io` deposunda olmalı. Başka bir adresteki site desteklenmez.
- Siteyi yalnızca o deponun GitHub'daki denetimleri derler ve dener. Denetimi olmayan sitede PR denenmemiş olur; sistem bunu sana yazar.
- Projelerin ayrı sayfası olmayan bir sitede önce o sayfanın düzeni tasarlanır. O zamana kadar yalnızca projenin kaydı güncellenir.

**Refactor**

- Zamanlanmış görev Claude'un bulutunda çalışır ve eklentiyi hesabından alır: [claude.ai/customize/plugins](https://claude.ai/customize/plugins). Modelini ve eforunu görevin sayfasında sen seçersin. Görev bir bulut oturumundan kurulduysa deposunu da orada sen eklersin, çünkü oturumdaki araç bunu yapamıyor.
- Rol, kullanılmayan bir bağımlılığı kaldırabilir ama hiçbirinin sürümünü yükseltmez. Eskiyenleri raporunda yazar; yükseltme ayrı bir iştir.

**Kapsam dışı**

- Yayından sonra sistemi izleyen bir operasyon ajanı, çok kişilik ekip ve kullanım paneli yoktur.
- Çalışan sağlayıcılar Claude ve ChatGPT abonelikleridir. API anahtarıyla çalışılmaz.

## İleride değişebilecekler

- **API ile çalışan ajanlar.** Yeni bir sağlayıcı, `scripts/codex.mjs` ile aynı işi yapan bir dosya ve `provider` için yeni bir değer ister. Rol metinleri, onaylar ve kapı aynı kalır. API ayrıca ücretlendirildiği için bu ayrı bir kararındır.
- **Başka bir orkestrasyon ortamı.** Roller düz metindir, iş kaydı GitHub'dadır, aşama GitHub'daki durumdan hesaplanır. Taşınacak olan yalnızca rolü başlatan ve denetleyen kısımdır: `scripts/hook.mjs` ve `scripts/aw.mjs`.
- **Ekip kullanımı.** Bugün yalnızca depo sahibinin açtığı iş ve verdiği onay geçerlidir. Başkalarının onaylaması için kimin neyi onaylayabileceği tasarlanmalıdır.
- **Kayıt biçimi.** Her iş kaydı bir sürüm numarası taşır. Biçim değişirse eski kayıt okunamaz sayılır ve hiçbir şey başlamaz; geçiş, açık işler bittikten sonra yapılmalıdır.
