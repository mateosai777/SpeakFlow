# Mikrofon: „Nagraj zdanie", tryb Hands-Free i komendy głosowe

Stan: **3.31.0 (build 340)**.

---

## 1. Dwa przyciski — czym się różnią

| | **Nagraj zdanie** (dawniej „Dyktuj") | **Tryb Hands-Free** (dawniej „Mikrofon na stałe") |
|---|---|---|
| Zachowanie | mikrofon włącza się **na jedno zdanie**, po ~1,8 s ciszy sam się wyłącza i ocenia wypowiedź | mikrofon **słucha bez przerwy**; każde zdanie jest osobno wykrywane i oceniane, bez klikania |
| Kiedy używać | chcesz powiedzieć jedno zdanie i zobaczyć ocenę | ćwiczysz płynność — mówisz kolejne zdania, aplikacja łapie każde |
| Koniec | automatycznie po ciszy | dopiero po wyłączeniu trybu (albo wyjściu z widoku — mikrofon jest zwalniany) |
| Ryzyko | brak — jedno nagranie | przy hałasie może łapać tło; wtedy widać `brak sygnału` / zły tekst |

Legenda jest teraz **wprost pod przyciskami** w Codzienny Trening, żeby nie trzeba było zgadywać.

## 2. Sprawdzanie sensu wypowiedzi (nowe)

Wcześniej ASR zwracał np. `Дякую.`, a aplikacja odpowiadała „spróbuj wpleść zwrot…" — bez sensu.
Teraz każda transkrypcja przechodzi szybką ocenę (`src/utils/utteranceQuality.ts`):

| Wynik | Co widzi użytkownik |
|---|---|
| `wrong_language` (cyrylica itp.) | „Rozpoznano mowę w innym języku (ukraiński/rosyjski). Aplikacja ćwiczy angielski — powtórz zdanie po angielsku." + **Usłyszano: „…"** |
| `gibberish` | „Nie udało się rozpoznać sensownego zdania. Mów wolniej i bliżej mikrofonu." |
| `too_short` | „Nagranie jest za krótkie, żeby cokolwiek ocenić." |
| `ok` | ocena użycia zwrotu + **Usłyszano: „…"** + **Znaczenie (PL):** tłumaczenie zdania z `/api/buddy/translate-message` |

Czyli: najpierw „co usłyszałem i czy to ma sens", dopiero potem ocena.

## 3. Czyszczenie karty (Fast-Talk)

| Sposób | Efekt |
|---|---|
| przycisk **„Wyczyść (Esc)"** | czyści tekst bieżącej karty, nie nalicza punktów |
| **Esc** | to samo, z klawiatury |

Komendy głosowe („clear", „wyczyść") zostały **usunięte** — w praktyce częściej psuły wypowiedź,
niż pomagały (ASR potrafił uznać zwykłe zdanie za komendę).

## 4. Naprawa „przeskakującego słowa"

Przyczyna: późna transkrypcja z poprzedniej karty (`Whisper/Gemini` odpowiada po 1–3 s) trafiała do
**nowej** karty, bo licznik czasu nie wiedział, kiedy wypowiedź się zaczęła.

Naprawa: `CapturedUtterance.startedAtMs` (moment startu mowy) + reguła w Fast-Talk:
jeśli `startedAtMs < czas startu bieżącej karty` → tekst jest doklejany jako **poprawka poprzedniej
próby**, nigdy jako treść nowej karty.

## 5. Pliki

| Plik | Rola |
|---|---|
| `src/components/AudioLevelMeter.tsx` | VU-meter / waveform |
| `src/utils/utteranceQuality.ts` | ocena sensu, języka, skryptu |
| `src/utils/voiceCommands.ts` | rozpoznawanie „clear"/„wyczyść" |
| `src/components/FastTalkChallenge.tsx` | czyszczenie karty, routing późnych transkrypcji |
| `src/views/DailyPracticeView.tsx` | „Usłyszano" + „Znaczenie (PL)", legenda przycisków |
| `scripts/validate-p2.ts` | 20 testów heurystyk (wszystkie przechodzą) |
