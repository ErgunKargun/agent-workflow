# Üyeler

`createMembers({ store, mail, settings, now })` şu işlevleri verir. Süreler [ayarlar](ayarlar.md) sayfasındadır.

| İşlev | Ne yapar | Hataları |
|---|---|---|
| `register({ name, email })` | Yeni üye açar ve üyeyi döndürür. | `INVALID_EMAIL`, `EMAIL_TAKEN` |
| `requestSignIn(email)` | Adres bir üyeninse ona giriş kodu gönderir. Adres kayıtlı değilse de aynı cevabı verir. | — |
| `signIn(email, code)` | Kod doğruysa üyeyi döndürür. Kod bir kez kullanılır. | `INVALID_CODE` |
| `requestEmailChange(id, email)` | Yeni adrese doğrulama kodu gönderir. Üyenin adresi henüz değişmez. | `INVALID_EMAIL`, `EMAIL_TAKEN` |
| `confirmEmailChange(id, code)` | Kod doğruysa adresi değiştirir, eski adrese haber verir ve güncel üyeyi döndürür. | `INVALID_CODE`, `EMAIL_TAKEN` |
| `names(ids)` | Üyelerin adlarını sıralı verir. | — |

Beklenen hatalar `MemberError` türündedir; `code` alanı yukarıdaki adlardan biridir.

## Adresler

Bir adres en çok bir üyeye aittir. Büyük ve küçük harf ile baştaki ve sondaki boşluk fark yaratmaz.

Adres değişince giriş yalnızca yeni adresle yapılır. Eski adrese daha önce gönderilmiş giriş kodu çalışmaz, eski adresle başka biri kayıt olabilir. Aynı adresi iki üye aynı anda onaylarsa yalnızca biri alır, öteki `EMAIL_TAKEN` hatası görür.
