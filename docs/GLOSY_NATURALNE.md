# Głosy naturalne i osobowość AI Buddy

Stan: **3.34.0 (build 343)**.

---

## 1. Skąd biorą się głosy

| Warstwa | Głosy | Koszt | Uwagi |
|---|---|---|---|
| Systemowe (przeglądarka / Android TTS) | wszystko, co ma urządzenie | darmo | jakość zależy od pakietu mowy |
| **Chmurowe Gemini** (nowe) | **30 prebuilt voices** (Kore, Puck, Charon, Fenrir, Leda, Aoede, Zephyr, Callirrhoe, Orus, Enceladus, … Sulafat) | klucz Gemini | identyczne na każdym urządzeniu, naturalne |

Modele TTS z fallbackiem: `gemini-3.8-flash-tts` → `gemini-3.1-flash-tts-preview` → `gemini-2.5-flash-preview-tts`.

> **Ważne (3.39.0):** Gemini 3.x TTS obsługuje **Interactions API** (`POST /v1beta/interactions`), a nie
> `models.generateContent`. Poprzednia wersja wysyłała `speechConfig` do `generation_config` i Google
> odrzucało żądanie (`Unknown name "speechConfig"`), dlatego głosy chmurowe były „niedostępne".
> Teraz używamy `model` + `input` + `response_format:{type:"audio"}` + `generation_config.speech_config:[{voice}]`,
> a odpowiedź to gotowy WAV (`steps[].content[].data`).

## 2. Jak wybrać

Ustawienia → **„Głosy wielojęzyczne: EN i PL"**:

1. Górne selektory — głosy **systemowe** (osobno EN i PL).
2. Blok **„Głosy chmurowe Gemini"** — osobno EN i PL; wybór zapisuje się jako `gemini:<Nazwa>`.
3. „Odsłuchaj" gra próbkę wybranym głosem; „Przetestuj oba głosy (EN → PL)" sprawdza oba.

Bez klucza Gemini aplikacja automatycznie wraca do głosu systemowego (żadnego cichego błędu).

### Jak to działa technicznie

```
speakText() → pref = gemini:Kore
  → POST /api/tts {text, voice, apiKey}
  → Gemini (PCM 24 kHz mono) → nagłówek WAV → base64
  → <audio> z playbackRate = wybrana prędkość
  (błąd/brak klucza → speakText z allowCloud=false, czyli głos systemowy)
```

Tekst jest przycinany do 600 znaków na żądanie, `rate` z Ustawień działa przez `playbackRate`.

## 2a. Mieszany tekst PL + EN (naprawione w 3.37.0)

Każde zdanie jest dzielone na fragmenty językowe (`src/utils/languageSegments.ts`) i każdy fragment
czyta **właściwy lektor**: polskie zdania → głos PL, angielskie zwroty → głos EN.

| Przykład | Plan odtwarzania |
|---|---|
| `Powtórz po mnie: Is the tap water safe to drink?` | `pl` → `en` |
| `Dziś poćwiczymy mówienie po angielsku.` | `pl` (bez przełączania na EN) |
| `He said: dzień dobry.` | `en` → `pl` |
| `Świetnie! Poprawnie.` | `pl` |

Przerwa między językami: 160 ms (zmiana głosu), między zdaniami PL 120 ms, w obrębie EN 0 ms.
Heurystyka: znaki diakrytyczne + lista słów funkcyjnych; brak API, działa offline.
Testy: `scripts/validate-p4.ts` (10 sprawdzeń).

### Wybór silnika per fragment (3.38.0)

`buildSpeechPlan()` decyduje dla każdego fragmentu:

| Sytuacja | Silnik |
|---|---|
| wybrany głos `gemini:<X>` dla danego języka | chmura Gemini |
| brak jakiegokolwiek głosu EN na urządzeniu **i jest klucz** | chmura Gemini dla fragmentów EN (inaczej polski lektor czytałby angielski) |
| głos systemowy dostępny | lokalny (PL lub EN) |
| brak głosu EN i brak klucza | lokalny z `lang=en-US` — jedyne możliwe, ale dodany warning w Ustawieniach |

W APK (brak `/api`) głosy chmurowe idą **bezpośrednio do Gemini** z kluczem użytkownika; jeśli
połączenie zawiedzie, aplikacja wraca do głosu systemowego. Przypisanie obiektu głosu z innego
realm (WebView/iframe) jest chronione `try/catch` — silnik dostaje `lang`, a nie wyjątek.

Weryfikacja planu (podstawione listy głosów, wydanie 3.38.0):

| Głosy na urządzeniu | Plan |
|---|---|
| PL + EN | `en → local`, `pl → local` |
| tylko PL, jest klucz | `en → **cloud** (Kore)`, `pl → local` |
| tylko PL, brak klucza | `en → local`, `pl → local` (z ostrzeżeniem w Ustawieniach) |

Weryfikacja w przeglądarce (podstawiony silnik mowy, wydanie 3.37.0):

| Tekst | Utterance | Głos |
|---|---|---|
| `Powtórz po mnie: Is the tap water safe to drink?` | `Powtórz po mnie:` → `Is the tap water safe to drink?` | `pl-PL` → `en-US` |
| `He said: dzień dobry.` | `He said:` → `dzień dobry.` | `en-US` → `pl-PL` |
| `Dziś poćwiczymy mówienie po angielsku.` | jeden fragment | `pl-PL` |

## 3. Gdzie wybiera się osobowość AI Buddy

Ustawienia → **„AI Buddy: osobowości, korekta i CEFR"** → pierwsze pole **„Osobowość używana w AI Buddy"**
(Alex / Sarah / David / Victoria / Liam / Max). Wybór obowiązuje od następnej wiadomości.

Ten sam wybór jest też dostępny w panelu AI Buddy (karty osobowości) i w sekcji „Osobowość & Prompt dla AI Buddy".
Edytujesz tam prompt każdej osobowości — zmiana nie wymaga restartu.

## 3a. Diagnostyka w Ustawieniach

W bloku „Głosy chmurowe Gemini" jest przycisk **„Sprawdź dostępność"**:

| Sytuacja | Komunikat |
|---|---|
| brak klucza | „Brak klucza Gemini — dodaj go w sekcji Gemini API" |
| klucz nieprawidłowy | „API key not valid. Please pass a valid API key." |
| działa | „Głosy chmurowe działają." |

## 3b. Opóźnienia (3.40.0)

| Mechanizm | Efekt |
|---|---|
| **Prefetch** | kolejne fragmenty (do 2) są zamawiane **równolegle** z pierwszym; w teście oba żądania startują w tej samej milisekundzie |
| **Cache audio (LRU 40)** | powtórka tego samego zdania = **0 żądań sieciowych** (zweryfikowane) |
| **Flash-Lite domyślnie** | `quality:'fast'` startuje od `gemini-3.8-flash-lite-tts`; `'best'` od `gemini-3.8-flash-tts` (np. odsłuch w Ustawieniach) |
| **Blob zamiast data-URI** | brak dekodowania base64 przy każdym `play()`, szybszy start |
| **Pomiar** | odpowiedź `/api/tts` zawiera `ms` i `cached`; „Sprawdź dostępność" pokazuje czas |

## 4. Ograniczenia

- Głosy chmurowe wymagają internetu i klucza Gemini; w APK bez sieci wracają do systemowych.
- TTS jest płatny za znaki (Gemini); klient ma cache LRU 40 (3.40.0), serwer cache 1 h z eviction (3.42.0).
- Systemowe głosy PL wymagają pakietu mowy w systemie (Android: Syntezator mowy → dane głosowe).
