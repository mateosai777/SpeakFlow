# Mikrofon, VU-meter i transkrypcja — diagnostyka

Stan na **3.30.0 (build 339)**.

---

## 1. VU-meter (nowe)

`src/components/AudioLevelMeter.tsx` — 18-segmentowy waveform z realnego RMS
(`VoiceCaptureSession.onLevel`, 0–100), wyświetlany w:

| Widok | Gdzie |
|---|---|
| Codzienny Trening — krok „Nauka zwrotu" | przy przycisku „Mikrofon na stałe" |
| Codzienny Trening — krok „Ćwiczenie" | pod przyciskami mikrofonu, nad komunikatem błędu |
| AI Buddy | w pasku wpisywania, gdy tryb głosowy aktywny (także Hands-Free) |
| Zwroty — „Ćwicz wymowę" | przy przycisku nagrywania |
| Pary minimalne | nad przyciskami wzorzec/nagraj |
| Fast-Talk | w górnym pasku karty |

Stany tekstowe: `mikrofon wył.` → `naciśnij mikrofon` / `oczekuje na mowę` → `mów teraz` (zielone słupki)
→ po 1,8 s ciszy przy aktywnym mikrofonie: **`brak sygnału`** (słupki czerwone).

Jeśli widzisz `brak sygnału`, mikrofon jest otwarty, ale nie dociera dźwięk — sprawdź uprawnienie,
inne aplikacje nagrywające, wyciszenie lub czy wybrany został właściwy mikrofon.

## 2. Dlaczego wcześniej „nic nie było słychać"

| Przyczyna | Warstwa | Naprawa |
|---|---|---|
| APK ładuje aplikację z `fluentbuddy.local`, gdzie `shouldInterceptRequest` serwuje **tylko pliki lokalne** — `/api/buddy/transcribe-bilingual` nie istnieje | APK | `AndroidAudioTranscribe` po niepowodzeniu wysyła WAV **wprost do Gemini** (`gemini-2.0-flash`) z kluczem z Ustawień |
| Brak klucza Gemini w APK → brak transkrypcji i ciche niepowodzenie | APK | komunikat: „APK nie ma serwera — wpisz klucz Gemini w Ustawieniach…" |
| Błąd nagrania/transkrypcji nie był pokazywany w Codzienny Trening | PWA | komunikat pod przyciskami mikrofonu (`micError`) |
| Brak informacji zwrotnej, czy mikrofon cokolwiek rejestruje | oba | VU-meter + status |

## 3. Wymagania

- **PWA**: adres musi być `https://` (lub `localhost`) — po `http://` przeglądarka blokuje mikrofon.
- **APK**: uprawnienie RECORD_AUDIO (aplikacja pyta przy pierwszym nagraniu) **oraz klucz Gemini**
  w Ustawieniach → klucz API. Bez klucza transkrypcja nie zadziała, bo APK nie ma backendu.
- **Android**: jednoczesne nagrywanie w dwóch aplikacjach jest niemożliwe — SpeakFlow zwalnia mikrofon
  przy przełączaniu widoków (`VoiceCaptureSession.stopAll`).

## 4. Co sprawdzić, gdy nadal nie działa

1. Czy VU-meter porusza się przy mówieniu?
   - nie → problem sprzętowy/uprawnienia (nie transkrypcja),
   - tak → problem transkrypcji (klucz API / sieć).
2. Czy pojawia się komunikat błędu? Jego treść wskazuje warstwę.
3. W APK: Ustawienia → klucz Gemini; w PWA: klucz Groq/Gemini w Ustawieniach (serwer też może mieć własny).
4. Test serwera: `curl -X POST /api/buddy/transcribe-bilingual` z krótkim WAV.
