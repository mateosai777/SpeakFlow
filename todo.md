# SpeakFlow — rejestr zmian

Plik prowadzony ręcznie. Każdy punkt: co zmieniono, w jakich plikach, jak sprawdzono.
Wersja aplikacji jest generowana z `version.json` do `src/version.ts` — nie edytuj numerów ręcznie.

Legenda: `[x]` wdrożone i zweryfikowane, `[~]` wdrożone, wymaga testu na urządzeniu, `[ ]` otwarte.

---

## 3.44.0 — tryby nauki A/B/C/D

- [x] **A. Pętla korekty** — PL→EN, ocena słowo po słowie, poprawna forma, odsłuch, jedna powtórka.
- [x] **B. Rozumienie w locie** — 6 scenek EN bez tekstu, 2 pytania o sens, ocena po znacznikach.
- [x] **C. Anty-tłumaczenie** — tylko audio PL, 5 s okno, tekst ukryty do feedbacku.
- [x] **D. Słówka 80/20** — 5 słów dziennie, produkcja zdania, wykrywanie użycia.
- [x] Domyślny tryb A, wybór w Ustawieniach i na ekranie treningu (`fluent_buddy_learning_mode_v1`).
- [x] `npm test` obejmuje P6 (24 sprawdzenia); docs/TRYBY_NAUKI.md.

## 3.42.0 — poprawki po audycie 2026-12-11

- [x] **Krytyczne błędy Drive Mode**: pauza (deadlock), podwójny `finish`, konfiguracja ignorowana, flagi repeat/skip, duch sesji po unmount, „Zakończ" bez podsumowania, pauza zjadająca próbę, `resume` w złą fazę, skip jako missed, tryb Cień, mówione podsumowanie.
- [x] **Inertne opcje**: kalibracja szumu (2 s baseline → `noiseFloor`), auto-pauza na połączenie, kafelek na Start.
- [x] **Serwer**: `trust proxy` + bucket per klasa, cache TTS (klucz quality/lang/voice, LRU), CORS tylko dla OTA, limity wejść AI, `soft→gentle`, `hasOwnProperty`, hosty :3000.
- [x] **Testy**: `npm test` obejmuje p0–p5; `validate-p5` 30 sprawdzeń z pauzą, konfiguracją, skipem i duplikatem finish.

## 3.41.0 — Moduł Samochodowy (MVP)

- [x] **Silnik** — `driveEngine.ts` (normalizacja, ocena 0.70/0.50, komendy głosowe, podsumowanie) + `driveSession.ts` (pętla z maks. 2 powtórkami, tryb Cień).
- [x] **Hook + audio** — `useDriveSession`, earcony, wake lock, MediaSession, mostek Android.
- [x] **UI** — `DriveModeView` (5 trybów, 2 duże przyciski, VU-meter), kafelek na Start, sekcja Ustawień z 9 opcjami, historia 30 sesji.
- [x] **Android** — `DriveAudioService` (foreground mediaPlayback, audio focus, BECOMING_NOISY, wake lock) + `DriveBridge` w `MainActivity`.
- [x] **Testy** — `validate-p5` 23/23 (ocena, komendy, symulowane sesje).

## 3.40.0 — opóźnienia głosów chmurowych

- [x] **Prefetch 2 fragmentów** — żądania PL/EN lecą równolegle (test: oba `fetch` w tej samej ms), zamiast czekać na koniec odtwarzania.
- [x] **Cache audio LRU 40** (object URL) — powtórka zdania nie wysyła żadnego żądania (zweryfikowane).
- [x] **Tryb `fast`** — `gemini-3.8-flash-lite-tts` pierwszy, `best` dla odsłuchu w Ustawieniach.
- [x] **Blob URL + `preload=auto`** — szybszy start odtwarzania niż data-URI.
- [x] **Pomiar**: `/api/tts` zwraca `ms`, `cached`; przycisk „Sprawdź dostępność" pokazuje czas.

## 3.39.0 — głosy chmurowe Gemini naprawione (Interactions API)

- [x] **Właściwy endpoint**: `POST /v1beta/interactions` zamiast `models.generateContent` — wcześniej Google odrzucało `speechConfig` (`Unknown name "speechConfig" at 'generation_config'`), przez co głosy chmurowe były niedostępne.
- [x] **Poprawne ciało żądania**: `input` + `response_format:{type:'audio'}` + `generation_config.speech_config:[{voice}]`, fallback modeli 3.8 → 3.1 → 2.5.
- [x] **APK**: bezpośrednie wywołanie tego samego API z kluczem użytkownika (bez `/api`).
- [x] **Diagnostyka w Ustawieniach**: przycisk „Sprawdź dostępność" pokazuje konkretny błąd (brak klucza / nieprawidłowy klucz / działa).
- [x] **Weryfikacja**: nieprawidłowy klucz → `API key not valid` (czyli żądanie jest już parsowane poprawnie); poprawny klucz wymaga testu u użytkownika.

## 3.38.3 — interjekcje EN, krawędzie klauzul, ostrzeżenie o braku głosu EN

- [x] **„Sure!", „Okay", „Wow"** i 9 innych angielskich interjekcji nie jest już czytane po polsku.
- [x] **Jednowyrazowa klauzula** (`Sure!`) szuka języka w sąsiedniej klauzuli, zamiast wpadać w język dominujący.
- [x] **Banner w AI Buddy**: gdy brak głosu EN i brak klucza — jasna informacja, dlaczego angielski brzmi źle + jak to naprawić.
- [x] **Test odpowiedzi AI Buddy** (`Sure! "I would like…" / Chodziło Ci o…`) → `en`, `pl`, `en`; `validate-p4` 19 sprawdzeń.

## 3.38.2 — segmentacja języka: naprawione 4 realne błędy

- [x] **Polskie słowa bez diakrytyków** (`lat`, `mieszkam`, `bilet`, `wypowiedz`) nie są już czytane po angielsku — lista PL + reguła „nieznane słowo dziedziczy najbliższego sąsiada".
- [x] **Angielskie „to/do/a"** nie rozbijają już zdania EN (`I want to go to the shop` zostaje jednym fragmentem EN) — tokeny wspólne są nierozstrzygające i rozstrzyga kontekst.
- [x] **Granice klauzul** (`:`, `.`, `?`) — `He said: dzień dobry. Do you understand?` → `en`, `pl`, `en` (wcześniej „Do" wpadało do polskiego).
- [x] **Zgodność języka głosu** — jawnie wybrany głos PL nigdy nie czyta fragmentu EN (i odwrotnie), nawet gdy `voiceURI` przyjdzie z ustawień.
- [x] **Testy**: `validate-p4` 17 sprawdzeń, w tym kolejność języków dla 8 zdań.

## 3.38.1 — TTS w APK bez /api + odporność na obce obiekty głosu

- [x] **APK: bezpośrednie Gemini TTS** — gdy `/api/tts` nie istnieje (`file://`), klient woła `generativelanguage` z kluczem użytkownika i sam składa WAV z PCM.
- [x] **`try/catch` na `utterance.voice`** — głos z innego realm (WebView/iframe) nie przerywa już sekwencji (wykryty `TypeError` w teście).
- [x] **`try/catch` wokół `speechSynthesis.speak`** — błąd silnika kończy fragment, zamiast wywalać pętlę.
- [x] **Weryfikacja**: `He said: dzień dobry.` → `en-US` + `pl-PL`, zero odrzuconych obietnic; `Powtórz po mnie: …` → `pl-PL` + `en-US`.

## 3.38.0 — lektor nie czyta już obcym językiem (fallback chmurowy)

- [x] **`buildSpeechPlan()`** — per fragment: wybrany głos `gemini:`, lokalny, albo chmura, gdy brak głosu EN na urządzeniu (i jest klucz).
- [x] **`resetVoiceCache()`** + nasłuch `voiceschanged` — instalacja pakietu mowy działa bez restartu.
- [x] **Plan odtwarzania** sekwencyjny (cloud/local mix) z przerwami 160/120/0 ms; watchdog 12 s.
- [x] **Ostrzeżenie w Ustawieniach**, gdy brak głosu EN: polski lektor przeczyta angielski niezrozumiale — zainstaluj pakiet lub wybierz głos chmurowy.
- [x] **Weryfikacja planu w przeglądarce** dla trzech konfiguracji głosów.

## 3.37.0 — osobny lektor dla każdego fragmentu (PL/EN)

- [x] **Segmentacja językowa** — `languageSegments.ts`: diakrytyki + słowa funkcyjne; 10 testów w `validate-p4`.
- [x] **`speakText` mówi per segment** — polskie zdania głosem PL, angielskie zwroty głosem EN, przerwy 160/120/0 ms.
- [x] **`buildSpeechParts()`** — czysta funkcja planowania, testowalna bez przeglądarki.
- [x] **`npm test`** obejmuje P2, P3, P4.

## 3.36.0 — poprawki po audycie: CSRF, nagłówki, limity, cache, publikacja APK

- [x] **Guard endpointów aktualizacji** — Host/Origin/Content-Type; `text/plain` 415, obcy Origin 403, obcy Host 403.
- [x] **Nagłówki bezpieczeństwa** — CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy; bez `X-Powered-By`.
- [x] **Limity per trasa** — `/api/ota/file` 300/min, `/api/tts` 15/min (429 zweryfikowane).
- [x] **Cache statusu 30 s** — 53 ms → 1,2 ms.
- [x] **`publish.mjs` buduje APK** i weryfikuje świeżość pliku.
- [x] **`npm test`** uruchamia walidacje P2/P3.
- [x] **Lazy `AiBuddyView`** — osobny chunk 62,67 kB.
- [x] **Usunięte śmieci** `public/assets/aistudio` (128 kB) z manifestu OTA.
- [x] **Cache TTS 1 h** i logi Groq za `DEBUG_BUDDY`.

## 3.34.0 — głosy chmurowe Gemini (30) + wybór osobowości w Ustawieniach

- [x] **`POST /api/tts`** — Gemini TTS (`gemini-3.8-flash-tts` → `3.1-flash-tts-preview` → `2.5-flash-preview-tts`), PCM 24 kHz → WAV, limit 600 znaków, walidacja klucza (400 `BRAK_KLUCZA`).
- [x] **30 głosów prebuilt** w Ustawieniach (blok „Głosy chmurowe Gemini", osobno EN i PL) + odsłuch i test EN → PL.
- [x] **Automatyczny fallback** — brak klucza/sieci/kwoty ⇒ powrót do głosu systemowego (`allowCloud=false`).
- [x] **Wybór osobowości** wprost w sekcji „AI Buddy: osobowości, korekta i CEFR" (select na górze).
- [x] **`stopSpeaking()`** anuluje też audio z chmury.
- [x] **Dokumentacja** — `docs/GLOSY_NATURALNE.md`.

## 3.33.0 — edytowalne prompty AI Buddy, packi słów CEFR, osobne głosy EN/PL w Ustawieniach

- [x] **Osobowości (6) edytowalne** — `BuddyPromptEditor`, nadpisania w `fluent_buddy_prompt_overrides_v1`.
- [x] **Tryb poprawiania błędów (4) i styl egzaminatora (3) edytowalne** — prompty zmieniane bez restartu.
- [x] **CEFR** — jasne wyjaśnienie, że poziom wybiera użytkownik; prompt per poziom (A1–C2) + własna paczka słów (max 120), przekazywane do serwera jako `promptOverrides`.
- [x] **Głosy wielojęzyczne w osobnym ekranie Ustawień** — dedykowana sekcja z dwoma selektorami (EN/PL), filtrem, odświeżaniem listy, odsłuchem i testem „EN → PL".
- [x] **Audio Coach: nowa pętla** — pytanie → próba → maks. 2 prośby o powtórkę → pochwała (zielony) lub „Zapamiętaj to zdanie" i przejście dalej.
- [x] **Usunięte komendy głosowe czyszczenia** — zostaje przycisk „Wyczyść (Esc)" i Esc.
- [x] **Walidacja** — `scripts/validate-p3.ts` (7/7), `validate-p2.ts` (13/13).

## 3.31.0 — sens wypowiedzi, tłumaczenie, czyszczenie karty, jaśniejsze przyciski

- [x] **Ocena sensowności transkrypcji** — `utteranceQuality.ts`: cyrylica/inny język, gibberish, za krótkie; zamiast „wpleć zwrot" użytkownik widzi powód.
- [x] **„Usłyszano" + „Znaczenie (PL)"** — Codzienny Trening pokazuje transkrypcję i tłumaczenie zdania (`/api/buddy/translate-message`), więc wiadomo, czy wypowiedź ma sens.
- [x] **Fast-Talk: „Wyczyść (Esc)" + komendy głosowe** — „clear", „wyczyść", „skasuj", „usuń", „od nowa", „reset"; Esc z klawiatury.
- [x] **Naprawa przeskakującego słowa** — `CapturedUtterance.startedAtMs`; późna transkrypcja poprawia poprzednią kartę zamiast wchodzić do nowej.
- [x] **Jasne etykiety** — „Dyktuj" → „Nagraj zdanie", „Mikrofon na stałe" → „Tryb Hands-Free" + legenda różnic pod przyciskami.
- [x] **Walidacja** — `scripts/validate-p2.ts`, 24 sprawdzenia (heurystyki języka i komend).

## 3.30.0 — VU-meter, status mikrofonu, wskazówka klucza w APK

- [x] **`AudioLevelMeter`** — 18-segmentowy waveform z realnego RMS + statusy (`mikrofon wył.` / `oczekuje na mowę` / `mów teraz` / `brak sygnału` po 1,8 s ciszy).
- [x] **Widoki z metrem** — Codzienny Trening (krok nauki i ćwiczenia), AI Buddy (tryb głosowy i Hands-Free), Zwroty (wymowa), Pary minimalne, Fast-Talk.
- [x] **APK bez klucza** — jawny komunikat: transkrypcja wymaga klucza Gemini (brak backendu w APK).
- [x] **Dokumentacja** — `docs/MIKROFON_I_TRANSKRYPCJA.md` (przyczyny, wymagania, checklista diagnostyczna).

## 3.29.0 — Głosy PL/EN + naprawa transkrypcji w APK + komunikat błędu mikrofonu

- [x] **Wybór głosu per język** — `src/utils/voicePrefs.ts` (`fluent_buddy_voice_en_v1`, `..._pl_v1`), `aiService.buildUtterance` używa preferencji dla wykrytego języka; „Auto" = najlepszy dostępny.
- [x] **UI głosów wielojęzycznych** — Ustawienia: dwa selektory (EN/PL) z rankingiem naturalnych głosów, „Odsłuchaj", licznik dostępnych, podpowiedź instalacji pakietów.
- [x] **APK: transkrypcja bez zależności od `/api`** — `AndroidAudioTranscribe` po niepowodzeniu wysyła WAV wprost do Gemini (`gemini-2.0-flash`) z kluczem użytkownika; wcześniej `fluentbuddy.local/api/...` nie istniał, więc nic nie wracało.
- [x] **Widoczny błąd mikrofonu/transkrypcji** w Codzienny Trening — komunikat pod przyciskami zamiast cichego niepowodzenia.
- [x] **Dokumentacja** — `docs/GLOSY_PL_EN.md` (systemowe, Azure, Google Chirp 3/Gemini-TTS, ElevenLabs; koszt, jakość, ograniczenia).

## 3.28.0 — P1: ustawienia, pary minimalne, auto-SRS, shadowing A/B

- [x] **Ustawienia z researchu 9/9** — SRS 1/3/7/16/35/60, cel 12 min, timer A1/A2 5 s vs B1+ 3 s, auto-tune (cisza, tempo, progi) per CEFR + przełącznik w Ustawieniach, limit 8 nowych fraz z komunikatem 4:1.
- [x] **Pary minimalne PL→EN** — `src/data/minimalPairs.ts` (8 kontrastów z IPA i wskazówkami), `MinimalPairsDrill.tsx`: wzorzec → nagranie 16 kHz → dwustronna ocena (cel słyszany, kontrast nie).
- [x] **Auto-SRS z czatu** — `src/utils/recoveryWords.ts` + parser w `AiBuddyView.tsx`: „Did you mean X?" → karta w powtórkach, toast, limit 3/turę.
- [x] **Przypomnienia o serii** — `src/services/reminders.ts`: banner od 18:00, zgoda na powiadomienia, jedna notyfikacja dziennie (bez push — tylko przy otwartej aplikacji).
- [x] **Shadowing A/B** — `handleCompareAB` w `PhrasebookView.tsx`: wzorzec native → własne nagranie.
- [x] **Walidacja** — `scripts/validate-p1.ts` 21/21 PASS, `validate-p0.ts` 17/17, `tsc` 0 błędów, smoke UI (modal par, przełącznik auto-tune).
- [x] **Dokumentacja** — `docs/P1_UCZENIE_2026-12-06.md`.

## 3.27.0 — P0: feedback, korekta, sesja dnia, metryki

- [x] **Ocena wymowy słowo po słowie** — `src/utils/wordMatch.ts` (dopasowanie zachłanne, Levenshtein + wymóg tego samego początku), chipsy zielone/żółte/czerwone w `PhrasebookView.tsx`.
- [x] **Karta korekty po turze** — `POST /api/buddy/correct` (cache, 140 tokenów), `correctSentence()` w `buddyApi.ts`, karta pod bąbelkiem użytkownika; pomijana gdy zdanie poprawne lub tryb korekty `off`.
- [x] **Sesja dnia 12 min** — `src/components/DailySessionPanel.tsx`: SRS → Fast-Talk 5 kart → 3 min rozmowy → podsumowanie; przycisk na pulpicie (`dash.dailySession`), licznik i pasek postępu.
- [x] **Metryki mówienia (30 dni)** — `src/services/speakingMetrics.ts` + sekcja w `AnalyticsView.tsx`: WPM ważone minutami, wypełniacze, słowa aktywne, minuty, trend SVG.
- [x] **Walidacja** — `scripts/validate-p0.ts` (17/17 PASS), `tsc` 0 błędów, endpoint korekty przetestowany curl.
- [x] **Dokumentacja** — `docs/P0_UCZENIE_2026-12-05.md`, `docs/RESEARCH_LEARNING_APPS.md`.

## 3.26.1 — Wydajność i responsywność (audyt)

- [x] **Throttling streamingu** — `src/utils/streamThrottle.ts`, batch 120 ms w `AiBuddyView.tsx` (oba strumienie: scenariusz i zwykła rozmowa).
- [x] **Debounce zapisu sesji** — `App.tsx`: `sessionStorage` co 800 ms, pomijane podczas `isStreaming` (wcześniej każdy delta serializował 50 wiadomości).
- [x] **Timer Fast-Talk** — `FastTalkChallenge.tsx`: `setInterval` 50 → **250 ms**, pasek z `transition-all duration-200`.
- [x] **Kompresja HTTP** — `compression()` w `server.ts`; główny bundle **855 990 → 240 853 B** (3,55×).
- [x] **Cache nagłówków** — `/assets` → `max-age=31536000, immutable`; `index.html`/`sw.js` → `no-cache`.
- [x] **AudioWorklet** — `public/voice-processor.js` + `AudioWorkletNode` w `voiceCapture.ts`; VAD poza wątkiem UI, fallback do ScriptProcessor.
- [x] **ErrorBoundary** — `src/components/ErrorBoundary.tsx`, owinięty w `main.tsx`; koniec białego ekranu.
- [x] **Okno wiadomości** — 80 w DOM + „Pokaż N wcześniejszych" (`AiBuddyView.tsx`).
- [x] **Cache listy głosów** — `getVoicesCached()` + `primeVoicesCache()` w `App.tsx` (mniej opóźnień TTS na Androidzie).
- [x] **Cache hashy OTA** — `otaUpdate.service.ts` po `size` + `mtimeMs`; `/api/app-update/status` **25 ms** w ciepłym cache.
- [x] **Banner offline** — `navigator.onLine` + zdarzenia `online`/`offline` w `App.tsx`.
- [x] **Skrót w Fast-Talk** — `Space`/`Enter` = następna karta (poza polami tekstowymi).
- [x] **Audyt** — `docs/AUDYT_WYDAJNOSCI_2026-12-05.md` (znaleziska, dowody, pomiary przed/po, otwarte punkty).
- [x] **Usunięcie `motion`** — nieużywana zależność usunięta z `package.json` i `package-lock.json` (3.26.2).

## 3.26.0 — Polski lektor i polityka językowa

### Wymowa polska
- [x] **Detekcja języka tekstu** — `src/services/voiceCatalog.ts` → `isPolishSpeechText()`:
  diakrytyki `ąćęłńóśźż` albo ≥2 polskie słowa funkcyjne i ≥22% udziału. Zero wywołań modelu.
- [x] **Presety polskie w katalogu** — `preset:pl-female` (Zofia) i `preset:pl-male` (Marek),
  `lang: pl-PL`, preferowane silniki: Google polski, Paulina, Ewa, Agnieszka, Iwona, Maja / Marek, Jacek, Krzysztof, Jan.
- [x] **Rozwiązywanie głosu** — `resolvePolishVoice()` (wybrany preset → dokładny `voiceURI` → najlepszy `pl-PL`),
  `resolveBestVoiceForLanguage()` z rankingiem natural/neural/online/enhanced/premium/google.
- [x] **Ochrona krzyżowa** — `isPolishPresetId()`: polski preset nie steruje mową angielską; angielski głos nie czyta polskiego.
  Lista wyboru w Ustawieniach filtruje presety polskie (`SettingsView.tsx`).
- [x] **Ludzkie parametry** — `src/services/aiService.ts` → `buildUtterance()`: `rate` 0,80–1,10 (domyślnie 0,92),
  `pitch` 0,94–1,06, `sanitizeForSpeech(text, { polish: true })`.
- [x] **Prozodia zdaniowa** — `splitPolishProsody()` + sekwencyjne odtwarzanie w `speakText()`
  z pauzą 130 ms między zdaniami (koniec płaskiej, robotycznej jednej utterance).
- [~] **Android TTS** — `MainActivity.java` → `applyBestVoiceForLocale()`: wybór głosu po
  `Voice.getQuality()` (+4 offline, +2 `networkTts`), pomija `isNotInstalled()`; tempo `pl` przycinane do 0,85–1,10.
  Do potwierdzenia na telefonie z zainstalowanym polskim pakietem głosowym.

### Polityka językowa tutora
- [x] **Klasyfikator intencji** — `server/buddy/buddy.language.ts` → `analyzeUserLanguage()`:
  `polish_message` / `polish_word_slip` / `english`. Token występujący w obu językach (np. „to") nie liczy się jako angielski.
- [x] **Dyrektywa w promcie** — `buildLanguagePolicyDirective()` doklejana do `systemInstruction`
  w `server/buddy/buddy.service.ts` (`prepareBuddyContext`); działa dla Gemini i Groq.
- [x] **Zachowanie** — pełne pytanie po polsku → odpowiedź po polsku (1–3 zdania, zwrot angielski w cudzysłowie,
  krótkie wyjaśnienie); pojedyncze polskie słowo → dotychczasowy *word recovery* po angielsku.
- [x] **Testy heurystyki** (`npx tsx`): „Co to znaczy?" → `polish_message`, „I bought a paragon yesterday" → `english`,
  „Co znaczy receipt?" → `polish_message`, „Pokaż mi przykład zdania" → `polish_message`.
- [x] **Dokumentacja** — `docs/PL_TTS_I_POLITYKA_JEZYKOWA.md` (architektura, tabela zachowań, konfiguracja, testy, rollback).

---

## 3.25.2 — Zamknięcie obejścia Caddy na endpointach aktualizacji

- [x] **`isLoopbackRequest()` odrzuca `x-forwarded-for` / `x-real-ip`** — `server.ts`.
  Wcześniej ruch z LAN przez `https://192.168.3.15:3011` wyglądał jak loopback i przechodził bez tokenu.
- [x] Weryfikacja: `:3011` bez/złym tokenem → **401**, dobry token + obce repo → **403**,
  `:3010` z LAN bez tokenu → **401**, loopback + obce repo → **403**.

---

## 3.25.1 — Bezpieczeństwo endpointów aktualizacji + jeden silnik mikrofonu + lazy słownik

### Bezpieczeństwo
- [x] **`requireUpdateAuth`** — `server.ts`: token `x-app-update-token` / `Authorization: Bearer`
  ze zmiennej `APP_UPDATE_TOKEN`; bypass tylko dla `127.0.0.1` / `::1`; brak tokenu → **503** z instrukcją.
- [x] **`guardUpdateRepo`** — allowlist `repoUrl` = `mateosai777/SpeakFlow` przed `git pull`, bumpem i push.
- [x] **Klient** — `src/utils/updateAuth.ts` (`getUpdateToken`/`setUpdateToken`/`updateAuthHeaders`),
  pole „Token aktualizacji" w `AppUpdateCard.tsx`, nagłówki w `otaClient.ts` i `AppUpdateCard.tsx`.
- [x] **`.env`** — `APP_UPDATE_TOKEN` wygenerowany (`openssl rand -hex 24`), `chmod 600`, ignorowany przez git (`.env*`).

### Mikrofon
- [x] **`SpeechRecognition` usunięty z 4 ścieżek**: `DailyPracticeView.tsx`, `PhraseLowFrictionDrawer.tsx`,
  `HandsFreeAudioCoachModal.tsx`, micro-drill w `AiBuddyView.tsx` → `UtteranceRecorder` + `transcribeUtterance`.
- [x] Pozostało **1** wystąpienie `new SpeechRecognition` — `FastTalkChallenge.tsx` (celowy równoległy STT).
- [~] Do potwierdzenia na Androidzie: brak konfliktu mikrofonu w Daily Practice i Coach.

### Wydajność
- [x] **Lazy słownik** — `src/services/wordTranslator.ts`: `dynamic import('../data/wordDictionary')` + `preloadDictionary()`.
  Główny chunk **879 771 → 849 310 B** (gzip 253,5 → 240,0 kB), słownik jako osobny chunk **30,83 kB**.
- [x] Sprawdzone w przeglądarce: 0 żądań chunka przed kliknięciem słowa, 1 po kliknięciu, tłumaczenie natychmiastowe.

---

## 3.25.0 — Rejestracja głosu, transkrypcja, wersja, słownik

### Silnik nagrań
- [x] **VAD pod telefon** — `voiceCapture.ts`: próg RMS 0,015 → **0,0095**, mnożnik szumu 2,35 → **1,9**,
  margines 0,011 → 0,006, kalibracja tła max 0,032 → 0,022, minimum mowy 220 → 180 ms.
- [x] **Normalizacja WAV** — usunięcie składowej stałej + peak do **−1 dBFS** (`tanh`, max +12×), zawsze 16 kHz mono.
- [x] **Jeden właściciel mikrofonu** — `VoiceCaptureSession.start()` woła `stopAll(this)`; rejestr sesji w klasie.
- [x] **`recordingEngine.ts`** — `UtteranceRecorder`, `transcribeUtterance()` (najpierw mostek natywny APK,
  potem `/api/buddy/transcribe-bilingual`), `wavBase64ToObjectUrl()`.
- [x] **AI Buddy** — nieudana transkrypcja nie kasuje nagrania: `pendingUtterance` + ponowienie przyciskiem **Wyślij** (czerwony) i **Mikrofon**.
- [x] **Fast-Talk** — równoległy bufor WAV + auto-transkrypcja, scalanie z browserowym STT (`utils/transcriptMerge.ts`,
  najdłuższy sufiks/prefix), spóźniona transkrypcja podnosi ocenę zapisanego podejścia (okno 6 s).
- [x] **„Ćwicz wymowę"** — `MediaRecorder` + `SpeechRecognition` zastąpione jednym silnikiem 16 kHz WAV;
  ocena Zielony/Żółty/Czerwony, odsłuch własnego głosu (WAV), pasek poziomu, stan „Analizuję…".
- [x] **APK** — mostek `AndroidAudioTranscribe` (Java, `HttpURLConnection` → `/api/buddy/transcribe-bilingual`),
  rejestracja `addJavascriptInterface`, obsługa `__onAndroidAudioTranscribeResult`.

### Wersja
- [x] **`src/version.ts` = 100% autorytet** — generowany przez `scripts/bump-version.mjs` (wersja, build, commit, data).
- [x] **`detectAppVersion()`** zwraca stałe z builda; `localStorage` służy już tylko jako baza plików OTA
  (`detectServerVersion()` zachowany dla diagnostyki).
- [x] Test antysabotażu: `localStorage` ustawiony na `3.21.0` → UI pokazuje **3.25.0 · build 328**.

### Słownik
- [x] **`src/data/wordDictionary.ts`** — **1697** słów EN→PL, 0 pustych, generowane z pól `phrase:` i `example:`
  przez `scripts/build-word-dictionary.mjs` (Groq, partie 70, 22 s odstępu, retry na 429).
- [x] **Popover** — klik słowa w czacie → tłumaczenie + odsłuch; kolejność: słownik → cache `localStorage`
  (`fluent_buddy_word_translations_v1`) → `/api/buddy/translate-word` (Groq/Gemini, cache w pamięci).
- [x] Normalizacja porównań przez `normalizeWord()` (naprawiało zawieszony popover na „Tłumaczę…").

### UX
- [x] **Prędkość lektora 0,75–1,25 co 0,05** — Ustawienia (suwak + 6 presetów), panel AI Buddy, szybkie `−`/`+`
  przy polu tekstowym (test: 0,95 → 1,00 → 0,95).

---

## 3.24.1 — Przebudowa APK i porządki w buildzie

- [x] **Katalog projektu** `Fluent-Buddy` → `SpeakFlow`.
- [x] **Usunięte stare buildy** — APK 3.21, pliki `.idsig`, `dist/`, `dev-dist/`, `android-s22-apk/`.
- [x] **Build-tools 35.0.0** — `d8` z 34.0.0 padał `NullPointerException` na klasach z JDK 21.
- [x] **Stały keystore** — `~/.speakflow/speakflow.keystore`, alias `speakflow`, `SPEAKFLOW_KS_PASS`
  (wcześniej nowy klucz przy każdym buildzie → Android odrzucał aktualizacje).
- [x] **Wersja w buildzie** — manifest APK czyta `version.json` zamiast zaszytego `3.21.0`.
- [x] **Ikony per gęstość** — 48/72/96/144/192 px (`convert`), zamiast jednego rozmiaru 192.
- [x] APK **3.24.1 (327)**, label `SpeakFlow`, podpis v2+v3.

---

## 3.24.0 — Rebranding Fluent Buddy → SpeakFlow

- [x] Zmiana nazw w 31 plikach (UI, manifesty PWA, `package.json`, dokumentacja), pliki APK/instalatora przemianowane.
- [x] GitHub `mateosai777/Hermes-FB` → **`mateosai777/SpeakFlow`**; stare URL-e nadal odpowiadają (przekierowanie GitHuba).
- [x] **Logo** — wycięty symbol z załącznika, wygaszona prawa krawędź gradientem; ikony
  `pwa-192`, `pwa-512`, `pwa-maskable-512`, `apple-touch-icon`, `icon.svg`.
- [x] **Paleta z logo** — granat `#1A2536`, cyan `#0891B2`, mint `#2DD4BF`, koral `#FF6B4A`;
  remap skali `indigo` w `@theme` **oraz** w presecie `appearance.ts` (preset nadpisywał CSS w runtime).
- [x] **Nietknięte identyfikatory techniczne** — `packageId app.fluentbuddy.s22`, keystore `android-s22`,
  klucze `localStorage` `fluent_buddy_*` (utrata danych/aktualizacji po zmianie).

---

## Otwarte zadania

- [ ] **Test na fizycznym Androidzie**: VAD i normalizacja w Fast-Talk, „Ćwicz wymowę", micro-drill,
  natywna transkrypcja `AndroidAudioTranscribe`, jakość polskiego lektora po instalacji pakietu głosowego.
- [ ] **Testy jednostkowe** (`node:test`): `mergeTranscripts`, `normalizePcm`/nagłówek WAV,
  `detectUserLanguageIntent`, autorytet `src/version.ts`. Obecnie 0 testów.
- [ ] **Rate limit** na `/api/buddy/transcribe-bilingual` (np. 20 req/min per IP) — ochrona limitu Gemini/Groq.
- [ ] **Odchudzenie repo**: APK trzymany 3× (`public/`, `android-apk/`, kopia w `dist/`), `dist/` w gicie (4,8 MB). −4 MB na wydanie.
- [ ] **Podział `server.ts` (1598 linii) i `AiBuddyView.tsx` (2626 linii)** — trasy do `server/routes/`, hooki nagrywania do `hooks/`.
- [ ] **Rotacja `APP_UPDATE_TOKEN`** i wpisanie go na urządzeniach (Ustawienia → Aktualizacje).
- [ ] **Kolejkowanie callbacków mostka natywnego** (`__onAndroidAudioTranscribeResult`) — dwie szybkie transkrypcje mogą się nadpisać.
