# agent-workflow

Bir ajan yazar, başka bir ajan inceler, küçük bir GitHub Action birleştirir. Projeler arasında prompt taşımak gerekmez.

1. Claude dal açar, pull request gönderir.
2. Codex, projenin `AGENTS.md` dosyasındaki kurallarla kendiliğinden inceler.
3. Claude bulguları kodda doğrular, düzeltir ve yeniden gönderir.
4. Codex son commit'te sorun bulmazsa, CI yeşilse ve açık yorum yoksa Action birleştirir.

## Bir projeye kurmak

Bilgisayarında bir kez:

```bash
claude plugin marketplace add ErgunKargun/agent-workflow
```

```bash
claude plugin install agent-workflow@agent-workflow --scope user
```

Sonra herhangi bir projede Claude'a "agent-workflow'u bu projeye kur" de. Claude dosyaları ekleyip bir pull request açar; onu sen birleştirirsin. Codex ayarlarında da projeyi bağla ve otomatik incelemeyi aç.

Varsayılan dalı korumak için `templates/ruleset.json` dosyasını GitHub'da Settings > Rulesets > New ruleset > Import a ruleset ile içe aktar. Kural PR'ı, `check` denetimini ve çözülmüş yorumları zorunlu tutar; silmeyi ve force push'u kapatır. Projende zorunlu iş başka bir ad taşıyorsa dosyadaki `check` adını değiştir.

## Ne zaman birleştirmez?

- Codex'in temiz sonucu son commit'e ait değilse.
- CI veya başka bir denetim yeşil değilse, açık bir yorum varsa.
- Pull request bir fork'tan geliyorsa, taslaksa veya `hold` etiketi taşıyorsa.
- `.github/`, `AGENTS.md`, `CLAUDE.md` veya `LICENSE` değişiyorsa: ajan kendi kurallarını gevşetemesin diye bunları sen birleştirirsin.
- Beş turda temiz sonuç çıkmazsa: sana sorar.

GitHub'dan bilgi okuyamazsa da birleştirmez.

## Ayarlar

`action.yml` içinde: `reviewer`, `required-check`, `max-rounds`, `after-merge`, `job`.
