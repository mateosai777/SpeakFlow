/**
 * Splits a sentence into Polish and English runs so each part can be spoken by
 * the right voice. A Polish narrator reading "Is the tap water safe?" with a
 * Polish voice is unintelligible, and an English voice reading Polish grammar
 * notes is just as bad.
 *
 * Deterministic, no API. Three kinds of tokens:
 *  - strong PL: diacritics or a Polish function word,
 *  - strong EN: an English function word,
 *  - unclear: everything else (Polish nouns without diacritics, English content
 *    words, tokens shared by both languages like "to", "do", "a").
 * Unclear tokens inherit the nearest strong neighbour, and the whole sentence
 * language breaks ties. Defaulting unknown words to English (the old bug) split
 * sentences like "Mam 5 lat i mieszkam w Warszawie".
 */

export type SegmentLang = 'pl' | 'en';
export interface LanguageSegment {
  text: string;
  lang: SegmentLang;
}

const PL_DIACRITICS = /[ąćęłńóśźż]/i;

const PL_STOP = new Set([
  'się', 'jest', 'jestem', 'są', 'nie', 'że', 'w', 'z', 'na', 'do', 'po', 'to', 'jak', 'co', 'mam',
  'masz', 'mamy', 'mają', 'chcesz', 'chcę', 'chce', 'możesz', 'musisz', 'muszę', 'możemy', 'umiesz',
  'wiesz', 'powiedz', 'powtórz', 'posłuchaj', 'słuchaj', 'wypowiedz', 'odpowiedz', 'odpowiedź',
  'zdanie', 'zdania', 'zdaniu', 'zdaniem', 'zwrot', 'zwrotu', 'zwroty', 'polsku', 'polski',
  'polskiego', 'polskiej', 'angielsku', 'angielski', 'angielskiego', 'angielskiej', 'lektor',
  'lektorze', 'świetnie', 'poprawnie', 'dobrze', 'dobra', 'dobre', 'dobry', 'teraz', 'jeszcze',
  'raz', 'zapamiętaj', 'ćwiczenie', 'tłumaczenie', 'znaczenie', 'twoja', 'kolej', 'mów', 'proszę',
  'dziękuję', 'dzień', 'cześć', 'tak', 'ale', 'oraz', 'dla', 'przez', 'potem', 'więc', 'tylko',
  'bardzo', 'może', 'być', 'tym', 'ten', 'ta', 'te', 'tego', 'który', 'która', 'które', 'już',
  'albo', 'lub', 'gdy', 'kiedy', 'gdzie', 'dlaczego', 'spróbuj', 'użyj', 'użyjemy', 'mnie', 'mi',
  'ci', 'cię', 'ciebie', 'tobie', 'jego', 'jej', 'nas', 'was', 'ich', 'im', 'sobie', 'siebie', 'nim',
  'niej', 'nich', 'tam', 'tutaj', 'także', 'również', 'znowu', 'najpierw', 'dzisiaj', 'dziś',
  'wczoraj', 'jutro', 'rano', 'wieczorem', 'zawsze', 'nigdy', 'często', 'czasem', 'lubię', 'lubisz',
  'znam', 'znasz', 'mieszkam', 'mieszkasz', 'pracuję', 'pracujesz', 'uczę', 'uczysz', 'lat', 'rok',
  'roku', 'godzin', 'godzina', 'minut', 'minuta', 'bilet', 'bilety', 'woda', 'kawa', 'herbata',
  'jedzenie', 'pieniądze', 'pociąg', 'samolot', 'sklep', 'ulica', 'miasto', 'kraj', 'czas', 'noc',
  'dom', 'praca', 'szkoła', 'kurs', 'komputer', 'telefon', 'hotel', 'restauracja', 'menu',
  'rachunek', 'karta', 'konto', 'hasło', 'lotnisko', 'dworzec', 'numer', 'cena', 'miesiąc',
  'tydzień', 'kolega', 'koleżanka', 'rodzina', 'matka', 'ojciec', 'brat', 'siostra', 'dziecko',
  'dzieci', 'przyjaciel', 'pytanie'
]);

const EN_STOP = new Set([
  'the', 'is', 'are', 'was', 'were', 'am', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'of', 'and',
  'or', 'but', 'in', 'on', 'at', 'for', 'with', 'this', 'that', 'these', 'those', 'what', 'how', 'why',
  'when', 'where', 'who', 'my', 'your', 'his', 'her', 'our', 'their', 'not', 'no', 'yes', 'can',
  'could', 'will', 'would', 'should', 'have', 'has', 'had', 'be', 'been', 'please', 'repeat', 'listen',
  'say', 'again', 'great', 'good', 'water', 'safe', 'drink', 'tap', 'phrase', 'sentence', 'english',
  'polish', 'let', 'us', 'me', 'from', 'about', 'there', 'here', 'want', 'like', 'need', 'going',
  'gonna', 'thanks', 'thank', 'sorry', 'hello', 'hi', 'sure', 'okay', 'alright', 'wow', 'hey', 'cool',
  'nice', 'right', 'exactly', 'absolutely', 'indeed', 'sounds', 'maybe'
]);

/** Tokens that exist in both languages; only context can decide. */
const AMBIGUOUS = new Set(['to', 'i', 'a', 'no', 'do', 'o', 'an', 'so', 'ok']);

type Strong = SegmentLang | null;

function cleanWord(raw: string): string {
  return raw.toLowerCase().replace(/[^a-ząćęłńóśźż'-]/gi, '');
}

function classifyStrong(raw: string): Strong {
  const word = cleanWord(raw);
  if (!word) return null;
  if (PL_DIACRITICS.test(word)) return 'pl';
  if (/^I['’]?$/.test(raw.trim())) return 'en';
  if (AMBIGUOUS.has(word)) return null;
  if (PL_STOP.has(word)) return 'pl';
  if (EN_STOP.has(word)) return 'en';
  return null;
}

/** Splits text into runs of Polish and English. Punctuation stays with its word. */
export function segmentByLanguage(text: string): LanguageSegment[] {
  const raw = String(text || '').trim();
  if (!raw) return [];

  const tokens = raw.split(/(\s+)/).filter(token => token.length > 0);
  const wordTokens: Array<{ token: string; strong: Strong; lang: SegmentLang | null }> = [];

  for (const token of tokens) {
    if (/^\s+$/.test(token)) continue;
    wordTokens.push({ token, strong: classifyStrong(token), lang: null });
  }
  if (wordTokens.length === 0) return [];

  // Sentence-level language decides ties between equally near neighbours.
  let plScore = 0;
  let enScore = 0;
  for (const item of wordTokens) {
    if (item.strong === 'pl') plScore += PL_DIACRITICS.test(item.token) ? 2 : 1;
    if (item.strong === 'en') enScore += 1;
  }
  const dominant: SegmentLang = plScore >= enScore ? 'pl' : 'en';

  // A colon/question mark separates languages inside one line:
  // "He said: dzień dobry." must not leak "dzień dobry" into the English run.
  const isBoundary = (index: number) => /[:;?!.]$/.test(wordTokens[index]?.token || '');
  const clauseRange = (index: number) => {
    let start = 0;
    let end = wordTokens.length - 1;
    for (let i = index - 1; i >= 0; i--) {
      if (isBoundary(i)) {
        start = i + 1;
        break;
      }
    }
    if (isBoundary(index)) {
      end = index;
    } else {
      for (let i = index + 1; i < wordTokens.length; i++) {
        if (isBoundary(i)) {
          end = i;
          break;
        }
      }
    }
    return { start, end };
  };

  const scan = (index: number, clampToClause: boolean): SegmentLang | null => {
    const { start, end } = clampToClause ? clauseRange(index) : { start: 0, end: wordTokens.length - 1 };
    for (let offset = 1; offset < wordTokens.length; offset++) {
      const leftIndex = index - offset;
      const rightIndex = index + offset;
      const left = leftIndex >= start ? wordTokens[leftIndex]?.strong : null;
      const right = rightIndex <= end ? wordTokens[rightIndex]?.strong : null;
      if (left && right && left !== right) {
        // Equal distance, different languages: the sentence decides.
        return dominant;
      }
      if (left) return left;
      if (right) return right;
      if (leftIndex < start && rightIndex > end) break;
    }
    return null;
  };

  const nearestStrong = (index: number): SegmentLang | null => {
    // A one-word clause ("Sure!") has no neighbour inside itself; look at the
    // rest of the message instead of falling back to the dominant language.
    return scan(index, true) || scan(index, false);
  };

  for (let i = 0; i < wordTokens.length; i++) {
    wordTokens[i].lang = wordTokens[i].strong || nearestStrong(i) || dominant;
  }

  // Re-attach whitespace and group consecutive tokens of the same language.
  const segments: Array<{ text: string; lang: SegmentLang }> = [];
  let tokenIndex = 0;
  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      if (segments.length > 0) segments[segments.length - 1].text += token;
      continue;
    }
    const lang = wordTokens[tokenIndex]?.lang || dominant;
    tokenIndex += 1;
    const last = segments[segments.length - 1];
    if (last && last.lang === lang) last.text += token;
    else segments.push({ text: token, lang });
  }

  // A one-word island is almost always a misclassification: pull it into the
  // neighbouring run, keeping the original word order.
  for (let i = 0; i < segments.length; i++) {
    const words = segments[i].text.trim().split(/\s+/).filter(Boolean).length;
    if (words > 1) continue;
    const prev = segments[i - 1];
    const next = segments[i + 1];
    if (next && next.lang === segments[i].lang) {
      next.text = segments[i].text.trimEnd() + ' ' + next.text;
      segments.splice(i, 1);
      i -= 1;
    } else if (prev && prev.lang === segments[i].lang) {
      prev.text += segments[i].text;
      segments.splice(i, 1);
      i -= 1;
    }
  }

  return segments
    .map(segment => ({ text: segment.text.trim(), lang: segment.lang }))
    .filter(segment => segment.text.length > 0);
}

/** True when the text needs two voices. */
export function isMixedLanguage(text: string): boolean {
  return new Set(segmentByLanguage(text).map(s => s.lang)).size > 1;
}
