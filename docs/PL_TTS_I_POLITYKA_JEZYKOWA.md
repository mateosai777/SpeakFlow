# Polski lektor i polityka językowa tutora

Dokument opisuje, jak SpeakFlow wybiera polski głos, jakie zabiegi poprawiają naturalność
wymowy i kiedy tutor odpowiada po polsku. Stan na wersji **3.26.0**.

---

## 1. Cel

1. Polskie wypowiedzi mają brzmieć jak lektor, nie jak syntezator: właściwy głos `pl-PL`,
   ludzkie tempo, płaska intonacja, pauzy między zdaniami.
2. Tutor odpowiada po polsku **tylko wtedy**, gdy użytkownik świadomie napisał całe pytanie
   po polsku. Pojedyncze polskie słowo w zdaniu angielskim to luka pamięciowa i obsługuje
   ją dotychczasowy mechanizm *word recovery* (po angielsku).

---

## 2. Warstwa mowy (klient)

### 2.1 Wybór głosu

| Krok | Reguła | Plik |
|---|---|---|
| 1 | Detekcja języka tekstu: znaki diakrytyczne `ąćęłńóśźż` **lub** ≥2 polskie słowa funkcyjne i ≥22% udziału | `src/services/voiceCatalog.ts` → `isPolishSpeechText()` |
| 2 | Tekst polski → `resolvePolishVoice()`: wybrany preset `preset:pl-female` / `preset:pl-male` → dokładny `voiceURI` z `pl-*` → najlepszy dostępny głos `pl-PL` | `voiceCatalog.ts` |
| 3 | Tekst angielski → dotychczasowa logika akcentu (US/UK), z pominięciem presetów polskich | `resolveVoiceForSpeech()` |
| 4 | Ranking głosów: `natural/neural/online/enhanced/premium/google/siri/wavenet/studio` → płeć → dowolny | `classifySystemVoice()` |

Presety polskie w katalogu:

| ID | Nazwa | Preferowane silniki |
|---|---|---|
| `preset:pl-female` | Zofia | Google polski, Paulina, Ewa, Agnieszka, Iwona, Maja |
| `preset:pl-male` | Marek | Google polski, Jacek, Krzysztof, Jan |

Polskie presety są celowo ukryte w liście wyboru głosu angielskiego (wybór Zofii nie może
czytać angielskich zdań). Wybór polskiego lektora odbywa się automatycznie.

### 2.2 Naturalność wymowy

| Parametr | Reguła dla polskiego | Uzasadnienie |
|---|---|---|
| `rate` | przycięte do **0,80–1,10**, domyślnie 0,92 | głosy neuronowe powyżej ~1,1x brzmią metalicznie |
| `pitch` | przycięte do **0,94–1,06**, domyślnie 1,00 | Chrome `pl-PL` nadmiernie moduluje wysokość |
| podział | zdanie po zdaniu, **130 ms pauzy** między zdaniami | jedna długa utterance = płaska, robotyczna prozodia |
| czyszczenie | `sanitizeForSpeech(text, { polish: true })` — `/` → „lub", `&` → „i", `+` → „plus" | usuwa artefakty i kropki czytane jako „kropka" |

Implementacja: `src/services/aiService.ts` → `buildUtterance()` + `splitPolishProsody()` +
sekwencyjne odtwarzanie w `speakText()`.

### 2.3 Android APK

Mostek `window.speechSynthesis` → `android.speech.tts.TextToSpeech`:

1. `applyBestVoiceForLocale(Locale)` wybiera głos o najwyższej jakości
   (`Voice.getQuality()` × 10, +4 za offline, +2 za `networkTts`), pomija `isNotInstalled()`.
2. Dla `pl` tempo jest dodatkowo przycinane do **0,85–1,10**.
3. `utterance.lang` ustawiony na `pl-PL` w warstwie JS trafia do Javy jako `Locale("pl","PL")`.

Pliki: `android-apk/src/app/fluentbuddy/s22/MainActivity.java`
(`applyBestVoiceForLocale`, `speak`), `src/utils/androidBridge.ts`.

---

## 3. Polityka językowa tutora (serwer)

`server/buddy/buddy.language.ts` klasyfikuje wiadomość użytkownika bez dodatkowego wywołania
modelu (zero opóźnienia):

| Intencja | Warunek | Zachowanie tutora |
|---|---|---|
| `polish_message` | ≥3 tokeny, ≥2 polskie znaczniki, ≥40% udziału polskiego, ≤25% angielskiej „siatki" **lub** krótkie pytanie w pełni polskie | odpowiedź po polsku: 1–3 zdania, kluczowy zwrot angielski w cudzysłowie + krótkie wyjaśnienie po polsku |
| `polish_word_slip` | polskie słowo wewnątrz zdania angielskiego | dotychczasowe *word recovery*: potwierdzenie brakującego słowa, dalej po angielsku |
| `english` | brak polskich znaczników | czysta praktyka angielska, bez zmian |

Dyrektywa (`buildLanguagePolicyDirective`) jest doklejana do `systemInstruction` w
`server/buddy/buddy.service.ts` (`prepareBuddyContext`), więc działa dla Gemini i Groq.

### Przykłady (wynik testu)

```
polish_message     Co to znaczy?
polish_message     Czy możesz powtórzyć?
polish_message     Jak to powiedzieć?
polish_message     Co znaczy receipt?
english            I bought a paragon yesterday
english            Could you explain the difference between make and do?
polish_message     Pokaż mi przykład zdania
```

---

## 4. Konfiguracja

| Ustawienie | Gdzie | Wpływ |
|---|---|---|
| Prędkość lektora 0,75–1,25 (skok 0,05) | Ustawienia → rozmowa, panel AI Buddy, `−`/`+` przy polu tekstowym | dla polskiego przycinane do 0,80–1,10 |
| Barwa głosu 0,75–1,25 | Ustawienia → rozmowa | dla polskiego przycinane do 0,94–1,06 |
| Głos angielski | Ustawienia → lektor | nie dotyczy polskich wypowiedzi |

---

## 5. Testowanie

```bash
# detekcja intencji (bez modelu, deterministyczna)
cat > scripts/.langtest.ts <<'TS'
import { analyzeUserLanguage } from '../server/buddy/buddy.language';
for (const c of ['Co to znaczy?','I bought a paragon yesterday','How was your day?'])
  console.log(analyzeUserLanguage(c).intent.padEnd(18), c);
TS
npx tsx scripts/.langtest.ts && rm scripts/.langtest.ts
```

W przeglądarce: `speechSynthesis.getVoices().filter(v => v.lang.startsWith('pl'))` pokazuje
dostępne głosy. Chromium bez pakietu językowego może nie mieć żadnego — wtedy używany jest
głos domyślny z `lang = pl-PL` (mowa nadal polska, jakość zależna od systemu).

Na Androidzie: Ustawienia → System → Język i wprowadzanie → Syntezator mowy → zainstaluj
dane głosowe „Polski"; bez tego TTS czyta polski głosem domyślnym.

---

## 6. Rozwiązywanie problemów

| Objaw | Przyczyna | Rozwiązanie |
|---|---|---|
| Polski czytany „po angielsku" | brak głosu `pl-PL` w systemie | doinstaluj pakiet głosowy polski |
| Wymowa szybka, „metaliczna" | `rate` > 1,1 | suwak prędkości w dół; limit i tak przycina |
| Tutor odpowiada po angielsku na polskie pytanie | wiadomość poniżej progu (1–2 słowa) | napisz pełne zdanie po polsku |
| Tutor tłumaczy polskie słowo, gdy chciałeś rozmowę po polsku | intencja `polish_word_slip` | napisz całe pytanie po polsku |

---

## 7. Wycofanie zmian

Reguły są odseparowane: `isPolishSpeechText`, `resolvePolishVoice` (klient),
`buddy.language.ts` (serwer). Aby wrócić do stanu poprzedniego, wystarczy usunąć wywołanie
`buildLanguagePolicyDirective` w `buddy.service.ts` oraz gałąź `polish` w `buildUtterance`.
Żadne dane użytkownika ani klucze `localStorage` nie są ruszane.
