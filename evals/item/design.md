---
size: normal
risk: high
docs: yes
---

# E-posta adresini değiştirme: tasarım

## Etkilenen parçalar

`src/members.js` ve `src/settings.js`. `src/store.js` değişmez.

## Seçenekler ve kararlar

1. **`members.js` içinde iki yeni işlev (seçilen).** Var olan `normalize`, `isEmail`, `newCode` ve depo kullanılır. Dosya biraz büyür.
2. **Ayrı bir modül.** Adres kuralları iki yerde durur veya dışarı açılır. Bu boyutta kazancı yok.

Kararlar:

- Adresin tek üyede kalmasını `store.add` sağlar, çünkü kontrol ile yazmayı tek adımda yapar.
- Eski giriş kodunu silmek yerine `signIn`, üyenin adresinin hâlâ girilen adres olduğuna bakar. Böylece değişiklik sırasında istenen bir kod da geçersiz kalır.

## Arayüz ve veri değişikliği

- `requestEmailChange(id, email)`: değişikliği başlatır, değer döndürmez. Hataları `INVALID_EMAIL`, `EMAIL_TAKEN`.
- `confirmEmailChange(id, code)`: adresi değiştirir ve güncel üyeyi döndürür. Hataları `INVALID_CODE`, `EMAIL_TAKEN`.
- `settings.emailChangeMinutes`: kodun süresi, varsayılanı 30.
- Depoda yeni tür: `email-change`, anahtarı üyenin kimliği, değeri `{ address, code, until }`.

## Geçiş ve geri alma

Veri taşınmaz. Geri almak için sürüm geri alınır; depoda kalan `email-change` kayıtları etkisizdir.

## Görevler

### 1. Değişikliği başlatma

- Gereksinim: REQ-12-1. Süre ayarı için REQ-12-2.
- Dosyalar: `src/members.js`, `src/settings.js`, `test/`
- Bağlı olduğu görev: yok
- Testler: bozuk adres, kayıtlı adres, farklı yazılmış adres, giden kod
- Risk: normal
- Biter: kod yeni adrese gider, üyenin kaydı değişmez, `npm test` geçer.

### 2. Kodla onaylama

- Gereksinim: REQ-12-2, REQ-12-3, REQ-12-4
- Dosyalar: `src/members.js`, `test/`
- Bağlı olduğu görev: 1
- Testler: doğru, yanlış, boş, süresi dolmuş ve kullanılmış kod; aynı anda iki onay; eski ve yeni adresle giriş; eski adrese giden haber
- Risk: yüksek, girişi etkiler
- Biter: adres değişir, eski adresle giriş yapılamaz, `npm test` geçer.

## Bağımlılık etkisi

yok

## Doküman etkisi

`docs/uyeler.md` iki yeni işlevi ve hatalarını, `docs/ayarlar.md` yeni ayarı anlatır. Sayfaları documentation rolü yazar.

## Risk düzeyi

Yüksek: girişi ve kişisel veriyi etkiler.
