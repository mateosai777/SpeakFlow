# Tryby nauki A/B/C/D (3.44.0)

„Trening 5 min" uruchamia jedną z czterech pętli. Domyślna: **A**, wybór w
Ustawieniach → „Tryb nauki (A/B/C/D)" albo bezpośrednio na ekranie treningu
(cztery kafle). Wybór jest zapisywany w `fluent_buddy_learning_mode_v1`.

| Tryb | Co robisz | Okno | Feedback |
|---|---|---|---|
| **A. Pętla korekty** | słyszysz zwrot PL, mówisz EN | 8 s | słowo po słowie (trafione / blisko / pominięte), poprawna forma, odsłuch, jedna powtórka |
| **B. Rozumienie w locie** | słyszysz scenkę EN (bez tekstu), odpowiadasz na 2 pytania o sens | 9 s | odpowiedź + podpowiedź, bez oceny gramatyki |
| **C. Anty-tłumaczenie** | tylko polecenie audio PL, odpowiedź EN | 5 s | jak A, ale tekst podpowiedzi ukryty do momentu feedbacku |
| **D. Słówka 80/20** | 5 słów dziennie, układasz własne zdanie z każdym | 10 s | czy słowo padło + przykład EN |

## Zasady
- 8 zwrotów / 5 słów / 2 scenki na sesję — jedna sesja to 5–10 minut.
- Poprawna forma zawsze po polsku? Nie: wzorzec jest angielski, wyjaśnienie po polsku.
- Powtórka w A jest jedna; w C podpowiedź pojawia się po nieudanej próbie (zgodnie z ideą „nauka bez tłumaczenia").
- Ocena A/C: `evaluateAnswer` (0.70 = dobrze, 0.50 = blisko), dodatkowo `scorePhraseWords` do kolorów.
- B: `evaluateComprehension` — wystarczy jedno trafne słowo-znacznik (PL lub EN), diakrytyki normalizowane.
- D: `containsWord` — słowo musi paść w transkrypcji (rdzeń, nie końcówka).

## Pliki
- `src/types/learning.ts` — typy i stan
- `src/services/learningEngine.ts` — plan dnia, scoring, podsumowanie (czyste funkcje)
- `src/data/comprehensionScenarios.ts` — 6 scenek × 2 pytania
- `src/hooks/useLearningSession.ts` — pętla TTS → nagranie → transkrypcja → ocena
- `src/views/LearningLabView.tsx` — UI (4 kafle, pasek mikrofonu, karty feedbacku, summary)
- `src/components/LearningModeCard.tsx` — wybór domyślnego trybu w Ustawieniach
- `scripts/validate-p6.ts` — 24 sprawdzenia (plan, scoring, normalizacja, podsumowanie)

## Ograniczenia
- Jakość oceny = jakość transkrypcji (Whisper/Gemini); przy szumie karta pokaże „nie rozpoznałem".
- B ma 6 scenek offline; kolejne wymagają dopisania danych (albo generatora AI).
- D dobiera słowa z `wordDictionary` (dzienny seed), nie z Twoich błędów — to następny krok.
- Brak zapisu historii sesji A–D do Raportów (wynik żyje w sesji).
