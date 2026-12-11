# Specyfikacja wdrożenia: Moduł Samochodowy (Drive Mode)

Wersja: **3.42.0 / 358**. Dokument opisuje wdrożoną implementację (klasa `DriveSession` zamiast reduktora); pozycje oznaczone P2/P3 pozostają niezrealizowane.
Wszystkie ścieżki są względne wobec `/root/workspace/SpeakFlow`.

---

## 0. Zakres i zasady

**W zakresie:** nowy widok „Tryb Samochodowy", silnik sesji, duże UI, pętla pytanie→odpowiedź→korekta→powtórka,
obsługa przerwań audio, wake lock, MediaSession, komendy głosowe, zapis sesji, testy.

**Poza zakresem (P2/P3):** integracja z nawigacją, sterowanie z kierownicy, tryb offline, raport audio po przejeździe.

**Zasada:** kierowca nie dotyka ekranu. Każdy stan ma odpowiednik dźwiękowy. Maks. **2** powtórki, maks. **45 min** sesji.

---

## 1. Pliki do utworzenia / zmiany

| Plik | Akcja | Zawartość |
|---|---|---|
| `src/types/drive.ts` | **nowy** | typy: `DriveMode`, `DriveConfig`, `DriveItem`, `DriveState`, `DriveEvent`, `DriveSessionResult` |
| `src/services/driveEngine.ts` | **nowy** | czysta logika: normalizacja, ocena odpowiedzi, reducer stanów (bez DOM/audio) |
| `src/services/driveAudio.ts` | **nowy** | earcony, wake lock, MediaSession, mostek do Android `window.SpeakFlowDrive` |
| `src/hooks/useDriveSession.ts` | **nowy** | spina `driveEngine` + `UtteranceRecorder` + `speakText` + przerwania |
| `src/views/DriveModeView.tsx` | **nowy** | ekran w ciemno: 2–3 przyciski 120×120 px, tryb nocny |
| `src/components/DriveModeCard.tsx` | **nowy** | kafelek na ekranie Start („Tryb Samochodowy — jedziesz?") |
| `src/App.tsx` | zmiana | `TabType` + `'drive'`, import lazy, render `<DriveModeView>`, kafelek na dashboardzie |
| `src/types.ts` | zmiana | dodać `'drive'` do `TabType` |
| `src/views/SettingsView.tsx` | zmiana | sekcja „Tryb Samochodowy": okno odpowiedzi, tempo, kalibracja szumu, auto-pauza |
| `src/i18n/translations.ts` | zmiana | klucze `drive.*` (PL/EN) |
| `scripts/validate-p5.ts` | **nowy** | testy reducera i oceny odpowiedzi (bez przeglądarki) |
| `android-apk/src/app/fluentbuddy/s22/MainActivity.java` | zmiana | rejestracja `addJavascriptInterface(new DriveBridge(), "SpeakFlowDrive")` |
| `android-apk/src/app/fluentbuddy/s22/DriveAudioService.java` | **nowy** | foreground service, audio focus, MediaSession, wake lock, `BECOMING_NOISY` |
| `android-apk/src/main/AndroidManifest.xml` | zmiana | `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `WAKE_LOCK`, `<service>` |
| `public/ota-manifest.json` | auto | generowany przy buildzie |

---

## 2. Model danych — `src/types/drive.ts`

```ts
export type DriveMode = 'reaction' | 'shadow' | 'scenario' | 'sos' | 'micro';

export interface DriveConfig {
  mode: DriveMode;
  answerWindowMs: number;      // 4000 | 6000 | 8000, default 6000
  promptRate: number;          // 0.85–1.05, default 0.92 (PL)
  modelRate: number;           // 0.85–1.00, default 0.90 (EN)
  maxRepeats: 2;               // stała, nie konfigurowalna
  noiseCalibration: boolean;   // default true
  autoPauseOnCall: boolean;    // default true
  voiceCommands: boolean;      // default true
  sessionLimitMs: number;      // 45 * 60 * 1000
}

export interface DriveItem {
  phraseId: string;
  english: string;             // phrase.phrase
  polish: string;              // phrase.translation — to czyta lektor PL
  level?: EnglishLevel;
}

export type DriveState =
  | { phase: 'idle' }
  | { phase: 'prompt'; itemIndex: number }
  | { phase: 'answer'; itemIndex: number; attempt: 0 | 1 | 2; deadlineAt: number }
  | { phase: 'verify'; itemIndex: number; attempt: 0 | 1 | 2; transcript: string; startedAt: number }
  | { phase: 'correct'; itemIndex: number; attempt: 1 | 2 }
  | { phase: 'praise'; itemIndex: number; firstTry: boolean }
  | { phase: 'missed'; itemIndex: number }
  | { phase: 'paused'; reason: 'call' | 'noisy' | 'manual' | 'hidden' }
  | { phase: 'finished'; result: DriveSessionResult };

export type DriveEvent =
  | { type: 'START'; items: DriveItem[] }
  | { type: 'PROMPT_DONE' }
  | { type: 'ANSWER_CAPTURED'; transcript: string }
  | { type: 'ANSWER_TIMEOUT' }
  | { type: 'MODEL_DONE' }
  | { type: 'PRAISE_DONE' }
  | { type: 'MISSED_DONE' }
  | { type: 'SKIP' }        // „dalej"
  | { type: 'REPEAT' }      // „powtórz"
  | { type: 'STOP' }        // „stop"
  | { type: 'PAUSE'; reason: 'call' | 'noisy' | 'manual' | 'hidden' }
  | { type: 'RESUME' }
  | { type: 'TICK'; now: number };

export interface DriveAttempt {
  transcript: string;
  verdict: 'ok' | 'near' | 'miss';
  ratio: number;              // 0..1
  attempt: 0 | 1 | 2;
}

export interface DriveSessionResult {
  id: string;                 // crypto.randomUUID()
  startedAt: string;          // ISO
  finishedAt: string;
  mode: DriveMode;
  total: number;
  firstTryCorrect: number;
  correctAfterRepeat: number;
  missed: number;
  items: Array<{ phraseId: string; attempts: DriveAttempt[]; result: 'first' | 'repeat' | 'missed' }>;
}
```

**Klucze localStorage** (konwencja `fluent_buddy_*`):

| Klucz | Zawartość |
|---|---|
| `fluent_buddy_drive_settings_v1` | `DriveConfig` |
| `fluent_buddy_drive_history_v1` | ostatnie 30 `DriveSessionResult` (bez audio i bez transkryptów) |
| `fluent_buddy_drive_autostart_v1` | `'1'` jeśli użytkownik chce kafelek na Start |

---

## 3. Ocena odpowiedzi — dokładne reguły

Plik: `src/services/driveEngine.ts`.

### 3.1 Normalizacja (`normalizeAnswer`)

1. `toLowerCase()`, `normalize('NFD')` + usunięcie znaków diakrytycznych („ł" → „l").
2. Zamiana liczb słownie na cyfry **tylko w kierunku target→spoken** („two" ↔ „2").
3. Usunięcie interpunkcji, wielokrotnych spacji.
4. Usunięcie wypełniaczy: `uh, um, er, ah, like, you know, no, well` — **tylko gdy nie ma ich w target**.
5. Kontrakcje: `i'm` → `i am`, `don't` → `do not`, `it's` → `it is` (mapa 12 par).

### 3.2 Ocena (`evaluateAnswer(target, spoken)`)

Wynik oparty na `scorePhraseWords` z `src/utils/wordMatch.ts`:

| Warunek | Werdykt |
|---|---|
| `ratio >= 0.70` i brak słów `miss` na słowach kluczowych (rzeczowniki/czasowniki) | `ok` |
| `ratio >= 0.50` | `near` → traktowane jak błąd (powtórka) |
| inaczej | `miss` |
| transcript pusty lub < 2 słowa | `miss` |

`słowa kluczowe` = tokeny target o długości ≥ 4 znaków; `miss` na kluczowym obniża werdykt o jeden poziom.

### 3.3 Reducer (`reduceDrive(state, event, config)`)

Czysta funkcja: `{ state, actions }`, gdzie `actions` to lista poleceń dla hooka:
`SPEAK_PROMPT`, `SPEAK_MODEL`, `SPEAK_PRAISE`, `SPEAK_MISSED`, `OPEN_MIC`, `CLOSE_MIC`, `EARCORN(kind)`, `ADVANCE`, `FINISH`, `PAUSE_MIC`, `RESUME_MIC`.

| Stan | Zdarzenie | Warunek | Akcje | Nowy stan |
|---|---|---|---|---|
| idle | START | — | `SPEAK_PROMPT`, `EARCORN('prompt')` | prompt(0) |
| prompt | PROMPT_DONE | — | `OPEN_MIC` | answer(0, attempt 0, deadline now+window) |
| answer | ANSWER_CAPTURED | — | `CLOSE_MIC` | verify |
| answer | ANSWER_TIMEOUT | attempt < 2 | `SPEAK_MODEL`, `EARCORN('retry')` | correct(attempt+1) |
| answer | ANSWER_TIMEOUT | attempt = 2 | `SPEAK_MISSED`, `EARCORN('miss')` | missed |
| answer | STOP | — | `CLOSE_MIC`, `FINISH` | finished |
| answer | SKIP | — | `CLOSE_MIC`, `ADVANCE` | prompt(next) lub finished |
| verify | (wynik ok) | — | `SPEAK_PRAISE`, `EARCORN('ok')`, `ADVANCE` | praise |
| verify | (wynik near/miss) | attempt < 2 | `SPEAK_MODEL`, `EARCORN('retry')` | correct(attempt+1) |
| verify | (wynik near/miss) | attempt = 2 | `SPEAK_MISSED`, `EARCORN('miss')` | missed |
| correct | MODEL_DONE | — | `OPEN_MIC` | answer(attempt, deadline now+window) |
| praise | PRAISE_DONE | — | `ADVANCE` | prompt(next) / finished |
| missed | MISSED_DONE | — | `ADVANCE` | prompt(next) / finished |
| dowolny | PAUSE | — | `PAUSE_MIC` | paused(reason) |
| paused | RESUME | — | `RESUME_MIC` (jeśli answer) | poprzedni stan |
| dowolny | TICK | `now > sessionLimit` | `CLOSE_MIC`, `FINISH` | finished |

**Twarde limity:**
- `maxRepeats = 2` — trzeciej prośby nie ma nigdy.
- odpowiedź dłuższa niż 12 s jest przerywana (`MAX_UTTERANCE_MS` z `voiceCapture`).
- odpowiedź po deadline (np. spóźniona transkrypcja) jest odrzucana, jeśli `startedAtMs > deadlineAt`.

---

## 4. Hook `useDriveSession` — kontrakt

```ts
export interface DriveSessionApi {
  state: DriveState;
  config: DriveConfig;
  items: DriveItem[];
  index: number;
  start(items?: DriveItem[]): Promise<void>;
  stop(reason?: 'manual' | 'finished'): void;
  skip(): void;
  repeat(): void;
  pause(reason: 'call' | 'noisy' | 'manual' | 'hidden'): void;
  resume(): void;
  updateConfig(patch: Partial<DriveConfig>): void;
  micLevel: number;
  lastHeard: string | null;
}
```

Zasady wykonania akcji:

| Akcja | Implementacja |
|---|---|
| `SPEAK_PROMPT` | `await speakText(item.polish, 'american', config.promptRate, '', undefined, cb)`; **nigdy nie czyta angielskiego** przed odpowiedzią |
| `OPEN_MIC` | `recorder = new UtteranceRecorder(); recorder.start({ silenceTimeoutMs: 1400, onLevel, onUtterance, onError })` |
| `CLOSE_MIC` | `recorder.cancel()`; `stopSpeaking()` |
| `SPEAK_MODEL` | `speakText(item.english, accent, config.modelRate, '', undefined, cb)` — głos EN (routing z `languageSegments` gwarantuje EN) |
| `SPEAK_PRAISE` | losowo z 6 szablonów PL („Świetnie", „Dokładnie tak", „Naturalnie", „Bardzo dobrze", „Tak trzymaj", „Poprawnie") — bez powtórek w obrębie sesji |
| `SPEAK_MISSED` | „Zapamiętaj to zdanie:" + model EN |
| `EARCORN` | `playDriveEarcon('prompt' | 'ok' | 'retry' | 'miss')` z `driveAudio.ts` |

Każde wywołanie `speakText` musi mieć callback `onEnd` → wywołanie `dispatch({type:...})`. Timeout awaryjny 12 s na każdy stan mówienia (jeśli `onEnd` nie przyjdzie).

**Transkrypcja:** `transcribeUtterance(utterance, { apiKey, groqApiKey, timeoutMs: 15000 })`; przy błędzie → `ANSWER_TIMEOUT` (nie wystawiaj fałszywej oceny). W APK mostek natywny ma już fallback do Gemini.

---

## 5. Widok `DriveModeView.tsx`

### 5.1 Układ (mobile 360×640 minimum)

```
safe-area-top
┌────────────────────────────────────────┐
│ 3 / 10        ⏸         ✕             │  48 px wysokości, 3 strefy
│                                        │
│ „chciałbym kawę"                       │  28–34 px, max 3 linie
│                                        │
│ ┌──────────────┐ ┌──────────────┐      │
│ │   POWTÓRZ    │ │    DALEJ     │      │  120×120, gap 16
│ └──────────────┘ └──────────────┘      │
│                                        │
│ ● mikrofon (zielony/czerwony)          │  12 px kropka + tekst
└────────────────────────────────────────┘
```

- Kolory: tło `#0B1220`, tekst `#F8FAFC`, przyciski `#1F2937` z obramowaniem `#334155`.
- Brak scrolla (`h-dvh overflow-hidden`), `touch-action: manipulation`, `user-select: none`.
- Przyciski: `min-w-[120px] min-h-[120px]`, `aria-label`, `role="button"`, focus ring 4 px.
- Podwójne tapnięcie w lewy górny róg = natychmiastowy STOP (bezpiecznik).
- Ekran gaśnie po 15 s bez interakcji; `wakeLock` tylko podczas `answer` i `speaking`.

### 5.2 Stany widoczne

| Faza | Tekst | Kropka | Dodatkowo |
|---|---|---|---|
| prompt | „Słuchaj…" | szara | — |
| answer | „Twoja kolej" + licznik sekund | zielona pulsująca | VU-meter (`AudioLevelMeter`) 10 słupków |
| correct | „Posłuchaj i powtórz (1/2)" | żółta | — |
| praise | „✓ Dobrze" | zielona | — |
| missed | „Zapamiętaj" | czerwona | — |
| paused | „Pauza — rozmowa" | szara | przycisk WZNÓW |

Tryb pasażera (P2) ukryty za flagą — poza MVP.

---

## 6. `driveAudio.ts` — dźwięk i tło

```ts
export function playDriveEarcon(kind: 'prompt' | 'ok' | 'retry' | 'miss'): void;
export async function acquireWakeLock(): Promise<void>;
export function releaseWakeLock(): void;
export function setMediaSession(state: { title: string; artist?: string; position?: number; duration?: number }): void;
export function initDriveAndroidBridge(handlers: {
  onPause: (reason: 'call' | 'noisy') => void;
  onResume: () => void;
}): () => void;
```

**Earcony (WebAudio, bez plików):**

| kind | Częstotliwości | Czas |
|---|---|---|
| `prompt` | 660 → 880 Hz | 120 ms |
| `ok` | 523 → 784 Hz | 180 ms |
| `retry` | 440 → 330 Hz | 200 ms |
| `miss` | 220 Hz + 196 Hz | 260 ms |

**Wake lock:** `navigator.wakeLock.request('screen')` w `try/catch`; zwolnienie w `visibilitychange` i po 15 s bezczynności. W APK dodatkowo `PowerManager.PARTIAL_WAKE_LOCK` w serwisie.

**MediaSession:** `navigator.mediaSession.metadata = new MediaMetadata({title:'SpeakFlow — 3/10', artist:'Tryb Samochodowy'})`; `setActionHandler('nexttrack', skip)`, `('previoustrack', repeat)`, `('pause', pause)`, `('play', resume)`.

**Mostek Android** (`window.SpeakFlowDrive`):

| Metoda JS→Java | Efekt |
|---|---|
| `startForeground()` | uruchamia `DriveAudioService` (notyfikacja, wake lock, audio focus) |
| `stopForeground()` | zatrzymuje serwis |
| `requestDuck(true/false)` | obniża głośność TTS o 60% podczas nawigacji |
| Java→JS: `onDriveEvent(json)` | `{"type":"pause","reason":"call"}` / `{"type":"resume"}` / `{"type":"noisy"}` |

---

## 7. Android — dokładne zmiany

### 7.1 `AndroidManifest.xml`

```xml
<uses-permission android:name="android.permission.WAKE_LOCK" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" android:maxSdkVersion="30" />
<service android:name=".DriveAudioService" android:exported="false"
         android:foregroundServiceType="mediaPlayback" />
```

### 7.2 `DriveAudioService.java`

- `onCreate`: `startForeground(7001, notification)`, `PowerManager.newWakeLock(PARTIAL_WAKE_LOCK)`, `AudioManager.requestAudioFocus(AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)`, `MediaSession` z tytułem „SpeakFlow".
- `AudioFocusRequest.Builder(AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(USAGE_MEDIA/CONTENT_TYPE_SPEECH)`.
- `OnAudioFocusChangeListener`: `LOSS` → `pause('call')`; `LOSS_TRANSIENT` → `pause('call')`; `GAIN` → `resume()`.
- `BroadcastReceiver` na `AudioManager.ACTION_AUDIO_BECOMING_NOISY` → `pause('noisy')`.
- `onDestroy`: zwolnienie focusa, wake locka, `stopForeground(true)`.
- Notyfikacja: kanał `speakflow_drive` (IMPORTANCE_LOW), akcje „Pauza"/„Stop".

### 7.3 `MainActivity.java`

- `webView.addJavascriptInterface(new DriveBridge(), "SpeakFlowDrive")`.
- `DriveBridge` metody `@JavascriptInterface`: `startForeground`, `stopForeground`, `requestDuck`.
- `webView.getSettings().setMediaPlaybackRequiresUserGesture(false)` (już wymagane dla TTS).
- W `onPause`/`onResume` Activity **nie zabijaj** serwisu; sesja żyje dalej.

---

## 8. Ustawienia (`SettingsView`)

Sekcja **„Tryb Samochodowy"** (nowa, id `drive`):

| Pole | Typ | Domyślnie |
|---|---|---|
| Domyślny tryb | select: Reakcja / Cień / Scenariusz / SOS / Mikro | Reakcja |
| Okno odpowiedzi | 4 / 6 / 8 s | 6 s |
| Tempo lektora PL | 0.85–1.05 (step 0.01) | 0.92 |
| Tempo wzorca EN | 0.85–1.00 | 0.90 |
| Kalibracja szumu | toggle | ON |
| Auto-pauza na połączenie | toggle | ON |
| Komendy głosowe | toggle | ON |
| Pokaż kafelek na Start | toggle | ON |
| Usuń historię przejazdów | przycisk + potwierdzenie | — |

---

## 9. Komendy głosowe

Sprawdzane **przed** oceną, tylko gdy `config.voiceCommands` i transkrypt ma ≤ 3 słowa:

| Komenda | Warianty | Akcja |
|---|---|---|
| dalej | `dalej`, `next`, `skip`, `następny` | `SKIP` |
| powtórz | `powtórz`, `repeat`, `again`, `jeszcze raz` | `REPEAT` (odtwarza prompt lub model, bez kary) |
| stop | `stop`, `koniec`, `zakończ`, `pause` | `STOP` (sesja zakończona, raport) |
| wolniej | `wolniej`, `slower` | `config.promptRate -= 0.05` (min 0.80) |
| głośniej | `głośniej`, `louder` | `+10%` głośności TTS (maks. 100%) |

**Zabezpieczenie:** jeśli docelowy zwrot zawiera słowo-komendę (np. „next"), komendy są wyłączone dla tego zwrotu.

---

## 10. Kalibracja szumu drogowego

1. Przy `START` (jeśli włączona): 3 s nasłuchu bez mówienia.
2. `baselineRms` = mediana RMS z 20 próbek.
3. `VAD threshold = clamp(0.0095, baselineRms * 2.4, 0.03)` oraz `noiseMultiplier = 1.9` (istniejące w `voiceCapture.ts`).
4. Wartości przekazywane do `VoiceCaptureSession` przez nowy opcjonalny parametr `noiseFloor?: number`.
5. Jeśli baseline > 0.02 → komunikat głosowy: „Głośno w samochodzie — mów bliżej mikrofonu".

---

## 11. Zapis sesji i statystyki

Po `FINISH`:

1. `speakText` podsumowania PL: „Sesja zakończona. 7 z 10 poprawnie za pierwszym razem, 2 zwroty do powtórki."
2. Zapis `DriveSessionResult` do `fluent_buddy_drive_history_v1` (max 30, bez transkryptów).
3. Dla każdego `result === 'first' | 'repeat'` → `onPracticePhraseSuccess(phraseId, english)` (SRS + statystyki mówienia).
4. Dla `missed` → status pozostaje bez zmian; `nextReviewAt` = jutro.
5. Ekran Raporty: nowa karta „Jazda samochodem" (liczba sesji, % pierwszego trafienia, średnia powtórek).

---

## 12. i18n — klucze do dodania

```
drive.title, drive.subtitle, drive.start, drive.stop, drive.pause, drive.resume,
drive.repeat, drive.next, drive.listen, drive.yourTurn, drive.correct, drive.praise,
drive.missed, drive.summary, drive.noMic, drive.noEnglishVoice,
drive.mode.reaction|shadow|scenario|sos|micro,
drive.settings.answerWindow, drive.settings.rates, drive.settings.noise,
drive.settings.autoPause, drive.settings.voiceCommands, drive.settings.card,
drive.history.clear, drive.history.title
```

---

## 13. Testy

### 13.1 `scripts/validate-p5.ts` (bez przeglądarki, ≥ 18 sprawdzeń)

| Test | Oczekiwany wynik |
|---|---|
| `evaluateAnswer('I would like a coffee', 'I would like a coffee')` | `ok`, ratio 1 |
| `evaluateAnswer(..., 'I like coffee')` | `near` |
| `evaluateAnswer(..., 'coffee please')` | `miss` |
| `evaluateAnswer(..., '')` | `miss` |
| kontrakcje `don't` vs `do not` | `ok` |
| liczby `two` vs `2` | `ok` |
| wypełniacze `uh, like` | nie obniżają do `miss` |
| kluczowe słowo pominięte | max `near` |
| reducer: błędna odpowiedź ×2 → `missed`, brak trzeciej próby | zgodne |
| reducer: `SKIP` w `answer` → następny prompt | zgodne |
| reducer: `STOP` → `finished` + `FINISH` | zgodne |
| reducer: `TICK` po 45 min → `finished` | zgodne |
| reducer: `PAUSE`/`RESUME` wraca do `answer` z tym samym deadline | zgodne |
| spóźniona transkrypcja (`startedAtMs > deadlineAt`) | odrzucona |
| komenda „next" przy zwrocie „next" | wyłączona |
| limit 30 sesji w historii | stare usuwane |
| brak EN głosu + brak klucza → plan lokalny (z `languageSegments`) | bez wyjątku |
| `summary` liczy first/repeat/missed poprawnie | zgodne |

### 13.2 Integracja w przeglądarce (fake audio)

- podstawiony `UtteranceRecorder` (natychmiastowe transkrypty) i `speakText` (natychmiastowy `onEnd`),
- scenariusz: 3 zwroty, 1 błędny → sprawdzić kolejność: prompt → answer → correct → answer → praise → prompt,
- asercja: liczba wywołań `SPEAK_MODEL` = 1, `SPEAK_PRAISE` = 1, brak trzeciej powtórki.

### 13.3 Checklista na urządzeniu (manual)

1. Sesja 10 zwrotów bez dotykania ekranu.
2. Zablokowany ekran 10 min → sesja trwa.
3. Połączenie przychodzące → pauza; po zakończeniu wznawia.
4. Odłączenie Bluetooth → dźwięk nie idzie na głośnik telefonu.
5. Nawigacja mówi → TTS ścisza się (ducking).
6. Hałas (okno otwarte) → kalibracja, brak fałszywych „cisza".
7. „Stop" głosem → natychmiastowy koniec + podsumowanie.
8. Błędna odpowiedź → maks. 2 powtórki, potem „Zapamiętaj".

---

## 14. Kolejność commitów i szacunek

| # | Commit | Zawartość | Czas |
|---|---|---|---|
| 1 | `feat(drive): types and pure engine` | `types/drive.ts`, `driveEngine.ts`, `validate-p5.ts` | 3 h |
| 2 | `feat(drive): hook and audio helpers` | `useDriveSession.ts`, `driveAudio.ts` (earcony, wakeLock, mediaSession) | 3 h |
| 3 | `feat(drive): screen and entry point` | `DriveModeView.tsx`, `DriveModeCard.tsx`, `App.tsx`, `TabType` | 3 h |
| 4 | `feat(drive): settings and persistence` | sekcja w Ustawieniach, historia, karta w Raportach | 2 h |
| 5 | `feat(drive): android service` | `DriveAudioService.java`, manifest, bridge | 3 h |
| 6 | `test(drive): integration + docs` | testy przeglądarki, `docs/MODUL_SAMOCHODOWY.md` aktualizacja | 2 h |

**Razem ~16 h.** MVP bez kroku 5 = ~11 h; bez mostka Android sesja działa w PWA (bez audio focus).

---

## 15. Kryteria akceptacji (mierzalne)

| # | Kryterium | Próg |
|---|---|---|
| 1 | Start odpowiedzi po zakończeniu promptu | ≤ 300 ms |
| 2 | Cisza po odpowiedzi przed oceną | ≤ 1,5 s (transkrypcja) |
| 3 | Maks. liczba prób na zwrot | 3 (pierwsza + 2 powtórki) |
| 4 | Sesja 10 zwrotów | bez dotknięcia ekranu |
| 5 | Zablokowany ekran | sesja trwa ≥ 10 min |
| 6 | Przerwanie połączeniem | pauza < 500 ms, wznowienie po zakończeniu |
| 7 | Lektorzy | PL wyłącznie dla PL, EN wyłącznie dla EN (`validate-p4`) |
| 8 | Zapis sesji | 1 rekord, max 30 w historii |
| 9 | Bateria | wake lock zwolniony ≤ 15 s po ostatnim audio |
| 10 | Fałszywe oceny | 0 przy transkrypcie pustym (zawsze `miss`, nie `ok`) |

---

## 16. Ryzyka i fallbacki

| Ryzyko | Fallback |
|---|---|
| Brak mikrofonu / odmowa | widok pokazuje „Brak mikrofonu", sesja nie startuje, komunikat głosowy |
| Brak głosu EN i klucza | sesja działa na głosie lokalnym, banner z Ustawień (już istnieje) |
| TTS chmurowy wolny | `quality:'fast'`, prefetch (3.40.0), po 2 nieudanych fragmentach → głos systemowy |
| Android zabija WebView | serwis foreground utrzymuje sesję; po powrocie `RESUME` |
| Przeglądarka blokuje autoplay | pierwszy `speakText` po geście użytkownika (START) |
| Użytkownik chce przerwać | „stop", przycisk, podwójne tapnięcie w róg |
