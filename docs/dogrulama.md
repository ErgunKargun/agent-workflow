---
title: Doğrulama raporu
description: 15 senaryonun her birinde ne denendi, hangi parça gerçekti ve ne eksik.
---

Durum tarihi: 27 Aralık 2026. Sistemin parçaları denendi, ama **hiçbir iş gerçek GitHub'da istekten sürüme kadar henüz yürümedi.** İlk işler `line` ve `line-server` projelerinde yürüyecek.

## Kanıtın türü

- **Gerçek proje:** kapının ilk sürümü, senin iki projende.
- **Gerçek oturum:** eklentiyle açılan Claude Code oturumu, geçici bir projede. Roller ve kancalar gerçekti, modeller kotan harcanmasın diye varsayılandan küçüktü. GitHub'ın yerine bir deneme programı cevap verdi; onay kartlarını ve izin sorularını sen değil, deneme betiği cevapladı.
- **Gerçek araç:** denetimi yapan araç gerçekti, rolün çalışması canlandırıldı.
- **Test:** `npm test` içindeki testler.

## 15 senaryo

| # | Beklenen | Ne denendi | Eksik |
|---|---|---|---|
| 1 | Yeni istek keşfi başlatır | Gerçek oturum: önce depoyu okudu, kararları sordu, cevaptan sonra işi açtı | GitHub'da açılan Issue |
| 2 | Eksik istek soru getirir | Gerçek oturum ve [ölçüm](olcme.md): tek cümlelik istekte soru sordu, iş açmadı, dosyaya dokunmadı | — |
| 3 | Onaylı gereksinim tasarımı başlatır | Gerçek oturum: onay yokken designer başlayamadı, onaydan sonra çalıştı ve belgesi denetimden geçti | Kartın masaüstü ve bulut arayüzünde görünmesi |
| 4 | Onaylı tasarımdan sonra iş dalı açılır | Gerçek oturum ve gerçek Git: dal, varsayılan dalın son commit'inden açıldı, onaylı belgeleri taşıdı | GitHub'a gönderilen dal |
| 5 | Kod bitince PR açılır | Gerçek oturum: coder ve tester'dan sonra taslak PR açıldı, gereken roller bitince incelemeye geçti | Gerçek PR |
| 6 | Codex bulgusu düzeltilir, denetimler yinelenir | Gerçek proje: Codex iki bulgu yazdı, iki commit düzeltti, yeni inceleme temiz çıktı | Roller ve yeni denetimlerle |
| 7 | Bozulan test kayıt açar | Test: rapordan tekrarlama adımlı kayıt açıldı, ikinci çalışma yenisini açmadı | Actions'ta gerçek çalışma |
| 8 | Koşullar tamamsa PR birleşir | Gerçek proje: temiz incelemeden sonra kapı birleştirdi. Sonradan eklenen koşullar test | Yeni kapıyla birleşen PR |
| 9 | Etkilenen doküman güncellenir | Gerçek araç (`mint`): bozuk sayfa ve kırık bağlantı commit edilmedi, düzelince edildi ve iş ilerledi | documentation rolünün Codex ile çalışması |
| 10 | Sürüm portföyde görünür | Gerçek araç: sitenin kopyasında kendi derlemesi ve testleri geçti, PR hazırlandı. Artık bu denetimleri coder ve sitenin GitHub'daki iş akışı çalıştırır, gönderen komut kopyada hiçbir şey çalıştırmaz | Gerçek sitede PR; açmadan önce sana sorulur |
| 11 | Kapalı refactor çalışmaz | Gerçek araç: hesapta görev yok; elle ve zamanlanmış başlatma reddedildi | — |
| 12 | Açık refactor'ün zamanlaması kurulur | Gerçek araç: hesabında görev kuruldu, okundu, duraklatıldı ve silindi | Görevin kendiliğinden bir kez çalışması |
| 13 | Olmayan model bildirilir | Gerçek oturum: uydurma modelle rol çalışmadı, farklı çıkan modelde rol durdu; ikisinde de başka model seçilmedi | Codex modelleri, giriş yapılmış bilgisayarda |
| 14 | Kesinti yinelenmeden sürer | Gerçek oturum: coder çalışırken oturum kapatıldı. Projenin başka bir kopyasında açılan oturum işi devralıp bitirdi; Issue, dal ve PR birer tane kaldı | Bilgisayarda başlayıp bulutta biten iş |
| 15 | Güvenlik hatası birleştirmeyi durdurur | Gerçek araç (`gitleaks`, `osv-scanner`): açığı bilinen paket ve sızmış anahtar denetimi durdurdu, anahtar çıktıda görünmedi | Actions'ta gerçek çalışma |

## Diğer denetimler

- **Testler:** Linux'ta Node 22 ile hepsi geçiyor. Windows ve macOS'ta PR açılınca GitHub çalıştırır.
- **Testlerin testi:** kuralları taşıyan dosyalarda her koşul tek tek bozuldu; hiçbir testin fark etmediği yerlere test eklendi.
- **Roller:** yedi rol aynı küçük işte ölçüldü. Orchestrator, analyst, designer ve coder varsayılan ayarlarıyla bütün ölçütlerden geçti. Tester'ın ölçüsü sonradan düzeltildi, yeniden ölçülmesi gerekiyor. Reviewer ve documentation Codex yerine küçük bir Claude modeliyle denendi. Sonuçlar [Rolleri ölçmek](olcme.md) sayfasında.
- **Kurulum:** eklenti `claude plugin validate` denetiminden geçiyor; altı üçüncü taraf beceri marketplace dosyasından ayrı bir klasöre kuruldu.

## Kalan adımlar

Hepsi senin hesabınla yapılır:

1. Sistem `line` ve `line-server` projelerine kurulur. `v1` yeni action'ları henüz içermediği için iş akışları `master`'ın denenmiş commit'ine sabitlenir. Kuran PR'ları sen birleştirirsin.
2. Her projede küçük bir iş istekten birleştirmeye kadar yürür. Bilerek konan hata, bozuk test ve açığı bilinen paket yalnızca geçici bir daldaki taslak PR'da denenir ve birleşmez.
3. Kart masaüstü uygulamasında ve bulutta gösterilir, reviewer ve documentation ChatGPT hesabınla çalışır.
4. Bu rapor tamamlanır ve `v1` ilerler.
