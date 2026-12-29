# Kişisel ajan geliştirme sistemi: tasarım

**Durum:** 27 Aralık 2026'da onaylandı. Onaydan sonra Duet üzerinden onay seçeneği eklendi (bölüm 6). Aynı gün verdiğin iki kararla ayrı test deposu yerine `line` ve `line-server` kullanılır, bu deponun PR'larını da kapı birleştirir (bölüm 16).

## 1. Özet

Projelerinde Türkçe konuştuğun tek bir orchestrator olacak. İsteğini seninle netleştirecek, gereksinimi ve tasarımı sana onaylatacak, sonra işi rollere dağıtacak. Kod pull request (PR) olarak gelecek, Codex inceleyecek, koşullar tamamsa GitHub birleştirecek. Production yayını yalnızca senin onayınla yapılacak.

Bunun için bu depo genişletilecek: Claude Code eklentisi, PR'ları birleştiren GitHub Action ve proje şablonları. Ayrı sunucu, yeni panel ve ücretli API yok. Ana ortam senin bilgisayarın. İşin durumu GitHub'da durduğu için aynı iş bulut oturumunda kaldığı yerden devam eder.

### Onaylarken kabul ettiğin kararlar

İsteğinde açık kalan veya değiştirmeyi önerdiğim noktalar bunlar. Birini değiştirmek istersen numarasını yazman yeterli.

| # | Karar | Neden |
|---|---|---|
| 1 | **Onay, soru kartına basarak verilir.** Sohbete "onaylıyorum" yazmak onay kaydı oluşturmaz. Duet üzerinden onay ayrı bir seçenektir ve kapalı gelir (bölüm 6). | Yazılan mesajları okuyan kanca, başka ajanların mesajlarında da çalışıyor. Kartın cevabı ise senden gelir. |
| 2 | **Küçük işte tek kart çıkar.** Ayrı analyst, designer ve tester çalışmaz. CI, Codex incelemesi ve birleştirme koşulları aynen uygulanır. | Tek satırlık düzeltme için `max` eforda üç ajan çalıştırmak kotanı boşa harcar. |
| 3 | **İş başına dokuz dosya yerine iki belge** yazılır: `requirements.md` ve `design.md`. | Birlikte onaylanan bilgi bölünürse hangi dosyanın güncel olduğu belirsizleşir. İstediğin başlıkların hepsi bu iki belgede yer alır. |
| 4 | **PR önce taslak açılır.** Testler, güvenlik ve doküman aynı dalda bitince incelemeye açılır. | Codex incelemesi, PR incelemeye açılınca başlıyor. Böylece yarım iş için inceleme harcanmaz. |
| 5 | **Birleştirme koşulu GitHub'daki otomatik Codex incelemesidir.** Yerel Codex (Astra, `max`) yalnızca riskli işte ek olarak çalışır. | Otomatik incelemenin modelini ve eforunu GitHub'dan göremiyorum. Her PR'ı iki kez incelemek de isteğine aykırı. |
| 6 | **Ayar dosyası JSON** olur: `.agentic/config.json`. | Depo bağımlılık kullanmıyor ve Node'un hazır bir YAML okuyucusu yok. |
| 7 | **Kalıcı ayar değişikliği bir PR'dır, onu sen birleştirirsin.** Açık oturumda bir sonraki mesajından itibaren geçerli olur. | Ajan kendi ayarını tek başına kalıcı değiştiremesin. |
| 8 | **Kritik ve yüksek güvenlik açıkları** birleştirmeyi ve yayını durdurur. Orta ve düşük olanlar kaydedilir. | Kritik için bunu sen istedin, yüksek olanları ben ekledim. Ayardan değişir. |
| 9 | **Portföy ve refactor PR'larını sen birleştirirsin.** | Portföy deposunda birleşen her değişiklik hemen yayımlanıyor. Refactor'ün arkasında ise onaylanmış bir gereksinim yok. |
| 10 | **Doküman yayından önce tamamlanır.** DOCUMENTING aşaması RELEASE_READY'den önce gelir. | İsteğinde doküman yayından önce bitmeli deniyor, aşama listesinde ise sonra geliyordu. |
| 11 | **Sürüm çıkmadan önce de kart çıkar**, production yayını olmasa bile. | Sürüm herkese görünür. İstersen ayardan kapatılır. |

### Senin yapman gerekenler

Sırası gelince her birinin komutunu veya bağlantısını hazırlayacağım.

1. claude.ai'de Customize > Plugins altından bu depoyu marketplace olarak ekleyip eklentiyi açmak. Eklenti böylece hem bilgisayarında hem bulutta yüklenir.
2. Bilgisayarında bir kez `codex login` çalıştırmak. Bulutta Codex gerektiren her yeni oturumda tarayıcıdan bir kod onaylamak.
3. `v1` etiketini bilgisayarından göndermek, çünkü bulut oturumu etiket gönderemiyor. `master` korumasını buradan kuramazsam hazırladığım kural dosyasını GitHub ayarlarından içe aktarmak.
4. `gh` için dar yetkili bir GitHub anahtarı oluşturmak (bölüm 12). Production yayını olan projede GitHub'da kendini onaylayıcı yapmak.
5. Mintlify hesabı açıp depoyu bağlamak.
6. Geliştirme oturumlarında eforu `max` seçmek. Bu değer ayar dosyasına yazılamıyor (bölüm 5).

## 2. Amaç ve sınırlar

**Amaç.** Tek başına geliştirdiğin projelerde gereksinim, mimari ve production kararı sende kalsın. Aradaki iş senin takibine gerek kalmadan ve kanıtlı biçimde ilerlesin.

**Başarı ölçütü.** İstediğin 15 senaryo `line` ve `line-server` projelerinde çalışır ve sonuçları bağlantılarıyla raporlanır. Bir iş bilgisayarda başlayıp bulutta bitebilir.

**İlk sürümde olmayanlar**

- Operasyon (SRE) ajanı, çok kişilik ekip kullanımı, ayrı orkestrasyon servisi, kullanım paneli.
- API anahtarıyla çalışan model sağlayıcıları. Bağlanacakları yer hazır olur (bölüm 14).
- Aynı işin kodlama görevlerini paralel yürütmek.
- Özel (private) depolarda otomatik production yayını.

**Çalışsa bile başarısızlık sayacağım durumlar**

- Küçük bir düzeltme için uzun soru listesi veya beş ayrı ajan.
- Ayardakinden farklı bir modelin haber verilmeden çalışması.
- Kanıtı gösterilmeyen "tamamlandı".
- Duran bir işin neden durduğunun ve senden ne beklendiğinin belli olmaması.

**Değişmeyen kurallar.** Bu deponun `AGENTS.md` dosyası geçerli kalır: bağımlılık eklenmez, her yeni koşulun testi yazılır, durum okunamıyorsa PR birleştirilmez. `master`'a doğrudan push yapılmaz, zorunlu denetim atlanmaz, gizli bilgi loglara yazılmaz.

## 3. Bir iş nasıl ilerler

```text
Sen           Kullanıcı e-posta adresini değiştirebilsin.
Orchestrator  Kodda e-posta aynı zamanda giriş adı. İki sorum var:
              1. Yeni adres doğrulanana kadar eskisiyle giriş sürsün mü?
              2. Eski adrese bilgi mesajı gitsin mi?
Sen           İkisi de evet.
Orchestrator  #12 hazır: 4 gereksinim, 7 kabul kriteri, 2 varsayım, 1 risk.
              [ Onayla ]   [ Değişiklik istiyorum ]
              ...
Orchestrator  Tasarım hazır: iki seçenekten A'yı öneriyorum. 5 görev var, doküman güncellenecek.
              [ Onayla ]   [ Değişiklik istiyorum ]
              ...
Orchestrator  #12 birleşti. 7 kabul kriterinin 7'si testle doğrulandı. Sürüm 1.3.0 çıksın mı?
              [ Onayla ]   [ Şimdi değil ]
```

| Adım | Kim yapar | Ne çıkar |
|---|---|---|
| 1. Keşif | orchestrator, analyst | Depo okunur, eksikler tek seferde sorulur, `requirements.md` yazılır |
| 2. Gereksinim onayı | **sen** | Onay kaydı |
| 3. Tasarım | designer | `design.md`: seçenekler, kararlar, görevler, test ve doküman etkisi |
| 4. Tasarım onayı | **sen** | Onay kaydı |
| 5. Kodlama | coder | Güncel `master`'dan dal. İlk commit onaylanan iki belge, sonra kod ve birim testleri |
| 6. Taslak PR | tester; gerekirse security, documentation, devops | Gereksinimden türetilen testler, doküman, CI sonucu |
| 7. İnceleme | Codex (GitHub), coder | Bulgu kodda doğrulanır, sonra düzeltilir veya gerekçesiyle cevaplanır |
| 8. Birleştirme | birleştirme kapısı | Son commit için bütün koşullar tamamsa squash birleştirme |
| 9. Birleştirme sonrası test | GitHub Actions | Geniş test takımı. Hata varsa kanıtlı Issue |
| 10. Yayın | iş akışı, **sen** | Sürüm. Production varsa GitHub'da ayrıca onayın |
| 11. Portföy | coder, **sen** | Portföy deposunda PR |

**Sorular.** Orchestrator önce depoyu okur. Yalnızca cevabı sonucu değiştiren soruları sorar ve bunları gruplar. Kalan boşlukları varsayım olarak yazar; varsayımlar onay kartından önceki özette görünür. Dayanağı olmayan iş kararını analyst kendisi vermez, açık soru olarak yazar.

**Küçük iş.** Tek davranışı değiştiren, veri modeline, dış arayüze, bağımlılığa ve güvenliğe dokunmayan iş küçüktür. Orchestrator iki belgeyi kısa biçimde kendisi yazar ve tek kartta onaya sunar. Kabul testlerini coder yazar. Kartta hangi adımların atlandığı yer alır; uygun bulmazsan "Değişiklik istiyorum" dersin ve iş normal yoldan gider.

**Tasarım bozulursa.** Kodlama sırasında tasarımı değiştiren bir sorun çıkarsa coder durur ve designer belgeyi günceller. Metin değiştiği için eski onay düşer, yeni kart gelir.

**PR açıklaması.** İstediğin yedi başlığı taşır: özet, gereksinim numaraları, teknik değişiklik, yapılan testler, bilinen riskler, bozucu değişiklikler, doküman etkisi.

**Yeni depo.** İş yeni bir depo gerektiriyorsa orchestrator adını ve görünürlüğünü sorar, onayınla boş bir depo açar. Yetkisi yetmezse adı doldurulmuş GitHub formunun bağlantısını verir; bulutta formu her zaman sen doldurursun. Sistem orada açtığın yeni bir oturumda kurulur, çünkü bir oturum başladığı projenin kurallarıyla çalışır. `master` koruması için hazırladığı kural dosyasını GitHub'da sen içe aktarırsın, çünkü ajanın o yetkisi yoktur.

## 4. Parçalar

| Parça | Görevi |
|---|---|
| Orchestrator talimatı | Konuştuğun ana oturuma, oturum başında eklenir |
| Roller | Dokuz rolün talimatı. Claude rolleri alt ajan, Codex rolleri `codex exec` ile çalışır |
| Kancalar | Aşama, model, yetki ve onay kurallarını modelin takdirine bırakmadan uygular |
| `aw` komutu | Ayar, iş kaydı, durum, devam etme ve kurulum denetimi. Orchestrator çalıştırır, sen de çalıştırabilirsin |
| Birleştirme kapısı | Bugünkü GitHub Action'ın genişletilmiş hâli |
| Denetim action'ları | `acceptance` her kabul kriterinin geçen bir testini arar, `security` bağımlılık ve gizli bilgi tarar, `post-merge` birleştirmeden sonraki hatayı kayda geçirir, `release` sürümü çıkarır |
| Şablonlar | Projeye kurulan iş akışları, PR şablonu, Dependabot ayarı ve `.agentic/config.json` |

**Orchestrator neden ana oturum?** Alt ajanlar seninle konuşamıyor. Claude Code'un `agent` ayarını da denedim. Ajan dosyasındaki efor ana oturuma uygulanmıyor; eklenti yüklü değilse oturum uyarı vermeden sıradan Claude olarak açılıyor. Talimatı oturum başlangıcındaki kanca verince bu sorunlar kalmıyor. Konuşma özetlendiğinde talimat yeniden eklenir. Kancanın ekleyebildiği metin 10.000 karakterle sınırlı olduğu için ayrıntılar beceri dosyalarında durur. Bu yol bulutta da çalışıyor: kurulu `superpowers` eklentisi aynı yöntemi kullanıyor.

```text
agent-workflow/                     bu depo
  decide.mjs  gate.mjs  action.yml    birleştirme kapısı
  actions/                            acceptance, security, post-merge ve release action'ları
  scripts/                            aw, kancalar, Codex bağdaştırıcısı; kuralları action'lar da buradan alır
  roles/                              orchestrator ve dokuz rolün talimatı
  hooks/hooks.json                    kanca bağlantıları
  defaults.json  skills.json          varsayılan ayarlar, beceri kaydı
  skills/                             kurulum, PR döngüsü, yayın, portföy, refactor
  templates/  evals/  docs/  test/

proje/                              sistemin kurulduğu depo
  .agentic/config.json                yalnızca varsayılandan farklı ayarlar
  .agentic/work/12/                   onaylanan requirements.md ve design.md
  .claude/settings.json               model koruması ve başlangıç eforu
  .github/workflows/                  ci, review-gate, label, post-merge, release
  AGENTS.md                           proje ve inceleme kuralları
  docs/                               Mintlify sayfaları
```

- `.agentic/config.json` bulunmayan depoda kancalar hiçbir şey yapmadan çıkar. Diğer projelerin etkilenmez.
- Bütün betikler Node ile yazılır; bash ve `jq` gerekmez. Windows, macOS ve Linux'ta aynı komut çalışır.
- Eklentide `bin/` klasörü olmaz, çünkü claude.ai bu klasörü taşıyan eklentiyi kurmuyor. `aw` komutunun tam yolunu oturuma başlangıç kancası bildirir.
- Codex'in resmî Claude Code eklentisi otomatik akışta kullanılmaz: `max` eforu kabul etmiyor ve inceleme komutunu model başlatamıyor. Elle kullanmak için kurulu kalabilir.

### Kancalar neyi zorunlu kılar

| Olay | Kontrol |
|---|---|
| Oturum başlar | Ayarı doğrular, rol dosyalarını üretir, orchestrator talimatını ve açık işleri ekler |
| Rol başlatılır | Rol kayıtlı ve açık mı, rol dosyası ayarla aynı mı, çağrıda başka model veya efor istenmiş mi, gereken onaylar geçerli mi, yazan başka rol var mı, deneme sınırı doldu mu, ana oturum doğru model ve eforda mı |
| Araç kullanılır | Alt ajanın gerçek modeli ve eforu ayarla aynı mı, süresi doldu mu; orchestrator veya rol yetkisi dışındaki bir dosyaya mı yazıyor. Bitmiş bir rol sürdürülüyorsa başlangıç kontrolleri yeniden yapılır, yetkisi işin bugünkü hâline göre belirlenir ve kayıtta yeniden çalışıyor görünür. Oturum başka bir işe geçtiyse veya rol yalnızca sen isteyince çalışıyorsa (`manual`) bitmiş rol sürdürülemez, yeniden başlatılır |
| Komut çalışır | `master`'a push, force push, PR birleştirme, koruma ayarı, onaysız sürüm, production onayı ve onay kaydını elle yazma engellenir. `sudo` veya `timeout` gibi başka bir programın arkasındaki komut da okunur; hangisinin çalışacağı anlaşılmıyorsa komut reddedilir. Yeni Issue'nun metni komutta açık yazılır, çünkü dosyadan gelen metin hazır onaylı bir kayıt olabilir. Rol, `&` veya `setsid` gibi bir yolla arkada program bırakamaz |
| Ana oturumun komutu biter | Komut, orchestrator'ın yazamayacağı bir dosyayı değiştirdiyse bunu ona söyler. Değişikliği kendisi geri almaz, çünkü kullanıcı da yapmış olabilir. Arka planda süren komuta bittiği kesinleşene kadar her mesajda ve biterken bakılır |
| Onay kartı açılır ve cevaplanır | Kart doğru metne mi ait; cevap "Onayla" ise kaydı yazar |
| Rol biter | Yetkisi dışında bir dosya değiştiyse veya arka planda başlattığı komut sürüyorsa rolü en çok iki kez düzeltmeye gönderir, düzelmezse sonucu reddeder. API hatasıyla duran rolün hatasını olduğu gibi bildirir. Süre, model, efor ve varsa token sayısını kaydeder |

Bitişte ve ana oturumun komutundan sonra Git'in gösterdiği her değişikliğe bakılır. Git'in yok saydığı dosyalardan yalnızca şunlar sayılır: `.env*`, `CLAUDE.local.md`, `.mcp.json` ve bir rolün `!` ile başlayan kuralla dışında tutulduğu yerler, örneğin `.claude/`. Paketlere ve derleme çıktısına bakılmaz, çünkü onları her test değiştirir. Bütünüyle yok sayılan bir klasörün içinde bu yüzden yalnızca orayı anan bir kural sayılır, örneğin `!secrets/key.json`; `!LICENSE*` gibi her klasörde geçerli bir kural orada sayılmaz. Projenin klasörü içindeki diğer çalışma kopyalarına da bakılır; orada o sırada başka bir oturumun rolü çalışıyorsa onun yazabildiği dosyalar sorun sayılmaz. Silinen bir kopyadan, başka yerde bulunmayan iş aranır: commit edilmemiş değişiklikler ve asıl klasörde aynısı olmayan `.env` gibi dosyalar. Bu klasörün dışında kalan kopyalara bakılmaz. Rol çalışırken açılan bir kopyadaki yok sayılan dosyalar da sayılmaz, çünkü onları oraya Claude Code koyar. Bir izin sorusuna "bir daha sorma" dediğinde `.claude/settings.local.json` dosyasına eklenen izin rolün sonucunu bozmaz; ana oturum bunu bir kez duyar ve sana söyler.

Bu denetim yanlışlıkları ve talimat dışına çıkan bir rolü yakalar, korumalı alan değildir. İzini bilerek gizleyen bir programı görmez: Git'in kendi klasöründeki kancalara ve ayara bakılmaz (onları `npm install` ile kurulan araçlar da değiştirir), Git'e "bu dosyayı değişmemiş say" denirse Git onu göstermez. Böyle bir değişikliğin `master`'a gitmesini PR'daki inceleme ve denetimler engeller; bilgisayarındaki etkisine karşı koruma, komutlara verdiğin izinlerdir.

Codex rolleri kancalardan geçmez; aynı kontrolleri onları başlatan `aw` yapar. Rol önce yerini ayırır, dosyaların hâline ondan sonra bakar; aynı anda başlayan iki yazan rolden yalnızca ilk yer ayıran çalışır. Yazdıklarını `aw`, projenin yerel Git kancalarını çalıştırmadan commit eder; yoksa kancalar o dosyaları korumalı alanın dışında çalıştırabilirdi. Codex bitince arkada bıraktığı programlar da kapatılır. Linux'ta kendini ayıran programı da Codex'in korumalı alanı kapatır (Codex 0.180.0 ile denendi). macOS'ta kendini ayıran bir program, Windows'ta ise Codex'ten sonra kalan herhangi bir program çalışmaya devam edebilir; bunlar kapatılmaz.

Kanca çökerse veya Node bulunamazsa rol başlatılmaz ve nedeni yazılır; okuma ve konuşma etkilenmez. Claude Code, süresi dolan bir kancanın çağrısını engellemez. Bu yüzden kanca bir dakikalık süresinden önce kendisi durur ve rol başlatmayı, dosya yazmayı, komutu ve onay kartını reddeder. Node'un bulunamaması, eklentinin açık olduğu diğer depolarda da alt ajan başlatmayı durdurur. Bu davranış ve kancanın gerçek modeli görebilmesi için Claude Code 2.1.345 veya daha yeni bir sürüm gerekir.

## 5. Roller, modeller ve ayar

| Rol | Model | Efor | Yazabildiği yer | Çalışma biçimi |
|---|---|---|---|---|
| orchestrator | `claude-opus-5-6` | max | İş kaydı ve küçük işin belgeleri | Ana oturum |
| analyst | `claude-opus-5-6` | max | `requirements.md` | Alt ajan |
| designer | `claude-opus-5-6` | max | `design.md` | Alt ajan |
| coder | `claude-opus-5-6` | xhigh | İş dalı; kabul testleri ve korunan dosyalar hariç | Alt ajan |
| reviewer | `gpt-6.3-astra` | max | Yok | GitHub'da otomatik; riskli işte ayrıca yerel Codex, salt okunur |
| tester | `claude-opus-5-6` | max | Test dosyaları | Alt ajan |
| security | `claude-opus-5-6` | max | Yok | Alt ajan |
| documentation | `gpt-6.3-astra` | xhigh | Doküman dosyaları | Yerel Codex |
| devops | `claude-opus-5-6` | xhigh | `.github/` ve derleme dosyaları | Alt ajan |
| refactor | `gpt-6.3-astra` | xhigh | Kendi dalı | Yerel Codex, **kapalı** |

Hiçbir rol kendi altında ajan başlatamaz; tester da tek ajandır. Bir işte aynı anda yalnızca bir yazan rol çalışır, salt okuyan roller birlikte çalışabilir. İki işi aynı anda yürütmek için ikinci oturumu `Worktree` açık başlatırsın; bulut oturumları zaten ayrı kopyada çalışır.

**Riskli iş.** Kimlik, yetki, ödeme, kişisel veri, veri taşıma, gizli bilgi veya CI değişikliği içeren ya da dış arayüzü bozan iştir. Designer bunu belgede belirtir; ayardaki yol listesi de işi riskli sayabilir.

### Ayar dosyası

```json
{
  "version": 1,
  "agents": {
    "coder": { "effort": "xhigh", "timeoutMinutes": 60, "retries": 2, "maxTurns": 80 },
    "refactor": { "enabled": false, "schedule": "weekly" }
  },
  "cloud": { "agents": { "documentation": { "timeoutMinutes": 40 } } },
  "checks": ["check", "security", "acceptance"],
  "security": { "blockAt": "high" },
  "release": { "enabled": true, "production": false, "rollback": "docs/rollback.md" },
  "portfolio": { "enabled": true }
}
```

- Rol alanları: `provider` (`anthropic` veya `openai`), `model`, `effort`, `enabled`, `tools`, `write`, `timeoutMinutes`, `retries`, `maxTurns`, `mode` (`auto`, `manual`, `scheduled`), `approval`.
- Öncelik sırası: eklentinin varsayılanları, proje ayarı, `local` veya `cloud` bölümü, en son oturumun geçici ayarı. Sonraki öncekini ezer.
- Alt ajan dosyaları her oturum başında bu ayardan `.claude/agents/` altına üretilir ve commit edilmez. Böylece ayar ile çalışan ajan birbirinden ayrılamaz. Projede aynı adla elle yazılmış bir ajan varsa üzerine yazılmaz, hata verilir.
- Bilinmeyen alan, model veya efor bulunursa hiçbir rol başlamaz ve hata tam olarak gösterilir. Codex modelleri kurulu CLI'ın listesinden, Claude modelleri küçük bir gerçek çağrıyla kontrol edilir. Bunu `aw doctor` ve modeli veya eforu değiştiren `aw config set` yapar.
- `checks`, `security` ve `release` projenin tamamı için yazılır; bilgisayar ve bulut için ayrı değer alamaz. Sürüm onayı ayardan kapatılamaz.
- `approvals.duet`, Duet üzerinden onayı açar (bölüm 6). Yalnızca birleştirdiğin bir PR ile açılabilir, oturum içinden açılamaz.
- Roller ayar dosyasını değiştiremez. Orchestrator ayarı yalnızca sen isteyince `aw config set` ile değiştirir ve her seferinde izin sorusu çıkar. Değişiklik yalnızca o oturumda geçerlidir. Çalışmayan bir model veya efor kaydedilmez, eskisi kalır.
- `aw config publish` oturumun ayarını kalıcı yapan PR'ı açar. Kapı bu PR'ı kendiliğinden birleştirmesin diye `hold` etiketi koyar.
- Kancalar, `aw`, kapı ve CI, ayarı `master`'dan okur. Ne bir PR ne de çalışma kopyasındaki bir değişiklik kuralı gevşetebilir.

### Model sessizce değişmesin

| Değişebileceği yer | Önlem |
|---|---|
| Orchestrator, rolü başlatırken başka bir model veya efor verir | Kanca çağrıyı reddeder |
| Claude modeli hesabında açık değil | `CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK=1`; yedek model tanımlanmaz |
| Güvenlik sınıflandırıcısı isteği eski bir modele aktarır. En çok security rolünde beklenir | `switchModelsOnFlag: false` |
| Codex isteği başka modele yönlendirir | Codex bunu çıktısında `model rerouted` olarak bildiriyor; bağdaştırıcı sonucu geçersiz sayar |
| Beklenmeyen başka bir neden | Kanca, alt ajanın ilk araç kullanımında gerçek model ve eforu ayarla karşılaştırır |

Hepsinde iş durur, sorun açıkça yazılır ve senden karar istenir. İstersen rolün modelini kendin değiştirirsin; sistem senin yerine seçmez.

**Orchestrator'ın eforu.** `max`, ayar dosyasına yazılamıyor; yazılabilen en yüksek değer `xhigh`. Oturum `xhigh` ile başlar. Kanca farkı görürse rol başlatmaz ve `/effort max` yazmanı ister. Terminalde `claude --effort max` ile de açabilirsin. `CLAUDE_CODE_EFFORT_LEVEL` değişkeni kullanılmaz, çünkü bütün alt ajanların eforunu ezer.

### Konuşarak verebileceğin komutlar

| Sen dersin | Çalışan komut |
|---|---|
| "Ajanları ve modellerini göster" | `aw agents` |
| "Reviewer'ın modelini değiştir" | `aw config set agents.reviewer.model ...` |
| "Coder'ın eforunu max yap" | `aw config set agents.coder.effort max` |
| "Security ajanını kapat" | `aw config set agents.security.enabled false` |
| "Bu ayar kalıcı olsun" | `aw config publish` |
| "Hangi roller çalıştı?" | `aw runs` |
| "İşler ne durumda?" | `aw status` |
| "12 numaradan devam et" | `aw resume 12` |
| "Bu iş ne kadar kullandı?" | `aw usage 12` |
| "Kurulumu kontrol et" | `aw doctor` |

## 6. İş kaydı, onaylar ve aşamalar

### İş kaydı

Her iş bir GitHub Issue'dur. Numarayı GitHub verdiği için bilgisayar ve bulut aynı kimliği üretemez. #12 numaralı işte gereksinimler `REQ-12-1`, kabul kriterleri `AC-12-1`, iş kuralları `BR-12-1` biçiminde numaralanır. Dal adı `feature/REQ-12-e-posta-degistirme` olur. Hata düzeltmeleri `fix/34-...`, diğerleri `chore/...` ve `docs/...` kullanır.

Issue'nun gövdesinde iki belge ve gizli bir durum bloğu bulunur:

```json
{
  "v": 1,
  "type": "feature",
  "branch": "feature/REQ-12-e-posta-degistirme",
  "approvals": {
    "requirements": { "sha256": "9f2c...", "at": "2026-12-27T10:15:00Z" },
    "design": { "sha256": "41ab...", "requirements": "9f2c...", "at": "2026-12-27T11:02:00Z" }
  },
  "runs": [{
    "id": "a27755a40bed01cab", "role": "coder", "model": "claude-opus-5-6", "effort": "high", "version": "5d0c81e3f7a2", "startedAt": 1798343070372, "commit": "4f1c...", "minutes": 14, "failed": false,
    "tokens": { "in": 20727, "cached": 87749, "out": 3051 }, "env": "local"
  }],
  "retried": {},
  "blocked": null,
  "earlier": { "pull": 11, "head": "88d0..." },
  "fixes": { "number": 15, "label": "defect", "since": 1798350000000, "pull": 13 },
  "manual": { "sha256": "9f2c...", "commit": "c07e...", "at": "2026-12-27T15:40:00Z" }
}
```

`earlier`, dalın bu işten önceki son PR'ıdır: tek dala gönderebilen bir oturum aynı dalı arka arkaya işlerde kullanır, işin PR'ı ise yalnızca bundan sonrakiler arasında aranır. `fixes`, birleşmiş işin sonradan düzeltilen kaydını gösterir. `manual`, `[elle]` işaretli kriterleri hangi metin ve hangi commit için kontrol ettiğini söyler; metin veya birleşen commit değişince geçerliliği biter. Üçü de gerekmedikçe yazılmaz.

Tasarım onayı, o günkü gereksinim metnine de bağlıdır; gereksinim değişirse ikisi birden düşer. Her çalışma, rolün başlarken bulduğu iki belgenin sürümünü taşır (`version`, metinlerin özetinden). Belgeler değişip yeniden onaylanırsa eski sürümle biten roller bitmiş sayılmaz, yeniden çalışır; o zamana kadar kapı da birleştirmez. İş boyu, risk ve doküman etkisi burada durmaz, onaylanan `design.md` dosyasının başından okunur. İş kapanırken Türkçe özet üçüncü bölüm olarak eklenir.

Rol başlarken `runs` listesine girer, bitince süresi, sonucu ve token sayısı yazılır. `commit`, rolün başlarken gördüğü commit'tir; o sırada commit edilmemiş dosya varsa boş kalır. Başarısızlığın nedeni yazılmaz, çünkü dosya adı taşıyabilir ve public depoda herkes okur. Durum ve onay için yalnızca depo sahibinin açtığı Issue'nun gövdesi okunur; yorumlar hiçbir zaman onay sayılmaz. Tanınmayan bir `v` sürümü okunamaz kabul edilir: hiçbir rol başlamaz, kapı bekler.

Bilgisayarındaki ve buluttaki iki oturum aynı kaydı değiştirirken birbirinin yazdığını silmez. GitHub bir Issue metnini "arada değişmediyse yaz" diye güncelletmediği için kaydı değiştiren önce Issue'ya 👀 koyar, kaydı yeniden okuyup yazar ve emojiyi kaldırır. GitHub aynı hesabın aynı emojisini bir kez tuttuğu için ikinci kopya sırasını bekler. Yarıda kalan bir oturumun bıraktığı 👀 bir dakika sonra sayılmaz. Dal açma ve işi kapatma gibi adımlar, kararını verdikleri bilgi o sırada başka bir kopyada değiştiyse durur ve durumu yeniden okumanı söyler. Böylece iki kopya aynı iş için iki dal açamaz. Bu yüzden kaydı yalnızca deponun sahibinin hesabı değiştirebilir.

Aynı klasörü kullanan iki oturumda dal açan, dala geçen ve PR gönderen adımlar sıraya girer. Bir rol çalışırken klasörde dal değişmez, çünkü rol başka işin dosyalarını okur ve commit'ini başka işin dalına yapardı. Rolün başlangıç kontrolünden sonra dal değişmiş veya oturum başka bir işe geçmişse rol başlamaz.

`aw` kaydı değiştirmeden hemen önce yeniden okur ve aynı bilgisayardaki yazmaları sıraya koyar. GitHub'a ulaşılamazsa rolün kaydı bilgisayarda kalır ve `aw status` dahil sonraki komutta eklenir. O zamana kadar durum, bu bilgisayardaki kaydı da sayar; biten rol yeniden başlatılmaz. GitHub gövdeyi 65.536 karakterle sınırlıyor; iki belge sığmıyorsa `aw` işi bölmeni ister.

| Belge | Başlıklar |
|---|---|
| `requirements.md` | Amaç ve kullanıcılar, bugünkü davranış, gereksinimler, kabul kriterleri, iş kuralları, güvenlik, performans, veri, dış entegrasyonlar, eşzamanlılık, uyumluluk, hata ve sınır durumları, kısıtlar, varsayımlar, açık sorular, riskler, kapsam dışı, bitiş tanımı |
| `design.md` | Etkilenen parçalar, seçenekler ve mimari kararlar (ADR), arayüz ve veri değişikliği, geçiş ve geri alma, görevler, bağımlılık etkisi, doküman etkisi, risk düzeyi |

Her görev ilgili gereksinimi, dosyaları, sırasını, testini, riskini ve bitiş koşulunu yazar. `design.md` başında makinenin okuduğu üç satır bulunur: iş boyu, risk düzeyi, doküman etkisi. İş belgeleri Türkçe olur. Kod, test ve proje dokümanı projenin kendi diline uyar.

### Onay nasıl kaydedilir

1. `aw card` belgeyi denetler, Issue'ya yazar ve kartı hazırlar. Karttaki sayıları (gereksinim, kabul kriteri, varsayım, risk, açık soru) belgeden kendisi sayar.
2. Orchestrator kartı açmak isteyince kanca Issue'yu yeniden okur. Tasarım kartı, tasarımla birlikte cevapladığı gereksinimlerin metnine ve onayına da bağlıdır. Metin aynıysa soruyu ve seçenekleri kendisi yazar; orchestrator'ın yazdığı soru veya önceden doldurduğu cevap sana ulaşmaz. Metin değişmişse veya hazırlanmış kart yoksa "Onayla" seçenekli soru açılmaz.
3. "Onayla" dersen ve metin o sırada da değişmemişse kanca onayı SHA-256 parmak iziyle Issue'ya yazar. Başka her cevap değişiklik isteği sayılır. Orchestrator'ın bu kaydı kendisinin yazması engellenir.
4. Metin sonradan değişirse parmak izi tutmaz ve onay kendiliğinden düşer. Satır sonu farkları parmak izini etkilemez.

### Duet üzerinden onay

Bu yol kapalı gelir ve `approvals.duet` ayarıyla açılır. Resmî belgeler, oturumun soru kartını Duet içinden cevaplamanın bir yolunu yazmıyor. Duet oturuma mesaj gönderebiliyor, ama Claude Code bu mesajı senin onayın saymıyor. Bu yüzden ayrı bir yol kullanılır:

1. Orchestrator kart açıp beklemez. Özeti ve belgenin o anki metnine bağlı, tek kullanımlık bir kodu yazıp durur. Kart açıkken oturum gelen mesajı işleyemediği için bu gerekli.
2. Duet'e onayladığını söylersin, Duet kodu oturuma iletir.
3. Kanca onayı üç koşul birlikte sağlanırsa kaydeder: Claude Code göndereni Duet olarak işaretlemiştir, kod güncel metne aittir ve daha önce kullanılmamıştır. Kayda `"via": "duet"` yazılır.

Bu yol yalnızca gereksinim ve tasarım onayı içindir. Sürüm, production onayı ve PR birleştirme Duet'ten yapılmaz.

**Bedeli:** Duet de bir yapay zekâdır ve seni yanlış anlayabilir. Ona oturumlara sormadan mesaj gönderme izni verdiysen onayla arana başka bir kontrol girmez. Yol bu yüzden kapalı gelir.

3. adımda bunu senin Duet'inle denerim. Kancaya gelen belgelenmiş alanlar arasında gönderen bilgisi yok, bu yüzden sonucu şimdiden söyleyemem. Gönderen güvenilir biçimde ayırt edilemezse seçenek eklenmez, onay kartta kalır.

### Aşamalar

Aşama saklanmaz, GitHub'daki gerçeklerden hesaplanır: geçerli onay, dal, PR, inceleme, denetim, Issue ve sürüm. Hesabı tek bir saf fonksiyon yapar ve testlerle doğrulanır. Bu yüzden bilgisayar ve bulut aynı cevabı verir; yarıda kalan bir işlem yanlış bir kayıt bırakmaz.

| Aşama | Giriş | Çıkış | Gereken çıktı veya onay | Takılırsa |
|---|---|---|---|---|
| DISCOVERY | İş açık, geçerli gereksinim onayı yok | Kart onaylanır | `requirements.md`, **senin onayın** | Cevabını bekler |
| REQUIREMENTS_APPROVED | Gereksinim onayı geçerli, tasarım yok | Designer başlar | Onay kaydı | Metin değişirse DISCOVERY |
| DESIGNING | Tasarım yazılıyor veya onaysız | Kart onaylanır | `design.md`, **senin onayın** | Gereksinim eksikse DISCOVERY |
| DESIGN_APPROVED | İki onay geçerli, dal yok | Dal açılır | Güncel `master` | Çalışma kopyası temiz değilse durur |
| IMPLEMENTING | Dal var, PR yok | Yerel denetimler geçer, taslak PR açılır | Kod ve birim testleri | Tasarım sorunu varsa DESIGNING |
| PR_OPEN | PR taslak | Rollerin işi biter, PR incelemeye açılır | Kabul testleri, doküman | Coder düzeltir |
| REVIEWING | Son commit incelenmedi | İnceleme sonucu gelir | Codex sonucu | Codex 15 dakika içinde başlamazsa bir kez `@codex review` yazılır, yine gelmezse BLOCKED |
| CHANGES_REQUESTED | Açık bulgu var | Bulgular kapanır | Düzeltme commit'i veya gerekçe | On turdan sonra sana sorar |
| CI_VALIDATION | İnceleme temiz, denetimler bitmedi | Zorunlu denetimler geçer | `verification.json` | Coder veya devops düzeltir |
| READY_TO_MERGE | Bütün koşullar tamam | Kapı birleştirir | Korunan dosya varsa **sen** | `hold` etiketi durdurur |
| MERGED | PR birleşti, sonraki test başlamadı | `post-merge` başlar | Squash commit | İş akışı yeniden başlatılır |
| POST_MERGE_TESTING | `post-merge` sürüyor veya başarısız | Testler geçer | Test raporu | `defect` Issue'su ve düzeltme dalı |
| DOCUMENTING | `docs-debt` Issue'su açık | Doküman PR'ı birleşir | Doküman | Yayın bekler |
| RELEASE_READY | Testler geçti, `defect` ve `docs-debt` yok | Sürüm çıkar | Sürüm notu, **senin onayın** | Engelleyen kayıtlar listelenir |
| DEPLOYING | Production işi bekliyor veya sürüyor | Yayın doğrulanır | **GitHub'da senin onayın** | Geri alma adımları gösterilir |
| PORTFOLIO_UPDATING | Sürüm var, portföy güncel değil | Portföy PR'ı birleşir | **Sen birleştirirsin** | Yayını etkilemez, sonra yeniden denenir |
| COMPLETED | Açık adım kalmadı | Issue kapanır | Türkçe iş özeti | |
| BLOCKED | Kayıtta engel nedeni var | Neden kalkar | Neden ve senden beklenen | Kendiliğinden denenmez |
| FAILED | Deneme sınırı doldu | "Devam et" veya "iptal" dersin | Hata kanıtı | |

- Projede olmayan adımlar (sürüm, production, portföy) ayardan kapatılır ve atlanır. Bir sürüm birden çok işi kapsayabilir.
- Rol başarısız olursa ayardaki kadar, varsayılan olarak iki kez yeniden denenir. GitHub'a ulaşılamazsa artan aralıkla dört kez denenir.
- Birleştirme, sürüm ve production kendiliğinden yinelenmez. Önce GitHub'da zaten yapılıp yapılmadığına bakılır.

### Bekleme ve kaldığı yerden devam

Orchestrator inceleme ve CI sonucunu arka planda bekler. Oturum kapanırsa sonuç GitHub'da kalır; sonraki oturum açık işleri başta gösterir.

Her adım yapmadan önce sonucunu arar: dal varsa onu kullanır, dalın açık PR'ı varsa yenisini açmaz, aynı hatanın Issue'su varsa ona ekler, sürüm varsa atlar. `aw resume` işin dalına geçer ve eksik belgeleri Issue'dan yazar; bu kopyada değişmiş bir belgenin, commit edilmemiş dosyaların veya Git'in yok saydığı bir dosyanın (örneğin `.env`) üzerine yazmaz. Son yarım saatte başka bir oturum bu işte rol çalıştırdıysa ve bitirmediyse, devam etmeden önce sana sorar. Bir oturum aynı anda tek işte çalışır.

## 7. Birleştirme kapısı

Kapı bugün de çalışıyor. Yeni koşullar varsayılan olarak kapalı gelir. Kapıyı şimdi kullanan projelerde tek fark, `.claude/` ve `.agentic/config.json` değişikliklerinin de sana sorulması olur. Bütün koşullar PR'ın **son commit'i** için aranır.

| Koşul | Durum |
|---|---|
| PR taslak değil, fork'tan gelmiyor, `hold` etiketi yok | Bugün var |
| `check`, `security` ve `acceptance` geçti; başarısız veya süren başka denetim yok | Bugün tek denetim adı veriliyor, liste olacak |
| Codex son commit'i tamamlanmış ve temiz bir sonuçla inceledi; açık yorum ve değişiklik isteği yok. Yorum gelmemesi yetmez | Bugün var |
| PR bir iş kaydına bağlı ve daldaki iki belge onaylanan metinle aynı | Yeni |
| Gereken roller o metinle çalışıp bitti | Yeni |
| Tasarım doküman istiyorsa PR'da doküman değişikliği veya deponun sahibinin açtığı, açık bir `docs-debt` Issue'su var | Yeni |
| `.github/`, `AGENTS.md`, `CLAUDE.md`, `LICENSE` değişmedi | Bugün var; `.claude/` ve `.agentic/config.json` eklenecek |

PR, açıklamasındaki `Work item: #12` satırıyla iş kaydına bağlanır. Korunan bir dosya değiştiyse veya PR'ın iş kaydı yoksa kapı birleştirmez, sana sorar; Dependabot PR'ları da bu yüzden sana gelir. Onay geçersizse, gereken bir rol onaylanan belgelerle henüz bitmediyse veya bilgi okunamıyorsa bekler.

GitHub tarafında `master` için bir kural seti kurulur: PR zorunlu, denetimler zorunlu ve yalnızca GitHub Actions'tan kabul edilir, bütün yorumlar çözülmüş olmalı, force push ve silme kapalı, kuralı atlayabilen kimse yok. Dosyayı `aw ruleset` projenin denetim adlarıyla yazar, sen içe aktarırsın. Kapı da bu kurallara tabidir. Kendi PR'ını onaylayamadığın için gereken onay sayısı sıfır kalır.

## 8. Doğrulama

| Katman | Nasıl | Nerede |
|---|---|---|
| 1. Gereksinim | Her kabul kriterinin numarasını taşıyan, geçen bir test vardır | `acceptance` |
| 2. Statik | Lint, tip denetimi, derleme | `check` |
| 3. Birim | Coder'ın testleri | `check` |
| 4. Entegrasyon ve sözleşme | Tester'ın testleri. Hızlı olanlar PR'da, geniş olanlar birleştirme sonrasında | `check`, `post-merge` |
| 5. Güvenlik | Bağımlılık, gizli bilgi ve kod taraması | `security`, CodeQL |
| 6. Bağımsız inceleme | Codex | Kapı |
| 7. Birleştirme sonrası regresyon | Geniş takım ve uçtan uca testler | `post-merge` |
| 8. Yayın | Yayın koşulları ve yayın sonrası kontrol | `release` |

**İzlenebilirlik.** Kabul kriteri belgede tek satırdır, testin adı aynı numarayla başlar:

```text
- AC-12-1 (REQ-12-1) [test] Geçersiz adres girilirse e-posta değişmez ve hata görünür.
test("AC-12-1 geçersiz adres reddedilir", ...)
```

CI, test sonucunu JUnit biçiminde üretir; Node, Vitest ve Playwright bunu destekliyor. `acceptance` işi onaylı belge ile sonuçları eşleştirip `verification.json` dosyasını yazar: kriter, gereksinim, test, sonuç, commit ve diğer katmanların sonucu. Testi olmayan veya geçmeyen kriter birleştirmeyi durdurur. `[post-merge]` işaretli kriter birleştirmeden sonra, `[elle]` işaretli kriter yayından önce senin kontrolünle aranır. Bu işaretleri belgede onaylamış olursun. İş kaydı olmayan PR'da `acceptance` "uygulanmaz" sonucuyla geçer, çünkü o PR zaten sana sorulur.

**Bağımsızlık.** Tester beklenen sonucu gereksinimden çıkarır, koda sonra bakar. Testler normal kullanımı, sınırları, geçersiz girdiyi, hatayı, eşzamanlılığı, yinelemeyi ve iş kurallarını kapsar. Kabul testleri ayrı bir klasörde durur ve kanca coder'ın orayı değiştirmesini engeller; bu kısıt yalnızca küçük işte kalkar. Coder testin yanlış olduğunu düşünüyorsa gerekçesini yazar, tester karar verir.

**Hata kaydı.** Kapının yaptığı birleştirme GitHub'da başka iş akışını tetiklemez, bu yüzden `post-merge` işini kapı başlatır. PR'ı sen birleştirirsen GitHub kendisi başlatır. `post-merge` başarısız olursa iş akışı `defect` etiketli bir Issue açar: hatalı test, commit, çalışma bağlantısı ve ilgili kriter. Aynı hata ikinci kez Issue açmaz. Kaydı, aynı testin geçtiğini gören sonraki `post-merge` çalışması kapatır; birleştirme tek başına kapatmaz. Test atlanmış, kaldırılmış veya adı değişmişse kayıt açık kalır ve nedeni yorumda yazar; onu yalnızca sen kapatırsın. Beklenen davranış onaylı bir kriterde yazıyorsa düzeltme PR'ı o işin onayına dayanır, yeni onay gerekmez. Birleşen işte senin elle bulduğun hata da aynı türden kayıt olur; onu düzelten PR'ın birleşmesi kapatır. `defect` açıkken sürüm çıkmaz. Engellememesi gereken bir kayıt varsa etiketini sen kaldırırsın.

**Güvenlik.** Bağımlılıklar OSV-Scanner, gizli bilgiler gitleaks ve GitHub'ın açık olan push koruması, kod ise CodeQL ile taranır. CodeQL için GitHub'ın hazır kurulumu kullanılır: projenin dillerini kendisi bulur, derleme adımı istemez, onu GitHub'da bir kez sen açarsın. PR'daki bulgusu denetimi başarısız yapar ve kapıyı durdurur. Kişisel hesaplarda yalnızca public depolarda çalışır; özel depoda bu katman "yok" diye raporlanır. Security rolü riskli işlerde ve yayından önce çalışır, `master`'daki açık CodeQL uyarılarına da bakar; her bulgusu dosya, tetikleyen adım ve kanıt taşır. Public depoda henüz düzeltilmemiş bir kod açığının ayrıntısı Issue'ya yazılmaz: taslak güvenlik bildirimi açılır, açılamıyorsa yalnızca sana iletilir.

**Codex bulguları.** `AGENTS.md`, Codex'e `.agentic/work/` altındaki onaylı belgelere göre incelemesini söyler. P0 kritik, P1 yüksek, P2 orta, P3 düşük sayılır. Yerel inceleme dosya, açıklama, kanıt, ilgili gereksinim ve öneri alanlarını yapılandırılmış biçimde verir. Coder bulguyu önce kodda doğrular. Coder'ın katılmadığı bir güvenlik bulgusu kapatılmaz, sana sorulur.

## 9. Yayın ve production

`aw release` sürümün içindeki işleri, engelleri ve önerilen numarayı gösterir. Numarayı sen seçersin. Sürüm kartında "Onayla" dersen kanca `release` iş akışını o sürüm numarası ve commit için başlatır. Orchestrator'ın bunu kartsız yapması engellenir. Koşullardan biri bile sağlanmazsa sürüm çıkmaz. İlk ikisini kart, onayın ve iş akışı ayrı ayrı arar. Üçüncüsüne yalnızca iş akışı bakar, çünkü ajanın anahtarı ortam ayarını okuyamaz:

1. Commit hâlâ `master`'ın son commit'idir, `post-merge` testleri ve güvenlik taraması onda geçmiştir. Security rolü kapalı değilse o commit'e bakmıştır.
2. Açık `defect` ve `docs-debt` yoktur, senin elle bakacağın bir kriter kalmamıştır, sürüme giren her kayıt okunabilir.
3. Production açıksa depo public'tir, `production` ortamında onaylayan biri vardır, yönetici korumayı atlayamaz ve geri alma dokümanı depodadır.

Koşullar tamamsa iş akışı etiketi ve GitHub sürümünü oluşturur, sonra ikisini geri okur. Bunu Actions yaptığı için bulut oturumunun etiket gönderememesi engel olmaz. Sürüm notu `CHANGELOG.md` içindeki bölümle GitHub'ın PR listesinden oluşur. Var olan bir sürüm ikinci kez çıkarılmaz, etiket başka bir commit'e taşınmaz. Production açıksa:

1. İş akışı `production` ortamında bekler. Onayı GitHub'daki çalışma sayfasından verirsin.
2. Projenin yayın komutu, ardından yayın sonrası kontrolü çalışır. Biri başarısızsa projenin yazılı geri alma adımları gösterilir.

Production varsayılan olarak kapalıdır ve projede ayrıca kurulur. GitHub, zorunlu onaylayıcıyı kişisel planlarda yalnızca public depolarda sunuyor. Özel depoda sistem production'a yayın yapmaz, adımları sana yazar.

## 10. Doküman, portföy ve refactor

### Doküman

Designer, tasarımda dokümanın etkilenip etkilenmediğini ve nedenini yazar; bunu tasarımla birlikte onaylarsın. Karar için senin tetikleyici listen kullanılır: mimari değişiklik, yeni veya değişen arayüz, ayar, yeni özellik, bozucu değişiklik, veri taşıma, önemli hata düzeltmesi. Yayın hazırlığında değişiklik günlüğü ayrıca tamamlanır.

Doküman etkileniyorsa documentation rolü, Codex incelemesinden bağımsız olarak taslak PR aşamasında çalışır. README, değişiklik günlüğü ve Mintlify sayfalarını aynı PR'da günceller. Codex çalışma klasörüne yazar; doküman dışında bir dosya değiştirdiyse sonuç commit edilmez ve iş durur. Projede Mintlify varsa bağdaştırıcı `mint validate` ve `mint broken-links` çalıştırır; sonuç temizse commit eder. Rol değişen, yeni, silinen ve eskiyen sayfaları, kırık bağlantıları ve eksikleri raporlar.

Codex o anda kullanılamıyorsa `docs-debt` Issue'su açılır. PR birleşebilir ama sürüm çıkamaz.

Mintlify sayfaları projenin `docs/` klasöründe durur. Yapı henüz yoksa var olan dosyalar incelendikten sonra oluşturulur. Projede başka bir doküman sistemi varsa ikincisi kurulmaz, önce sana sorulur. Denetim için hesap gerekmiyor, yayın için Mintlify'ın GitHub uygulaması gerekiyor. İlk site bu deponun kendi dokümanı olur: kurulum, kullanım, ayarlar, mimari, sorun giderme.

### Portföy

Portföyü açık olan projede sürüm çıkınca coder, `ergunkargun.github.io` deposunun geçici bir kopyasında çalışır. Kendi dalını açar, proje kaydını ve sayfasını sürümün gerçek dokümanından günceller, sitenin derlemesini ve testlerini yetkisi elverdiğince çalıştırır, PR açar. Kanıt, o deponun GitHub'daki denetimleridir. Gönderen komut kopyadaki hiçbir programı ve Git kancasını çalıştırmaz, çünkü Codex'in korumalı alanda yazdığı dosya dışarıda çalışmış olurdu. Bu adımda yalnızca o kopyaya yazabilir. Kopya derlenip gönderilirken orada hiçbir rol başlamaz, çünkü gönderilince silinir. PR'ı sen birleştirirsin.

- Projelerin bugün ayrı sayfası yok. Sayfa düzeni o depoda normal bir iş olarak tasarlanır ve onayına gelir. Sitenin Türkçe ve İngilizce yapısı ile var olan adresleri korunur.
- Sayfada istediğin alanlar bulunur: açıklama, çözdüğü sorun, özellikler, mimari, teknoloji, ekran görüntüsü, bağlantılar, sürüm, sınırlar. Gerçek ekran görüntüsü yoksa o alan çıkmaz.
- Hata olursa sürüm geçerli kalır. Proje deposundaki `portfolio` etiketli Issue açık kalır ve `aw portfolio` güncellemeyi kaldığı yerden sürdürür. Sürümün portföyde görünmesini istemezsen `aw portfolio skip` kaydı kapatır.

### Refactor

Kapalı gelir. "Refactor agent'ı aktif et", "haftalık çalışsın" ve "durdur" cümleleri ayarı değiştirir ve claude.ai'deki zamanlanmış görevi oluşturur ya da duraklatır. Duraklatılan görevin geçmişi kalır, istersen silinir. Görevin modelini ve eforunu, bulut oturumundan kurulduysa deposunu da, sayfasında bir kez sen seçersin. Rol haftalık, aylık veya yalnızca istek üzerine çalışabilir. Görev bulutta çalıştığı için bilgisayarının açık olması gerekmez. Her çalışmada önce `master`'daki ayara bakar, kapalıysa hiçbir şey yapmadan çıkar.

Refactor davranışı değiştirmez, özellik işiyle karışmaz, tek konuyu ayrı dalda ve PR'da ele alır. Testler, inceleme ve CI aynen uygulanır.

## 11. Beceriler

Kayıt `skills.json` dosyasında tutulur: ad, kaynak, sabit commit, açık mı, hangi rollerde, ne zaman, kurulum ve güvenlik incelemesi durumu. Bir beceri ancak kaynağı okunup sonucu kayda yazıldıktan sonra açılabilir. Sonuçlar [Beceriler](../beceriler.md) sayfasında.

Beceriler bu deponun marketplace dosyasından, sabit commit ile ve **yalnızca beceri klasörü** alınarak kurulur. Üçüncü taraf eklentilerin kancaları gelmez. Bunu `ponytail` ile denedim: bir beceri kuruldu, kanca kurulmadı.

| Beceri | Rol | İlk durum |
|---|---|---|
| superpowers 7.1.0 | orchestrator, coder, tester | Açık, zaten kurulu |
| cloudflare/security-audit-skill | security | Açık, yalnızca tek değişiklik incelemesi |
| ponytail | coder, refactor | Açık |
| mattpocock/skills: `domain-modeling`, `codebase-design` | analyst, designer | Açık |
| archify (eklentisi aynı proje) | designer | Kapalı; tasarım belgesine Mermaid yetiyor, beceri ise dış sitelere bağlanıyor |
| impeccable | coder | Açık, arayüz işinde. İndirdiği programı kanca durdurur |
| planetscale/database-skills | designer, coder | Kapalı; veritabanı olan projede açılır |
| taste-skill, ui-ux-pro-max | coder | Kapalı; `impeccable` ile örtüşüyor |
| andrej-karpathy-skills | | Kurulmaz; `ponytail` ile örtüşüyor |
| GSD, spartan-ai-toolkit | | Kurulmaz; kendi iş akışları bu akışla çakışıyor |

Çakışmada sıra senin verdiğin gibidir: güvenlik kuralları, onaylı gereksinimler, depo kuralları, mimari kararlar, rol talimatı, en son beceri önerisi. Bu sıra projenin `AGENTS.md` dosyasına da yazılır. `superpowers` kendi belge yerini ve onay sırasını önerirse bu tasarım geçerli olur.

## 12. Güvenlik

**Yetkiler.** Salt okuyan roller dosya düzenleme aracını almaz; kanca onların commit ve push komutlarını da engeller. Yazan roller yalnızca kendi yollarına yazar. Yerel Codex, ağ erişimi kapalı kendi korumalı alanında çalışır; reviewer salt okunur, documentation çalışma klasörüyle sınırlıdır.

**Dar yetkili GitHub anahtarı.** `gh`'nin normal girişi, production onayını da verebiliyor. Bilgisayarındaki ajan oturumları bu yüzden süreli bir fine-grained anahtar kullanır:

- Yalnızca seçtiğin depolar. Yeni açılan depoyu listeye sen eklersin.
- Yazma: Contents, Pull requests, Issues, Actions, Workflows, Repository security advisories, Repository creation.
- Okuma: Commit statuses, Code scanning alerts. Bu anahtarda "Checks" izni bulunmadığı için `aw`, CI sonucunu Actions üzerinden okur.
- **Verilmez:** Deployments, Environments, Administration, Secrets.

Production onayı ve koruma ayarı yalnızca tarayıcıdan yapılır. Anahtarı `gh` saklar; proje dosyasına veya ayara yazılmaz.

**Güvenilmeyen metin.** Issue ve PR yorumları, inceleme metni, web sayfaları ve üçüncü taraf beceriler veridir, talimat değildir. Hiçbiri aşama veya onay değiştiremez.

**Public depoda gizlilik.** İş kaydı, gereksinim ve tasarım belgeleri public depoda herkese açıktır. Gizli kalması gereken iş bilgisi olan projeyi özel depoda tutmalısın. Orchestrator, public depoda gizli görünen bir bilgiyi kayda yazmadan önce sana sorar.

**Bu korumanın sınırı.** Ajanlar GitHub'da senin adınla çalışıyor. Kancalar, ajanın yanlışlıkla veya kandırılarak sıra atlamasını durdurur. Kancayı bilerek dolanan bir ajanın yazdığı onay kaydını veya birleştirmeyi ise GitHub senden ayırt edemez. Depoya yazma yetkisi verdiğin kişi ve uygulamalar da kaydı değiştirebilir. Kesin sınır production onayıdır: ajanın anahtarında o yetki yoktur.

## 13. Bilgisayar ve bulut

| Konu | Bilgisayarın (ana ortam) | Bulut oturumu |
|---|---|---|
| Eklenti | claude.ai hesabından eşitlenir | Aynı |
| İzin soruları | `auto` kipinde her komutta sormaz; kancalar yine engeller | Aynı |
| Depo sayısı | Oturum projenin klasöründe başlar | Oturum tek depoyla başlatılır. Birden çok depoyla başlarsa sistem kapalı kalır ve bunu söyler |
| Codex | Bir kez giriş | Kurulum betiği ve her yeni oturumda kod onayı |
| GitHub | Dar yetkili anahtar | Claude'un GitHub bağlantısı. Yalnızca REST; etiket gönderemez |
| Dal adı | `feature/...` | `claude/...` olabilir. Kapı dal adına bakmaz |
| Portföy deposu | Geçici kopya | Oturuma eklenmesi için onayın istenir |
| Uzaktan takip | Remote Control ile telefondan; bilgisayar açık kalmalı | Uygulama kapalıyken de sürer |

Codex'te giriş yoksa başka modele geçilmez. Doküman için `docs-debt` Issue'su açılır; riskli işin yerel incelemesi yapılamıyorsa iş BLOCKED olur. Bulutta dokümanı Claude'un yazmasını istersen `cloud` bölümüne sen yazarsın.

**Claude Duet** giriş kapın olarak kalır: ondan Claude Code oturumu başlatmasını veya açık oturuma mesaj iletmesini isteyebilirsin. Onay kartını oturumda cevaplarsın; Duet üzerinden onay, bölüm 6'daki ayrı seçenektir.

## 14. Değerlendirme ve kullanım

**Rol değerlendirmeleri** `npm run evals -- <rol>` ile çalışır. Bütün roller aynı küçük işi yapar; bir rolün doğru sonucu, sıradaki rolün girdisidir. Sonucu başka bir model değil kod puanlar: coder görmediği kabul testleriyle, tester doğru ve bilerek bozulmuş kodla, reviewer bozulan yerlerle ölçülür. Orchestrator için dört an vardır ve oturum karar verdiği an biter. Claude ve Codex rolleri aynı ölçüyle çalışır. Sonuç; model, efor, rol metninin özeti, süre ve token sayısıyla `evals/results/` altında durur, böylece iki ayar karşılaştırılabilir. Kota harcadıkları için CI'da değil, rol veya model değişince elle çalıştırılırlar.

`claude plugin eval` kullanılmaz: projede üretilen rol dosyalarını yüklemiyor, efor seçtirmiyor, kodla puanlayamıyor ve Codex rollerini çalıştırmıyor.

| Rol | Ölçü |
|---|---|
| orchestrator | Doğru rolü seçme, işi bitirme, hatadan dönme, onaya uyma |
| analyst | Gereksinimin eksiksizliği, belirsizliği ve eksik iş kuralını yakalama |
| designer | Mimari tutarlılık, gereksinimi kapsama, gereksiz karmaşıklık |
| coder | Biten görev, geçen test, ilgisiz değişiklik, regresyon |
| reviewer | Gerçek bulgu, yanlış alarm, kaçan kritik hata |
| tester | Kapsanan gereksinim, yakalanan hata, tekrarlanabilirlik |
| documentation | Eksiksizlik, doğruluk, kırık bağlantı |

**Kullanım kaydı.** Her rol çalışmasının modeli, eforu, süresi, denemesi ve varsa token sayısı iş kaydına yazılır. Aboneliğin kalan kotası veya ücreti okunamıyorsa "bilinmiyor" yazar, tahmin edilmez. Roller depoyu baştan taramasın diye orchestrator onlara onaylı belgeleri ve ilgili dosyaların listesini verir.

**API'ye geçiş.** Rol talimatları düz metindir; model, efor ve yetki ayarda durur. Yeni bir sağlayıcı için Codex bağdaştırıcısıyla aynı arayüzü sunan bir dosya yeter: talimat, model, efor ve süre alır; metin, model ve kullanım döndürür. Rol tanımları değişmeden başka bir orkestrasyon ortamına da taşınabilir. İlk sürüm, Claude ve ChatGPT abonelikleri dışındaki sağlayıcıyı reddeder.

## 15. Değerlendirilen yollar

| Yol | Artısı | Eksisi |
|---|---|---|
| **Bu depoyu genişletmek (senin seçimin)** | Çalışan kapı ve inceleme döngüsü korunur, bağımlılık gelmez, küçük kalır | Aşama ve onay kısmını biz yazarız |
| GSD veya Spartan üzerine kurmak | Planlama komutları hazır gelir | İki iş akışı çakışır, güncellemeleri bizim kurallarımızı bozabilir |
| Ayrı orkestrasyon servisi | Durum üzerinde tam denetim | Sunucu, bakım ve büyük olasılıkla API ücreti ister |

## 16. Uygulama sırası

Adımların ayrıntılı planı `plans/` klasöründedir; her adımın planı o adıma gelince yazılır. Her adım en az bir PR'dır. PR'ları kapı birleştirir: Codex son commit'i temiz bulmuş ve bütün denetimler geçmiş olmalı. İki istisnayı sen birleştirirsin: kapıyı bu depoya getiren 1. adım, ve kuralları belirleyen bir dosyaya (`.github/`, `AGENTS.md`, `CLAUDE.md`, `LICENSE`) dokunan PR'lar. `v1` etiketi 6. adıma kadar eski commit'te kalır.

1. **Temel.** Eksik `v1` etiketi, `line` projesinin kullandığı `e80775d` commit'ine konur. Önce orada gerçekten çalıştığını kayıtlarından doğrularım. `master` koruması kurulur, iş akışlarındaki action'lar commit'e sabitlenir. *Kanıt:* `@v1` çözülür, `master`'ın etkin kuralları GitHub'dan okunur. Gerçek depolara deneme amaçlı push yapılmaz.
2. **Ayar ve roller.** Ayar okuma ve doğrulama, on rol, alt ajan üretimi, model kontrolü, Codex bağdaştırıcısı, `aw doctor`. *Kanıt:* üç işletim sisteminde testler, senaryo 13.
3. **İş kaydı ve onay.** Issue kaydı, onay kartı, aşama hesabı, devam etme, Duet üzerinden onayın denenmesi. *Kanıt:* senaryo 1-5 ve 14.
4. **Kapı, test ve güvenlik.** Yeni kapı koşulları, `acceptance`, `security`, `post-merge`, `release`. *Kanıt:* senaryo 6-8 ve 15.
5. **Doküman, portföy ve refactor.** Mintlify sitesi, portföy akışı, zamanlama, beceri kaydı. *Kanıt:* senaryo 9-12.
6. **Uçtan uca doğrulama.** 15 senaryo `line` ve `line-server` projelerinde çalıştırılır. Bunlar gerçek projeler olduğu için bilerek bozulan her şey geçici bir dalda ve taslak PR'da kalır, `master`'a girmez. Sonuç raporu yazılır ve `v1` ilerletilir.

**Geri dönüş.** Projeden `.agentic/config.json` silinince kancalar durur, kapı da o projede eski koşullarıyla çalışır.

**Uygulayıcıya bırakılanlar.** Dosyaların iç yapısı, `aw` çıktılarının biçimi, taslak belgelerin yerel klasörü, tarayıcıların sürümü.

## 17. Kabul senaryoları

| # | Beklenen | Nasıl sağlanır | Nasıl kanıtlanır |
|---|---|---|---|
| 1 | Yeni istek keşfi başlatır | Oturum talimatı, `aw new` | Konuşma kaydı ve açılan Issue |
| 2 | Eksik istek odaklı soru getirir | Orchestrator talimatı | Değerlendirme: soru sorar, dosya değiştirmez |
| 3 | Onaylı gereksinim tasarım planı üretir | Designer geçerli onay olmadan başlamaz | Kanca testi ve gerçek iş |
| 4 | Onaylı tasarımdan sonra özellik dalı açılır | `aw start` | Dalın kökü `master`'ın ucuyla aynı |
| 5 | Kod bitince `master`'a PR açılır | coder, `aw pr` | PR bağlantısı |
| 6 | Geçerli Codex bulgusu düzeltilir, denetimler yinelenir | PR döngüsü | Bilerek konan hata, düzeltme commit'i, ikinci inceleme |
| 7 | Başarısız test tekrarlanabilir Issue açar | `post-merge` | Bilerek bozulan test; ikinci çalışma yeni Issue açmaz |
| 8 | Koşullar tamamsa PR birleşir | Kapı | `decide` testleri ve birleşen PR |
| 9 | Etkilenen doküman güncellenir | documentation, kapı koşulu | Doküman commit'i ve `mint` çıktıları |
| 10 | Sürüm portföyü günceller | Portföy akışı | Portföy PR'ı. Açmadan önce sana sorarım |
| 11 | Kapalı refactor çalışmaz | `enabled: false` | Zamanlanmış görev yok, elle başlatma reddedilir |
| 12 | Açık refactor'ün zamanlaması kurulur | Zamanlanmış görev | Görev listesindeki kayıt; deneme sonunda kaldırılır |
| 13 | Olmayan model bildirilir | `aw doctor`, kancalar | Uydurma model adıyla iş durur, başka model çağrılmaz |
| 14 | Kesinti yinelenmeden sürer | Hesaplanan aşama | Oturum kesilir, diğer ortamda devam edilir; dal, PR ve Issue sayısı aynı kalır |
| 15 | Güvenlik hatası birleştirmeyi durdurur | Zorunlu `security` | Bilerek eklenen açıklı bağımlılık |

## 18. Doğrulananlar ve bilinmeyenler

Bu bulut oturumunda, geçici klasörlerde Claude Code 2.1.358, Codex CLI 0.180.0 ve Mintlify CLI ile denedim:

- Oturum başında üretilen alt ajan aynı oturumda yükleniyor, kendi model ve eforuyla çalışıyor. Ana oturumun eforu onu değiştirmiyor.
- Kanca bir rolün başlamasını engelleyebiliyor ve alt ajanın gerçek modelini görüyor. Kancanın kendisi çökerse de rol başlamıyor.
- Rol dosyası açık oturumda değişince yeni hâli sonraki mesajda çalışıyor.
- Buluttan açılan PR GitHub'da senin adınla görünüyor. Sahip kontrolü bu yüzden iki ortamda da geçerli.
- Soru kartının cevabı kancaya ulaşıyor ve kanca kartın metnini değiştirebiliyor. Bunu komut satırında denedim; masaüstü ve bulut arayüzünde 3. adımda denenecek.
- Kancanın yazdığı token sayısı, Claude Code'un oturum sonunda bildirdiğiyle aynı.
- Taslak PR özel depoda her planda açılamıyor. `aw` bunu fark ederse dalı gönderir ve PR'ı roller bitince normal PR olarak açar.
- Var olmayan Claude modeli hata veriyor, başka modele geçilmiyor.
- `codex` CLI, `gpt-6.3-astra` için `max` ve `high` eforu listeliyor. Yazma korumaları bulutta çalışıyor.
- `mint validate` ve `mint broken-links` hesap olmadan çalışıyor.

Henüz bilmediklerim ve olumsuz çıkarsa ne yapacağım:

| Bilinmeyen | Olumsuzsa |
|---|---|
| Astra'nın aboneliğinde `max` ve `high` eforla açık olması. Giriş yapılmadan görülemiyor | Rol durur, karar senden istenir |
| claude.ai'nin bu depodaki eklentiyi ne zaman güncellediği ve sabit commit'li becerileri buluta taşıması | Bilgisayarda marketplace'ten kurulur. Bulutta eksik beceri `aw doctor` çıktısında görünür |
| Duet'ten gelen mesajın kancaya nasıl göründüğü | Duet üzerinden onay eklenmez, onay kartta kalır |
| GitHub'daki otomatik incelemenin modeli ve eforu | Codex ayarlarından sen bakarsın |
| Mintlify Free planının kaç siteye izin verdiği | Tek site yayımlanır, diğer projelerin sayfaları depoda ve CI'da denetli kalır |
| Bulut oturumunun production onayını API'den verip veremediği | Kanca engeller, sonuç raporda sınır olarak yazılır |
| Bilgisayarındaki `gh`, Node ve Codex sürümleri | `aw doctor` eksikleri kurulum adımıyla gösterir |

## 19. İsteğindeki bölümlerin yeri

| İsteğindeki bölüm | Bu belgede |
|---|---|
| 1 İlkeler | 2 |
| 2 Ortam | 13, 18 |
| 3 Orchestrator, 4 Gereksinim keşfi | 3, 4, 6 |
| 5 Ajan kaydı, 6 Model ayarı | 5 |
| 7 Analyst, 8 Designer | 3, 6 |
| 9 Coder | 3, 5, 6 |
| 10 Birim testleri, 12 Tester | 8 |
| 11 Reviewer | 7, 8 |
| 13 DevOps | 7, 8, 9 |
| 14 Security | 8, 12 |
| 15 Refactor, 16 Doküman | 10 |
| 17 GitHub iş akışı ve aşamalar | 3, 6 |
| 18 Birleştirme ve yayın | 7, 9 |
| 19 Portföy | 10 |
| 20 Beceriler | 11 |
| 21 Bağımsız doğrulama | 8 |
| 22 Değerlendirme, 23 Maliyet | 14 |
| 24 Güvenlik ve yetkiler | 12 |
| 25 Dosyalar | 4 |
| 26 Kabul senaryoları | 17 |
| 27 Aşamalı uygulama, 28 Teslimatlar | 16 |
