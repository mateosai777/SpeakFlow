# Audyt wydajności i responsywności — wyniki i wdrożenia

Audyt z 2026-12-05, wdrożony w wersji **3.26.1 (build 333)**.
Zakres: SPA React 19 + Express, PWA + APK, 890 fraz, 1 użytkownik i kilka urządzeń w LAN.

---

## 1. Metodyka

- pomiar rozmiarów: `dist/assets/*` + `du -sb dist`;
- pomiar transferu: `curl -H 'Accept-Encoding: gzip'` na endpointach serwera;
- przegląd kodu pod kątem re-renderów: `setState` w pętlach, brak `React.memo`, zapisy `localStorage` w `useEffect`;
- przegląd audio: typ węzła Web Audio;
- przegląd serwera: koszt `/api/app-update/status`, nagłówki HTTP.

---

## 2. Znaleziska i status

| # | Znalezisko | Dowód | Wdrożona poprawka | Efekt |
|---|---|---|---|---|
| 1 | Streaming SSE przerenderowywał cały widok przy każdym delta | `AiBuddyView.tsx` 2626 linii, 0 `React.memo` | `src/utils/streamThrottle.ts` — batch 120 ms; finalny render bez zmian | ~8 renderów/s zamiast ~20–40 |
| 2 | Zapis 50 wiadomości do `sessionStorage` przy każdym delta | `App.tsx:206-213` | debounce 800 ms + pomijanie podczas `isStreaming` | 30× mniej serializacji |
| 3 | Timer Fast-Talk `setState` co 50 ms | `FastTalkChallenge.tsx:859` | 250 ms + `transition-all duration-200 ease-linear` na pasku | −80% renderów w rundzie |
| 4 | Brak kompresji HTTP | `Content-Length: 851977`, brak `Content-Encoding` | `compression()` (próg 1 kB) | **855 990 → 240 853 B** (3,55×) |
| 5 | `Cache-Control: max-age=0` dla plików z hashem | nagłówek `public, max-age=0` | `/assets` → `max-age=31536000, immutable`; `index.html`, `sw.js` → `no-cache` | brak rewalidacji assetów |
| 6 | Audio na głównym wątku (`ScriptProcessorNode`) | `voiceCapture.ts:262` | `public/voice-processor.js` + `AudioWorkletNode`, fallback do ScriptProcessor | VAD poza wątkiem UI |
| 7 | Brak `ErrorBoundary` | brak `componentDidCatch` w `src` | `src/components/ErrorBoundary.tsx` + owinięcie w `main.tsx` | brak białego ekranu, przycisk „Przeładuj" |
| 8 | Lista wiadomości rosła bez końca | `messages.map` bez limitu | okno 80 wiadomości + „Pokaż N wcześniejszych" | stabilny scroll przy długich sesjach |
| 9 | `getVoices()` przy każdej utterance | 1 wywołanie na utterance | cache + `voiceschanged` + `primeVoicesCache()` przy starcie | −50–100 ms na Androidzie per zdanie |
| 10 | `/api/app-update/status` liczył SHA-256 dla 4,9 MB `dist/` przy każdym wywołaniu | `otaUpdate.service.ts:221` | cache hashy po `size` + `mtimeMs` | pierwszy strzał 60 ms, kolejne **25 ms** |
| 11 | Brak informacji o trybie offline | brak `navigator.onLine` | banner w `App.tsx` + nasłuch `online`/`offline` | natychmiastowa informacja zamiast 22 s timeoutu |
| 12 | Skrót klawiszowy w Fast-Talk | brak | `Space`/`Enter` = następna karta (poza polami tekstowymi) | szybsze drills |
| 13 | Phrasebook bez wirtualizacji (890 kart) | `visiblePhrases` | **już istniało** — stronicowanie `visibleCount` (`PhrasebookView.tsx:456`) | brak zmian, znalezisko nieaktualne |
| 14 | `motion@12` nieużywany | `grep` w `src` = 0 trafień | **usunięty** (`npm uninstall motion`, 3.26.2) | 1 zależność mniej, mniejszy lockfile |

---

## 3. Pomiary po zmianach

| Metryka | Przed | Po |
|---|---|---|
| Transfer głównego bundla (gzip, LAN) | 851 977 B (bez kompresji) | **240 853 B** |
| Nagłówki assetów | `public, max-age=0` | `public, max-age=31536000, immutable` |
| `/api/app-update/status` | pełny hash 4,9 MB | 25 ms (cache ciepły) |
| Renderów/s w streamingu | ~20–40 | ~8 |
| Renderów/s w Fast-Talk | 20 | 4 |
| Precach PWA | 17 plików / 1194 KiB | 18 plików / 1202 KiB (doszedł worklet) |
| Główny chunk (raw) | 851 977 B | 855 990 B (+4 kB: ErrorBoundary, batcher, worklet fallback) |

---

## 4. Weryfikacja

```bash
npx tsc --noEmit                  # 0 błędów
npm run build                     # OK
curl -s -o /dev/null -D - -H 'Accept-Encoding: gzip' \
  http://127.0.0.1:3010/assets/index-*.js | grep -i content-encoding
# Content-Encoding: gzip, Cache-Control: ... immutable
curl -s -o /dev/null -w '%{size_download}\n' -H 'Accept-Encoding: gzip' <asset>   # 240853
curl -s -o /dev/null -w '%{time_total}\n' http://127.0.0.1:3010/api/app-update/status  # 0.025
```

Test w przeglądarce: aplikacja startuje, streaming odpowiada w całości, brak wejścia w `ErrorBoundary`, chunk słownika nadal ładowany dopiero po kliknięciu słowa, `voice-processor.js` serwowany (200).

---

## 5. Niezweryfikowane na urządzeniu

- AudioWorklet w WebView APK: fallback istnieje, ale realny zysk (brak dropów) potwierdzi tylko telefon.
- `transition` paska Fast-Talk: wygląd do oceny na 60 Hz.
- Wpływ immutable cache na cykl aktualizacji PWA: service worker ma własny precache, więc zmiany i tak docierają; do potwierdzenia po dwóch wydaniach.

---

## 6. Otwarte (wymagają decyzji)

| Temat | Powód blokady |
|---|---|
| ~~Usunięcie `motion`~~ | wykonane w 3.26.2 |
| Wirtualizacja listy fraz | nieaktualne — stronicowanie już jest |
| Rate limit transkrypcji | poza zakresem tego audytu (bezpieczeństwo/koszty) |
