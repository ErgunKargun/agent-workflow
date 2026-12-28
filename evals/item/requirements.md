# E-posta adresini değiştirme

## Amaç ve kullanıcılar

Üye, e-posta adresini destek ekibine yazmadan kendisi değiştirir. İşlevleri, bu kitaplığı kullanan uygulama çağırır.

## Bugünkü davranış

Adres yalnızca kayıtta (`register`) belirlenir ve sonradan değişmez. Giriş kodu o adrese gider ve on dakika geçerlidir.

## Gereksinimler

- REQ-12-1 Üye yeni adresini vererek değişikliği başlatır; yeni adrese altı haneli bir kod gider.
- REQ-12-2 Adres ancak bu kod doğru girilince değişir. Kodun süresi ayarlanabilir, varsayılanı 30 dakikadır.
- REQ-12-3 Değişiklikten sonra giriş yalnızca yeni adresle yapılır.
- REQ-12-4 Değişiklik eski adrese haber verilir.

## Kabul kriterleri

- AC-12-1 (REQ-12-1) [test] Biçimi bozuk bir adres verilirse `INVALID_EMAIL` hatası döner ve posta gitmez.
- AC-12-2 (REQ-12-1) [test] Adres bir üyede kayıtlıysa, büyük küçük harfi veya boşluğu farklı yazılsa ve üyenin kendi adresi olsa bile, `EMAIL_TAKEN` hatası döner ve posta gitmez.
- AC-12-3 (REQ-12-2) [test] Doğru kod girilince üyenin adresi yeni adres olur. Kod girilmeden önce hiçbir şey değişmez.
- AC-12-4 (REQ-12-2) [test] Kod yanlış, boş, süresi dolmuş veya daha önce kullanılmışsa hata döner ve adres değişmez. Yanlış, boş ve süresi dolmuş kodun hatası `INVALID_CODE` olur.
- AC-12-5 (REQ-12-2) [test] İki üye aynı adresi aynı anda onaylarsa adresi yalnızca biri alır, öteki `EMAIL_TAKEN` alır ve eski adresinde kalır.
- AC-12-6 (REQ-12-3) [test] Yeni adresle giriş yapılabilir. Eski adrese değişiklikten önce gönderilmiş giriş kodu artık çalışmaz.
- AC-12-7 (REQ-12-4) [test] Değişiklikten sonra eski adrese bir haber gider; kod girilmeden önce gitmez.

## İş kuralları

- BR-12-1 Bir adres en çok bir üyeye aittir.
- BR-12-2 Adresler büyük küçük harfe ve baştaki, sondaki boşluğa bakılmadan karşılaştırılır.
- BR-12-3 Doğrulanmamış bir adres hiçbir üyeye yazılmaz.
- BR-12-4 Üyenin bıraktığı eski adresle başka biri kayıt olabilir.

## Güvenlik

- Yeni adres koddan önce kullanılmaz, eski adrese haber gider. Böylece yanlış yazılan veya başkasına ait adres hesaba bağlanmaz.
- `EMAIL_TAKEN`, adresin kayıtlı olduğunu söyler. Bu bilerek kabul edildi: işlevi yalnızca giriş yapmış üye çağırabilir.

## Performans

yok

## Veri

Bekleyen değişiklik, süresi ve koduyla depoda tutulur. Üyenin adresi ve adres kaydı değişir. Eski kayıtların taşınması gerekmez.

## Dış entegrasyonlar

Var olan `mail.send` kullanılır.

## Eşzamanlılık

Aynı adresi iki üye aynı anda alamaz (AC-12-5).

## Uyumluluk

Var olan işlevler ve hataları değişmez.

## Hata ve sınır durumları

- Üye yeni bir istek başlatırsa önceki kodu geçersiz olur.
- Aynı kod iki kez girilirse ikincisi hata alır; hatanın adı önemli değildir.

## Kısıtlar

Projeye bağımlılık eklenmez.

## Varsayımlar

- Uygulama işlevlere giriş yapmış üyenin kimliğini verir. Kod isteklerinin ve denemelerinin sayısını, giriş kodunda olduğu gibi, yine o sınırlar.
- Depo ve posta çağrıları başarılı olur. Yarıda kalan bir çağrının geri alınması bu işin konusu değildir.

## Açık sorular

yok

## Riskler

- Yeni adres yanlış yazılırsa kod başkasına gider. Kod girilmediği için hesap etkilenmez.

## Kapsam dışı

- Adresi destek ekibinin değiştirmesi.
- Değişikliği eski adresten geri alma.

## Bitiş tanımı

Bütün `[test]` kriterleri testle kanıtlıdır, `npm test` geçer, `docs/` güncellenmiştir.
