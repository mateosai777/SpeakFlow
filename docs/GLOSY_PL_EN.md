# Głosy PL i EN — przegląd silników i wdrożenie

Cel: mówić naturalnie po polsku i angielsku w jednej aplikacji, bez kompromisu „jeden głos na wszystko".
Wdrożone w **3.29.0 (build 338)**.

---

## 1. Co mamy teraz w aplikacji

| Warstwa | Głosy | Uwagi |
|---|---|---|
| Przeglądarka / PWA | `speechSynthesis` — to, co ma system | Chrome/Android: „Google polski", „Google US English"; Edge: głosy Microsoft Natural; iOS/macOS: Ewa, Zosia, Samantha |
| Android APK | `android.speech.tts` | `applyBestVoiceForLocale()` wybiera najwyższą jakość dla `pl-PL` / `en-US`, pomija niezainstalowane |
| Wybór użytkownika | **osobno EN i PL** (nowe) | `fluent_buddy_voice_en_v1`, `fluent_buddy_voice_pl_v1`, opcja „Auto" |

Nowe UI: Ustawienia → „Głosy wielojęzyczne: angielski i polski" — dwa selektory z listą głosów systemowych
(naturalne na górze), przycisk „Odsłuchaj", licznik znalezionych głosów, podpowiedź instalacji pakietu,
gdy lista jest pusta.

---

## 2. Silniki, które realnie obsługują PL i EN

| Silnik | Polski | Angielski | Naturalność | Koszt / dostęp |
|---|---|---|---|---|
| **Systemowy (SAPI/Android/Apple)** | tak (Ewa, Zosia, Google polski, Microsoft) | tak | zależna od pakietu; offline | darmowe, w aplikacji już jest |
| **Microsoft Azure Neural** | `pl-PL-ZofiaNeural`, `pl-PL-MarekNeural`, `pl-PL-AgnieszkaNeural` | `en-US-JennyNeural`, `en-GB-SoniaNeural` | bardzo wysoka | płatne za znak; **głosy `*MultilingualNeural`** (np. `en-US-AvaMultilingualNeural`, `en-US-AndrewMultilingualNeural`) mówią jednym głosem w wielu językach |
| **Google Cloud TTS** | `pl-PL-Chirp3-HD-*` (30+ głosów), `pl-PL-Wavenet-F/G`, `pl-PL-Standard-F/G` | `en-US-Chirp3-HD-*` | najwyższa (Chirp 3 HD) | płatne; Gemini-TTS (`gemini-3.1-flash-tts-preview`) ma PL jako GA |
| **ElevenLabs** | Multilingual v2 / v3 / Flash v2.5 (PL wspierany) | tak | ocena native speakerów: **PL 4,1/5**, EN 4,8/5 | płatne; Flash ~75 ms, v3 74 języki |
| **AWS Polly** | `Ewa`, `Ola` (neural) | `Joanna`, `Matthew` | wysoka | płatne |

Wniosek: dla **jednej persony mówiącej dwoma językami** najlepsze są głosy **multilingual** (Azure
`*MultilingualNeural`) lub ElevenLabs v3/Flash. Dla trybu offline i zerowego kosztu — systemowe,
z osobnym wyborem per język (to właśnie wdrożyliśmy).

---

## 3. Co jeszcze można dodać (kolejne kroki)

1. **Serwerowy TTS Gemini** (`/api/tts`) — mamy klucz Gemini; Gemini-TTS obsługuje `pl-PL` i `en-US` (GA),
   jakość zbliżona do Chirp 3 HD, cache po SHA-256 tekstu eliminuje powtórne koszty.
2. **Azure multilingual** jako „persona” — jeden głos PL+EN, spójny charakter tutora (wymaga klucza Azure).
3. **Fallback jakości**: jeśli wybrany głos nie istnieje na urządzeniu (np. po zmianie telefonu),
   `resolvePolishVoice()` i `resolveVoiceForSpeech()` schodzą do najlepszego dostępnego — bez błędu.

---

## 4. Ograniczenia

- Lista głosów to **głosy systemowe**. PWA nie może pobrać głosów z chmury bez własnego TTS po stronie serwera.
- Na Androidzie pakiety głosowe instaluje się w: Ustawienia → Język → Syntezator mowy → Dane głosowe.
- iOS wymaga głosów „Enhanced/Premium" pobranych ręcznie (Ustawienia → Dostępność → Treść i czytanie).
- W APK głos jest wybierany przez `applyBestVoiceForLocale()`, więc ręczny wybór z UI dotyczy PWA/przeglądarki.

---

## 5. Źródła

1. Azure — lista głosów i języków (m.in. `pl-PL-ZofiaNeural`, `en-US-AvaMultilingualNeural`): https://learn.microsoft.com/en-us/azure/ai-services/speech-service/language-support
2. Google Cloud TTS — lista głosów (Chirp 3 HD dla `pl-PL`): https://docs.cloud.google.com/text-to-speech/docs/list-voices-and-types
3. Google Cloud TTS — Chirp 3 HD, lista języków: https://docs.cloud.google.com/text-to-speech/docs/chirp3-hd
4. Gemini-TTS — języki GA (PL, EN) i głosy: https://docs.cloud.google.com/text-to-speech/docs/gemini-tts
5. ElevenLabs — modele i języki (PL w Multilingual v2/v3/Flash): https://elevenlabs.io/docs/overview/models
6. ElevenLabs — ocena jakości PL 4,1/5 (test native speakerów, 2026): https://theplanettools.ai/blog/elevenlabs-multilingual-70-languages-tested-2026
