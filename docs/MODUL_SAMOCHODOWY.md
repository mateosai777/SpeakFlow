# Moduł Samochodowy (Drive Mode) — propozycja rozbudowy

Stan: **3.41.0 / 356 — MVP wdrożone** (widok, pętla, ustawienia, historia, serwis Android).

---

## 1. Cel i zasada nadrzędna

Kierowca ma **nie dotykać ekranu** i **nie patrzeć na telefon**. Cała pętla jest dźwiękowa,
a telefon może leżeć w kieszeni, w uchwycie lub być zablokowany.

```
PL lektor:  „Powiedz po angielsku: chciałbym kawę."
            ↓ (okno 6 s, mikrofon cały czas otwarty)
Ty (EN):    „I would like a coffee."
            ↓ weryfikacja (te same słowa docelowe, próg 70%)
OK          → dźwięk „ding" + pochwała → następny zwrot
ŹLE / cisza → EN lektor mówi wzorzec + „Posłuchaj i powtórz" (próba 1)
ŹLE ponownie→ „Jeszcze raz" (próba 2)
ŹLE 2. raz  → „Zapamiętaj to zdanie" + wzorzec → następny zwrot (bez trzeciej próby)
```

Ta pętla **już istnieje** w `src/components/HandsFreeAudioCoachModal.tsx` (funkcje `waitForAttempt`,
`requestRepeat`, `markMissed`, maks. 2 powtórki). Moduł samochodowy to nie nowy silnik, tylko
**nowa warstwa UX + niezawodność audio + obsługa przerwań**.

## 2. Czego dziś brakuje (stan faktyczny)

| Obszar | Stan | Skutek w samochodzie |
|---|---|---|
| `navigator.wakeLock` | **0 wystąpień** | ekran gaśnie, przeglądarka usypia timer |
| `navigator.mediaSession` | **0** | brak tytułu/sterowania na ekranie samochodu |
| Audio focus (`AUDIOFOCUS_*`) | **0** | nawigacja/rozmowa wchodzi na SpeakFlow albo odwrotnie |
| Bluetooth / `ACTION_AUDIO_BECOMING_NOISY` | **0** | po odłączeniu słuchawki dźwięk leci z głośnika telefonu |
| Duże przyciski „w ciemno" | brak | trzeba patrzeć na ekran |
| Wznawianie po telefonie | brak | sesja stoi po odebraniu połączenia |
| Komendy głosowe (next/repeat/stop) | brak | trzeba dotykać ekranu |

## 3. Funkcjonalność modułu — rdzeń

### 3.1 Tryb „Reakcja" (domyślny, jazda miejska)
- PL lektor czyta **tłumaczenie** zwrotu (nie zdradza angielskiego).
- Okno odpowiedzi 4–6 s (konfigurowalne), mikrofon ciągły.
- Po poprawnej odpowiedzi: krótki dźwięk + pochwała („Świetnie", „Dokładnie tak", „Naturalnie").
- Po 5 zwrotach: krótkie podsumowanie głosowe („4 z 5, dobra robota").

### 3.2 Tryb „Cień" (autostrada, jednostajna prędkość)
- Lektor PL podaje zdanie, EN lektor od razu czyta wzorzec, użytkownik powtarza.
- Brak trybu błędu — samo powtarzanie; ocena tylko po to, by dać „ding".
- Dłuższe przerwy (8 s), mniej bodźców — bezpieczniejsze przy monotonnej jazdzie.

### 3.3 Tryb „Scenariusz" (rozmowa hands-free)
- 6–10 zwrotów z jednej sytuacji (lotnisko, hotel, restauracja, rozmowa o pracę).
- Lektor prowadzi dialog: pyta po polsku, oczekuje odpowiedzi EN, reaguje na treść.

### 3.4 Tryb „SOS / Podróż"
- Zestaw zwrotów awaryjnych i podróżnych: „Czy mówi pan po angielsku?", „Potrzebuję pomocy",
  „Gdzie jest najbliższa stacja?", „Zgubiłem bagaż".
- Priorytet: krótkie, powtarzalne, z natychmiastową korektą.

### 3.5 Tryb „Mikro-sesja" (60–90 s)
- Przed wysiadkiem z samochodu: 5 najważniejszych zwrotów dnia (już mamy „Espresso 90 sekund").
- Wersja głosowa bez ekranu: start po komendzie „SpeakFlow, mikro sesja".

## 4. Funkcjonalność dodatkowa dla kierowcy (propozycje)

| # | Funkcja | Dlaczego w samochodzie | Koszt |
|---|---|---|---|
| 1 | **Komendy głosowe** „dalej", „powtórz", „wolniej", „stop", „jeszcze raz" | zero dotykania ekranu | P1 |
| 2 | **Ducking zamiast pauzy** — gdy leci nawigacja, nasz głos ścisza się o 60% | nie tracimy kontekstu trasy | P1 |
| 3 | **Auto-pauza na połączenie** (`AUDIOFOCUS_LOSS_TRANSIENT`) + wznowienie po 2 s ciszy | nie mówimy rozmówcy do ucha | P1 |
| 4 | **Wake lock + foreground service** w APK | ekran może gasnąć, sesja trwa | P1 |
| 5 | **MediaSession** („SpeakFlow — 3/10", przyciski next/previous) | ekran samochodu pokazuje postęp | P1 |
| 6 | **Earcony** — 3 różne dźwięki: poprawnie / powtórz / pomiń | informacja bez patrzenia | MVP |
| 7 | **Kalibracja szumu drogowego** — 3 s pomiaru tła przy starcie, podniesienie progu VAD | mniej fałszywych „cisza" | MVP |
| 8 | **Tempo adaptacyjne** — po 3 błędach pod rząd zwalnia tempo i skraca zdania | mniej frustracji | P2 |
| 9 | **Raport po przejazdzie** — 1 minuta audio: co poprawić, 3 zwroty do powtórki | nauka bez ekranu | P2 |
| 10 | **Pauza przy manewrach** — integracja z nawigacją (broadcast `NAVIGATION_STARTED`) | bezpieczeństwo | P3 |
| 11 | **Tryb pasażera** — ekran dla pasażera z pełną oceną, kierowca tylko słucha | para uczy się razem | P2 |
| 12 | **Offline** — systemowy TTS + Android `SpeechRecognizer` offline dla EN, gdy brak sieci | tunel, wieś, roaming | P2 |
| 13 | **Sterowanie z kierownicy** — MediaSession prev/next = powtórz/dalej | bez odrywania rąk | P1 |
| 14 | **Limit bezpieczeństwa** — maks. 2 powtórki i 45 min sesji, potem przerwa | przeciwdziała zmęczeniu | MVP |

## 5. Architektura wdrożenia (pliki)

| Plik | Rola |
|---|---|
| `src/views/DriveModeView.tsx` (nowy) | ekran „w ciemno": 3 ogromne przyciski, wysoka kontrastowość, tryb nocny |
| `src/hooks/useDriveSession.ts` (nowy) | stan sesji: `prompt → answer → verify → repeat1 → repeat2 → praise/missed` |
| `src/components/HandsFreeAudioCoachModal.tsx` | reużycie logiki pytań i powtórek (wydzielić `coachEngine.ts`) |
| `src/services/driveAudio.ts` (nowy) | wake lock, MediaSession, ducking, przerwania, earcony |
| `src/services/voiceCapture.ts` | istnieje: 16 kHz WAV, VAD, globalna blokada mikrofonu |
| `src/utils/languageSegments.ts` | istnieje: PL/EN per fragment (lektor PL czyta tylko polski) |
| `android-apk/.../MainActivity.java` | foreground service, audio focus, `ACTION_AUDIO_BECOMING_NOISY` |
| `server/buddy/buddy.tts.ts` | opcjonalnie: cache podsłuchów na serwerze dla powtarzalnych zwrotów |

## 6. Ekran (minimum, do użycia w uchwycie)

```
┌──────────────────────────────┐
│  ▶ 3 / 10        ⏸    ✕      │   ← 25% szerokości, wys. 120 px
│                              │
│   „chciałbym kawę"           │   ← tekst PL, 32 px (dla pasażera)
│                              │
│  ┌────────┐ ┌────────┐       │
│  │ POWTÓRZ│ │  DALEJ │       │   ← 2 przyciski 120×120 px
│  └────────┘ └────────┘       │
└──────────────────────────────┘
```
Wszystko inne ukryte. Ekran gaśnie po 15 s (`wakeLock` tylko na czas mówienia).

## 6a. Stan wdrożenia (3.41.0)

| Element | Status |
|---|---|
| `types/drive.ts`, `driveEngine.ts` (ocena 0.70/0.50, komendy, podsumowanie) | ✅ |
| `driveSession.ts` (pętla: prompt → odpowiedź → 2 powtórki → pochwała/pominięte; tryb Cień) | ✅ |
| `useDriveSession.ts` (TTS, nagrywanie, historia, MediaSession, wake lock) | ✅ |
| `DriveModeView.tsx` + kafelek na Start + sekcja Ustawień | ✅ |
| `DriveAudioService.java` (foreground, audio focus, MediaSession, BECOMING_NOISY) | ✅ w APK |
| Komendy głosowe dalej / powtórz / stop / wolniej / głośniej | ✅ |
| Kalibracja szumu (pole w Ustawieniach) | ⏳ P1 — parametr zapisany, niepodłączony do VAD |
| Sterowanie z kierownicy (MediaSession prev/next) | ✅ basic |
| Testy `validate-p5` | 23/23 |

## 7. Fazy

| Faza | Zakres | Czas |
|---|---|---|
| **MVP** | `DriveModeView` + `useDriveSession` na bazie Audio Coach, duże przyciski, wake lock, earcony, kalibracja szumu, limit 2 powtórek | 1–2 dni |
| **P1** | audio focus + ducking, MediaSession, auto-pauza na połączenie, komendy głosowe (dalej/powtórz/stop), Bluetooth noisy | 2–3 dni |
| **P2** | tryb offline, raport po przejazdzie, tryb pasażera, tempo adaptacyjne | 3–5 dni |
| **P3** | integracja z nawigacją (broadcast), sterowanie z kierownicy | zależne od urządzenia |

## 8. Kryteria akceptacji MVP

1. Sesja 10 zwrotów przechodzi bez dotknięcia ekranu.
2. Błędna odpowiedź → wzorzec + powtórka, maks. **2** prośby o powtórkę.
3. Ekran zablokowany przez 10 min nie przerywa sesji (wake lock/foreground).
4. Przychodzące połączenie pauzuje sesję i wznawia po jego zakończeniu.
5. Po odłączeniu Bluetooth dźwięk nie przełącza się na głośnik telefonu.
6. Każde zdanie ma poprawny lektor (PL → PL, EN → EN) — pokryte `validate-p4`.
7. Na koniec: podsumowanie głosowe („7 z 10, 2 zwroty do powtórki").

## 9. Ryzyka

| Ryzyko | Mitygacja |
|---|---|
| Hałas drogowy psuje ASR | kalibracja VAD + próg 70% + powtórka zamiast oceny negatywnej |
| Rozproszenie uwagi | brak ekranu, brak powiadomień, maks. 2 powtórki, 45 min limit |
| Późny TTS w chmurze | tryb `fast` + prefetch + cache (już w 3.40.0); offline w P2 |
| Akumulator | sesja tylko na żądanie, wake lock wygasa po 15 s ciszy |
| Prawo (nagrywanie) | nic nie jest zapisywane na dysk; WAV tylko w pamięci do transkrypcji |

## 10. Co można wykorzystać od razu

- 890 zwrotów i poziomy CEFR — gotowa baza treści.
- Audio Coach z pętlą powtórek i pochwałami.
- Podział PL/EN na fragmenty (3.38–3.40) — lektor nie miesza języków.
- SRS i statystyki mówienia — raport po przejazdzie bez nowych danych.
