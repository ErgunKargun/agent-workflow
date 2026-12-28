---
title: Sorun giderme
description: Bir şey durduğunda ne yazar, ne demektir, ne yapılır.
---

Önce iki komut: `aw doctor` kurulumu, `aw status 12` işi denetler ve sıradaki adımı yazar. Orchestrator'a "Kurulumu kontrol et" veya "İşler ne durumda?" demen de aynı şeydir.

## Rol başlamıyor

| Yazan | Ne yapılır |
|---|---|
| Ana oturumun eforu ..., ayarda ... yazıyor | `/effort max` yaz. Bu her yeni oturumda bir kez gerekir |
| Ana oturum ... ile çalışıyor, ayarda ... yazıyor | `/model claude-opus-5-6` yaz |
| Ana oturumun modeli okunamıyor | Claude Code eski: `claude update` |
| ... için geçerli ... onayı yok | Belge değişmiş veya onaylanmamış. Yeni kart iste |
| Bu kopyadaki ... onaylanan metin değil | Onaylanan metni almak için `aw resume 12`, değişikliği onaylatmak için yeni kart |
| ... hâlâ çalışıyor görünüyor | Bitmesini bekle. Oturum kapandığı için yarıda kaldıysa `aw runs end <kimlik>` |
| Rol başlarken bu kopyada başka bir dala geçildi | Aynı klasörde başka bir oturum dal değiştirmiş. `aw resume 12`, sonra rol yeniden başlatılır |
| Rol başlarken oturum başka bir işe geçti | Rol, başlatıldığı iş için `aw resume 12` ile yeniden başlatılır |
| Başka bir aw işlemi bir dakikadır bitmedi | Aynı klasördeki diğer oturumun komutu sürüyor. Biraz sonra yeniden dene |
| ... yalnızca kullanıcı isteyince çalışan bir rol, bitmiş bir çalışması sürdürülemez | Rol yeniden başlatılır ve izni sana sorulur |
| ... deneme sınırı doldu | Hata kanıtını oku. Devam etmek istersen `aw retry 12 <rol>`; portföy ve refactor çalışmasında numara yazılmaz |
| ... rolünün dosyası ayarla aynı değildi ve yeniden yazıldı | Bir mesaj daha yaz; Claude Code yeni dosyayı o zaman okur |
| Ayar geçersiz | Satırda hangi alanın neden yanlış olduğu yazar. Düzeltme PR ile gelir |
| agent-workflow kancası çalışamadı | Nedeni aynı satırda. GitHub'a ulaşılamıyorsa bir süre sonra yeniden dene |

Rol "... ile çalışmalıydı, çalışan model: ..." diye durduysa istek başka bir modele gitmiştir. Sonuç kullanılmaz ve sistem model seçmez. Aynı rolü yeniden deneyebilir veya başka bir modeli kendin seçebilirsin: `aw config set agents.<rol>.model <ad>`.

Alt ajanlar hiçbir projede başlamıyorsa bilgisayarda Node bulunamıyordur. `node --version` 22 veya üstünü göstermeli.

## Sistem hiç açılmıyor

- Oturum projenin klasöründe başlamalı. Birden çok depolu bir bulut oturumu üst klasörde açılır ve sistem orada çalışmaz; oturumu tek depoyla başlat.
- `.agentic/config.json` varsayılan dalda olmalı. Onu ekleyen PR birleşmeden sistem açılmaz.
- Bulutta eklenti hesabında açık olmalı: [claude.ai/customize/plugins](https://claude.ai/customize/plugins). Eklenti yeni oturumda görünür.

## PR birleşmiyor

`aw status 12` ilk eksik koşulu yazar. Ayrıntı, Actions sayfasındaki "Review gate" çalışmasının günlüğündedir: her açık PR için bir satır.

| Durum | Ne yapılır |
|---|---|
| İnceleme gelmiyor | Codex ayarlarında proje bağlı ve otomatik inceleme açık mı? Codex 15 dakika içinde başlamazsa `aw wait` durur ve PR'a bir kez `@codex review` yazılmasını önerir |
| "acceptance" başarısız | Çalışmanın özetinde kriter kriter tablo var. Testin adında kriterin numarası olmalı: `AC-12-1` |
| "security" başarısız | Özet, paketi ve düzeltilmiş sürümü yazar. Tarama bitmediyse "tamamlanamadı" yazar; o zaman işi yeniden çalıştır |
| Bir iş "action.yml" bulunamadı veya "unable to find version" diyor | İş akışında yazan `ErgunKargun/agent-workflow` sürümü o action'ı içermiyor. Hangileri olduğunu `aw doctor` yazar |
| Açığın düzeltilmiş sürümü yok | Kilit dosyasının yanına süreli bir istisna yazılabilir, örneği aşağıda. O dosyayı değiştiren PR'ı sen birleştirirsin |
| "Onaylanan belgelerle şu roller henüz bitmedi" | Bir rol bitmemiş veya belgeler sonradan değişip yeniden onaylanmış. O roller yeni metinle yeniden çalışır; bunu orchestrator başlatır |
| Kapı sana soruyor | PR'daki yorumda nedeni yazar. Uygunsa GitHub'da sen birleştir |
| "check" hiç çalışmadı | Zorunlu işin adı ile `checks` ayarı aynı mı? |
| Son açık yorumu kapattın, kapı bakmadı | GitHub bunu iş akışlarına bildirmez. Actions sayfasında "Review gate" iş akışını "Run workflow" ile başlat |

Bilinen bir açık için istisna, `osv-scanner.toml` dosyasında. Süresi bitince açık yeniden durdurur:

```toml
[[IgnoredVulns]]
id = "GHSA-xxxx-xxxx-xxxx"
effectiveUntil = 2027-03-01
reason = "Düzeltilmiş sürüm yok; bu fonksiyonu kullanmıyoruz"
```

## Komutlar

- **Komut reddedildi:** nedeni ve izinli biçimi aynı satırda yazar. Bir rol komutu düzeltip yeniden dener, senin bir şey yapman gerekmez.
- **Dalına geçilemedi, "untracked working tree files would be overwritten":** dalda, bu kopyada Git'in yok saydığı bir dosyayla aynı adda bir dosya var, örneğin `.env`. Git'in başka kopyası olmadığı için dosyana dokunulmadı. Onu başka bir yere taşı, sonra komutu yeniden çalıştır.
- **Yetkisi dışındaki dosyalar değişti:** bir komut veya rol, yazamayacağı bir dosyaya dokunmuş ya da dosyayı o sırada sen değiştirmişsin. Hiçbir şey kendiliğinden geri alınmaz. Değişiklik seninse söyle, değilse geri aldır.

## Birleştirmeden sonra

- **Testler başlamadı:** `aw test`. İş akışı yoksa `aw init` ekler.
- **Hata kaydı açıldı:** düzeltme aynı işin onayına dayanır, `aw fix 12 <kayıt>` dalını açar. Hata ortamdan geldiyse `aw test` ile yeniden dene; aynı test geçince kayıt kendiliğinden kapanır.
- **Hata kaydı testler geçtiği hâlde açık kaldı:** o test atlanmış, kaldırılmış veya adı değişmiş olabilir; yorumda yazar. Hatanın giderildiğinden eminsen kaydı GitHub'da sen kapat.
- **Sürüm kartı gelmiyor:** `aw release` engelleri tek tek yazar.
- **Production başarısız:** sürüm geçerli kalır. Çalışmanın sayfasında projenin geri alma adımları gösterilir.

## Claude ve Codex girişi

| Yazan | Ne yapılır |
|---|---|
| Claude Code aboneliğinle değil, ücretli bir yolla giriş yapmış | Hangi anahtar veya sağlayıcı olduğu satırda yazar. Onu `~/.claude/settings.json` dosyasından kaldır, sonra `claude auth login`. O zamana kadar model denenmez |
| Codex kurulu değil | `npm install -g @openai/codex` |
| Codex'te giriş yapılmamış | `codex login`, bulutta `codex login --device-auth` |
| Codex aboneliğinle değil, ücretli bir yolla giriş yapmış | `codex logout`, sonra `codex login` ve ChatGPT hesabı |
| Codex'te ... modeli yok | Satırda olanlar yazar. Hangisinin kullanılacağına sen karar verirsin |

## GitHub

- **gh ... hesabıyla çalışıyor:** işi yalnızca deponun sahibi açabilir. `gh auth switch` ile hesabı değiştir.
- **Kural veya CodeQL yok:** özel depoda dal kuralı ücretli GitHub planı ister, CodeQL ise kişisel hesapta yalnızca herkese açık depoda çalışır. Kuralı olmayan depoda dalı yalnızca kancalar ve kapı korur.
- **Bir yetki eksik:** [anahtarın izinlerini](kurulum.md) karşılaştır. Süresi dolmuş da olabilir.
- **Yeni depoya erişilemiyor:** anahtar yalnızca seçilen depoları görür. Yeni depoyu [anahtarın listesine](https://github.com/settings/personal-access-tokens) ekle.

## Doküman

- **Sayfalar denetlenemedi:** Mintlify'ın aracı indirilemedi veya çalışmadı. Node 22.20 ve npm'e erişim gerekir. Denetim olmadan doküman commit edilmez.
- **Kırık bağlantı eskiden beri var:** denetim bütün siteye bakar, bu yüzden eski bir hata da durdurur. Bağlantıyı düzelt veya dokümanı kayda geçir: `aw debt 12 <neden>`.

## Portföy

Sürüm bunlardan etkilenmez. Son denemenin nedeni `portfolio` etiketli kayıtta yazar, `aw portfolio` kaldığı yerden sürer.

| Yazan | Ne yapılır |
|---|---|
| Bu proje portföyde gösterilmiyor | `portfolio.enabled` kapalı veya depo özel. Özel depoyu göstermek istiyorsan ayarında `true` yazmalı |
| ... kopyalanamadı | Site deposuna erişim yok. Bulutta o depoyu oturuma ekle, bilgisayarda [anahtarın depo listesine](kurulum.md) |
| ... orada hiçbir denetim geçmedi. Sitenin derlendiği bilinmiyor | Site deposunda PR'ı deneyen bir GitHub Actions iş akışı yok veya çalışmamış. Birleştirmeden önce siteyi kendin dene ya da o depoya bir iş akışı ekle |
| Kopyada çözülmemiş çakışma var | Site bu arada aynı yerde değişmiş. Coder çözer, sonra yeniden `aw portfolio send` |
| Portföyün kopyası şu anda gönderiliyor | Gönderimin bitmesini bekle. Bitince kopya silinir; gönderilemediyse coder aynı kopyada sürer |
| Kopya hazırlandıktan sonra ... | Yeni sürüm çıkmış veya PR kapanmış. `aw portfolio` güncel kopyayı hazırlar |

## Refactor

| Yazan | Ne yapılır |
|---|---|
| refactor rolü kapalı, bu yüzden hiçbir şey başlamaz | "Refactor agent'ı aktif et" de. Zamanlanmış görev ayarı varsayılan daldan okur: ayarın PR'ını birleştir |
| Ayarda refactor için bir zamanlama yok | Görev duruyor ama ayar değişmiş. Görevi [sayfasında](https://claude.ai/code/routines) duraklat veya "haftalık çalışsın" de |
| Son refactor PR'ı hâlâ açık | Onu birleştir veya kapat. Sonraki çalışma yenisini başlatır |
| ... dalında başka bir çalışmanın commit'leri var | O dala dokunulmaz. Başka bir adla başlat: `aw refactor start <dal>` |

Görev çalışıyor ama rol başlamıyorsa görevin modeli veya eforu ayardakinden farklıdır. İkisini görevin sayfasında seçersin.

## İş kaydı bozulduysa

Kayıt, Issue'nun gövdesindedir ve elle değiştirilmez. Okunamıyorsa hiçbir rol başlamaz ve kapı bekler. GitHub'da Issue'nun düzenleme geçmişini aç ve son sağlam metni geri yükle.

"Kaydını şu anda başka bir kopya değiştiriyor" uyarısı, başka bir oturumun aynı kaydı yazdığını veya yazarken kapandığını gösterir. Kapandıysa Issue'da kalan 👀 bir dakika sonra sayılmaz; komutu yeniden çalıştır.

"Bu sırada başka bir kopyada değişti" uyarısında komut hiçbir şeyi kaydetmeden durmuştur, örneğin iki oturum aynı işi aynı anda başlatmıştır. `aw status 12` son durumu gösterir, `aw resume 12` işi bu oturumda sürdürür.
