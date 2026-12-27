# Üyeler

`createMembers({ store, mail, settings, now })` şu işlevleri verir. Süreler [ayarlar](ayarlar.md) sayfasındadır.

| İşlev | Ne yapar | Hataları |
|---|---|---|
| `register({ name, email })` | Yeni üye açar ve üyeyi döndürür. | `INVALID_EMAIL`, `EMAIL_TAKEN` |
| `requestSignIn(email)` | Adres bir üyeninse ona giriş kodu gönderir. Adres kayıtlı değilse de aynı cevabı verir. | — |
| `signIn(email, code)` | Kod doğruysa üyeyi döndürür. Kod bir kez kullanılır. | `INVALID_CODE` |
| `names(ids)` | Üyelerin adlarını sıralı verir. | — |

Beklenen hatalar `MemberError` türündedir; `code` alanı yukarıdaki adlardan biridir.

## Adresler

Bir adres en çok bir üyeye aittir. Büyük ve küçük harf ile baştaki ve sondaki boşluk fark yaratmaz.
