# Prompty AI Buddy i poziom CEFR — co można edytować

Stan: **3.33.0 (build 342)**.

---

## 1. Gdzie to jest

Ustawienia → **„AI Buddy: osobowości, korekta i CEFR"** (oraz „Głosy wielojęzyczne: EN i PL" wyżej).

Zmiany zapisują się automatycznie po opuszczeniu pola (`onBlur`) do
`fluent_buddy_prompt_overrides_v1` i działają od następnej wiadomości — bez restartu.

## 2. Osobowości (6) — edytowalne

| Klucz | Postać |
|---|---|
| `friendly` | Alex — przyjazny rozmówca |
| `native` | Sarah — native speaker |
| `patient` | David — cierpliwy nauczyciel |
| `business` | Victoria — coach biznesowy |
| `travel` | Liam — towarzysz podróży |
| `funny` | Max — dowcipny kumpel |

Każdy prompt to tekst systemowy postaci. Przycisk „Domyślny" usuwa nadpisanie.

## 3. Tryb poprawiania błędów (4) i styl egzaminatora (3)

| Tryb | Domyślne zachowanie |
|---|---|
| `off` | brak korekt |
| `gentle` | korekta tylko dużych błędów |
| `balanced` | „Natural Version" + krótkie wyjaśnienie |
| `strict` | pełna analiza gramatyki i słownictwa |

Style egzaminatora (`low` / `medium` / `high`) mają własne prompty — np. `high` ocenia kolokacje,
rejestr i struktury jak na CAE/IELTS.

## 4. Poziom CEFR — jak jest określany

| Pytanie | Odpowiedź |
|---|---|
| Czy jest automatyczny test poziomu? | **Nie.** Poziom wybiera użytkownik w profilu (pole „Mój poziom" w tej sekcji). |
| Do czego służy? | Filtrowanie zwrotów (`matchesActivePhraseLevel`), dobór trudności zdań, instrukcje dla tutora (`Target Student Proficiency Level: CEFR X`). |
| Czy można zmienić? | Tak, w każdej chwili — select A1–C2. |
| Czy można dodać własne słowa? | Tak: pole „Słowa dla poziomu" (np. `water, ticket, luggage`). Trafiają do promptu jako `Actively use and teach this vocabulary: …`, max 120 pozycji. |
| Czy można zmienić prompt poziomu? | Tak: pole „Prompt dla A1…C2" dopisuje dodatkowe instrukcje (np. „tylko Present Simple, max 8 słów"). |

## 5. Przepływ (ważne dla debugowania)

```
Ustawienia (localStorage: fluent_buddy_prompt_overrides_v1)
   → buddyApi.buildPromptOverrides()  (personality, correction, cefrNote, cefrWords)
   → POST /api/buddy/chat/stream { promptOverrides }
   → buddy.service → buildBuddyPrompt({ promptOverrides })
   → systemInstruction → Gemini / Groq
```

Weryfikacja: `npx tsx scripts/validate-p3.ts` — 7 sprawdzeń (nadpisania trafiają do promptu,
domyślne wartości wracają po usunięciu nadpisania).

## 6. Pliki

| Plik | Rola |
|---|---|
| `src/utils/promptOverrides.ts` | zapis/odczyt nadpisań |
| `src/components/BuddyPromptEditor.tsx` | UI edytora |
| `src/services/teachers.ts` | domyślne prompty + składanie lokalnego promptu (podgląd) |
| `server/buddy/buddy.prompt.ts` | składanie promptu systemowego po stronie serwera |
| `server/buddy/buddy.service.ts` | przekazanie `promptOverrides` |
| `src/services/buddyApi.ts` | wysyłka nadpisań w żądaniu |
