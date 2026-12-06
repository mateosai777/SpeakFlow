# Research: aplikacje do mówienia i płynności — wnioski dla SpeakFlow

Przegląd rynku i badań pod kątem funkcji, które realnie podnoszą skuteczność nauki mówienia.
Wnioski wdrożone w P0 opisuje `docs/P0_UCZENIE_2026-12-05.md`.

---

## 1. Rynek (stan 2026)

| Aplikacja | Co robi najlepiej | Element do przejęcia |
|---|---|---|
| ELSA Speak | ocena wymowy na poziomie głoski, mapa na IELTS/TOEFL/CEFR | ocena per-słowo, minimal pairs |
| Praktika | wynik per słowo (wymowa, płynność, kompletność, rytm), 1000+ lekcji | rytm i kompletność wypowiedzi |
| Speak | kurs + roleplay, feedback w czasie rzeczywistym, wsparcie polskich uczniów | ścieżka lekcji, cel na sesję |
| Loora | moduły zawodowe (rozmowa kwalifikacyjna, spotkania), rephrasing | pakiety scenariuszy pracy |
| TalkPal | szerokość trybów: roleplay, debaty, photo mode, call mode | debaty, tryb zdjęciowy |
| Teacher AI | wyjaśnienia po polsku, tracking słów aktywnych/biernych, YouTube→lekcja | pomiar słownictwa, input |
| Duolingo | nawyk: streaki, przypomnienia | mechanika retencji |

Pozycjonowanie SpeakFlow: offline APK, dane lokalnie, brak subskrypcji, polski natywnie.

---

## 2. Dowody naukowe

| Interwencja | Wynik | Źródło |
|---|---|---|
| ASR + jawny feedback korekcyjny | meta-analiza 15 badań / 38 efektów: **g = 0,69**; duży efekt segmentalny, mały prozodyczny; < 4 tygodni = brak efektu | Ngo, Chen, Lai (2024), ReCALL |
| Rozmowa z chatbotem AI | płynność **d = 0,69**, speaking **d = 0,60**, lęk mówienia **−0,76** | Nature HSSC (2025), Mondly |
| AI + natychmiastowy feedback (EAP Talk) | speaking: efekt bardzo duży; WTC średni; lęk duży | BMC Psychology (2026) |
| Shadowing | przegląd 26 badań: poprawa płynności i zrozumiałości; działa u „dobrych shadowerów" | Tandfonline (2025) |
| Powtórki rozłożone | meta 98 efektów / 48 eksperymentów: efekt średni–duży | Kim (2022), Language Learning |
| Spaced retrieval + mówienie | płynność **r = 0,79**, użycie słownictwa **r = 0,45** | Frontiers in Education (2025) |

Wniosek: najmocniejsze dźwignie to (1) jawny feedback po wymowie, (2) dużo czasu mówienia,
(3) powtórki rozłożone w czasie minimum 5–8 tygodni.

---

## 3. Rekomendowane ustawienia

| Ustawienie | Wartość | Uzasadnienie |
|---|---|---|
| `silenceTimeoutSeconds` | 3,0 (A2) / 2,5 (B1+) | dłuższe okno psuje rytm dialogu — **wdrożone** |
| `SRS_STEPS` | 1, 3, 7, 16, 35, 60 dni | interwały rosnące — **wdrożone 3.28.0** |
| `dailyGoalMinutes` | 12–15 | 4–5 sesji × 12 min > 1 × 60 min — **wdrożone (12)** |
| Timer Fast-Talk | 5 s (A2), 3 s (B1+) | 3 s wymusza automatyzację — **wdrożone** |
| Progi zaliczenia | soft (A2) → medium (B1) → strict (B2+) | progresja trudności — **wdrożone (auto-tune)** |
| `speechRate` | 0,90 (A2), 1,00 (B1+), 0,92 (PL) | model wolniejszy na starcie — **wdrożone** |
| Tryb korekty | soft w rozmowie, strict w drillach | feedback bez przerywania płynności |
| Nowe frazy/dzień | max 8, powtórki:nowe = 4:1 | nadmiar nowego materiału = brak retencji — **wdrożone (miękki limit)** |

---

## 4. Plan rozwoju

| Priorytet | Funkcja | Efekt (dowód) |
|---|---|---|
| P0 (wdrożone) | ocena per-słowo, karta korekty, sesja dnia, metryki | g = 0,69; retencja |
| P1 | minimal pairs PL→EN, shadowing A/B, input 60–90 s, auto-SRS z czatu | efekt segmentalny; słuchanie → mówienie |
| P2 | pakiety roleplay (praca, lekarz, reklamacja), debata, prozodia | parytet z Loora/Praktika |

Czego nie dodawać: awatary wideo, kolejne języki, waluty/gemy, feed społecznościowy.

---

## 5. Źródła

1. https://www.yourteacher.ai/best-apps-to-practice-speaking/english/
2. https://verse.academy/blog/english-conversation-practice-app
3. https://wespeak.now/blog/best-ai-apps-for-english-speaking-practice
4. https://www.cambridge.org/core/journals/recall/article/effectiveness-of-automatic-speech-recognition-in-eslefl-pronunciation-a-metanalysis/A915444CF252B61D14961D2FE733822D
5. https://www.cambridge.org/core/journals/language-teaching/article/abs/automatic-speech-recognition-and-pronunciation-learning/E399449253AFD9E7E3E9D65579023A9F
6. https://www.nature.com/articles/s41599-025-05550-z
7. https://link.springer.com/article/10.1186/s40359-026-05838-y
8. https://www.tandfonline.com/doi/full/10.1080/29984475.2025.2546827
9. https://acrjournals.onlinelibrary.wiley.com/doi/abs/10.1111/lang.12479
10. https://www.frontiersin.org/journals/education/articles/10.3389/feduc.2025.1715111/full
