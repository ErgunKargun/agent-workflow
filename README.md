# agent-workflow

İsteğini yazarsın. Bir ajan ekibi gereksinimi ve tasarımı sana onaylatır, kodu yazar ve test eder. Codex inceler, koşullar tamamsa GitHub Actions birleştirir. Claude ve ChatGPT aboneliklerinle çalışır; sunucu ve ücretli API gerekmez.

İki boyda kurulur:

- **Yalnızca birleştirme kapısı:** Claude yazar, Codex inceler, kapı birleştirir. Gerçek projelerde kullanılıyor.
- **Rollerle:** buna onay kartları, on rol, kabul testleri, güvenlik taraması, doküman, sürüm ve portföy eklenir. Gerçek bir projede henüz baştan sona denenmedi; şimdilik yalnızca deneme projesine kur. Neyin eksik olduğu [doğrulama raporunda](docs/dogrulama.md).

## Kurmak

Bilgisayarında bir kez:

```bash
claude plugin marketplace add ErgunKargun/agent-workflow
```

```bash
claude plugin install agent-workflow@agent-workflow --scope user
```

Sonra projende bir oturum aç ve "agent-workflow'u bu projeye kur" de. Dosyaları ekleyen bir pull request açılır, onu sen birleştirirsin. Codex, dal koruması, GitHub anahtarı ve bulut için yapılacaklar: [Kurulum](docs/kurulum.md).

## Kullanmak

Projede oturum aç ve isteğini yaz. "İşler ne durumda?", "12 numaradan devam et" veya "Kurulumu kontrol et" diyebilirsin.

| Sayfa | İçinde ne var |
|---|---|
| [Başlangıç](docs/index.md) | Bir iş nasıl ilerler, neye sen karar verirsin |
| [Kurulum](docs/kurulum.md) | Bilgisayar, bulut, GitHub ve Codex |
| [Kullanım](docs/kullanim.md) | Söyleyebileceklerin, onay, birleştirme koşulları, bütün komutlar |
| [Sorun giderme](docs/sorun-giderme.md) | Bir şey durduğunda ne yapılır |
| [Ayarlar](docs/ayarlar.md) | Roller, modeller, denetimler, sürüm |
| [Beceriler](docs/beceriler.md) | Üçüncü taraf beceriler ve inceleme sonuçları |
| [Mimari](docs/mimari.md) | Parçalar ve kuralları kimin uyguladığı |
| [Rolleri ölçmek](docs/olcme.md) | İki model veya eforu aynı işte karşılaştırmak |
| [Doğrulama raporu](docs/dogrulama.md) | 15 senaryonun her birinde ne denendi, ne eksik |
| [Sınırlar](docs/sinirlar.md) | Yapılamayanlar ve ileride değişebilecekler |

Kararların nedenleri [tasarım belgesinde](docs/agentic-workflow/design.md).

## Bu depoyu değiştirmek

Bağımlılık yoktur; Node 22 yeter.

```bash
npm test
```

Kurallar [AGENTS.md](AGENTS.md) dosyasındadır. Doküman sayfalarını `node scripts/aw.mjs docs` denetler. Bir rolün metnini veya varsayılan modelini değiştirmeden önce [ölç](docs/olcme.md).
