/**
 * Splits a sentence into Polish and English runs so each part can be spoken by
 * the right voice. A Polish narrator reading "Is the tap water safe?" with a
 * Polish voice is unintelligible, and an English voice reading Polish grammar
 * notes is just as bad.
 *
 * Deterministic, no API: diacritics and high-frequency function words decide.
 */

export type SegmentLang = 'pl' | 'en';
export interface LanguageSegment {
  text: string;
  lang: SegmentLang;
}

const PL_DIACRITICS = /[ąćęłńóśźż]/i;

const PL_STOP = new Set([
  'się', 'jest', 'nie', 'że', 'w', 'z', 'na', 'do', 'po', 'to', 'jak', 'co', 'mam', 'masz', 'mamy',
  'chcesz', 'chcę', 'powiedz', 'powtórz', 'posłuchaj', 'słuchaj', 'zdanie', 'zdania', 'zwrot', 'zwrotu',
  'polsku', 'angielsku', 'polski', 'polskiego', 'angielski', 'angielskiego', 'lektor', 'lektorze',
  'świetnie', 'poprawnie', 'dobrze', 'dobra', 'teraz', 'jeszcze', 'raz', 'zapamiętaj', 'ćwiczenie',
  'tłumaczenie', 'znaczenie', 'twoja', 'kolej', 'mów', 'proszę', 'dziękuję', 'dzień', 'dobry', 'cześć',
  'tak', 'ale', 'oraz', 'dla', 'przez', 'potem', 'więc', 'tylko', 'bardzo', 'może', 'być', 'tym', 'ten',
  'ta', 'te', 'tego', 'który', 'która', 'które', 'już', 'albo', 'lub', 'gdy', 'kiedy', 'gdzie', 'dlaczego',
  'odpowiedz', 'odpowiedź', 'usłyszałem', 'usłyszałam', 'spróbuj', 'użyj', 'użyjemy', 'zdaniu', 'zdaniem',
  'mnie', 'mi', 'ci', 'cię', 'ciebie', 'tobie', 'jego', 'jej', 'nas', 'was', 'ich', 'im', 'sobie', 'siebie',
  'nim', 'niej', 'nich', 'tym', 'tam', 'tutaj', 'także', 'również', 'jeszcze', 'znowu', 'najpierw', 'potem',
  'dzisiaj', 'dziś', 'wczoraj', 'jutro', 'rano', 'wieczorem', 'zawsze', 'nigdy', 'często', 'czasem', 'może',
  'musisz', 'muszę', 'możesz', 'możemy', 'umiesz', 'wiesz', 'znam', 'znasz', 'lubię', 'chce', 'chcą'
]);

const EN_STOP = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'am', 'do', 'does', 'did', 'i', 'you', 'he', 'she',
  'it', 'we', 'they', 'to', 'of', 'and', 'or', 'but', 'in', 'on', 'at', 'for', 'with', 'this', 'that',
  'these', 'those', 'what', 'how', 'why', 'when', 'where', 'who', 'my', 'your', 'his', 'her', 'our',
  'their', 'not', 'no', 'yes', 'can', 'could', 'will', 'would', 'should', 'have', 'has', 'had', 'be',
  'been', 'please', 'repeat', 'listen', 'say', 'again', 'great', 'good', 'water', 'safe', 'drink', 'tap',
  'phrase', 'sentence', 'english', 'polish', 'let', 'us', 'me', 'from', 'about', 'there', 'here'
]);

type WordLang = SegmentLang | 'neutral';

function classifyWord(raw: string): WordLang {
  const word = raw.toLowerCase().replace(/[^a-ząćęłńóśźż'-]/gi, '');
  if (!word) return 'neutral';
  if (PL_DIACRITICS.test(word)) return 'pl';
  // Capital "I" is English; lowercase "i" in these prompts is Polish "and".
  if (/^I['’]?$/.test(raw.trim())) return 'en';
  if (PL_STOP.has(word)) return 'pl';
  if (EN_STOP.has(word)) return 'en';
  // Latin-only word we do not know: assume English (the target language) — a
  // Polish noun without diacritics is rare in these prompts, and Polish runs
  // already contain diacritics or function words that anchor them.
  if (word.length <= 2) return 'neutral';
  return 'en';
}

/** Splits text into runs of Polish and English. Punctuation stays with its word. */
export function segmentByLanguage(text: string): LanguageSegment[] {
  const raw = String(text || '').trim();
  if (!raw) return [];

  const tokens = raw.split(/(\s+)/).filter(token => token.length > 0);
  const segments: Array<{ text: string; lang: SegmentLang | 'neutral' }> = [];

  for (const token of tokens) {
    if (/^\s+$/.test(token)) {
      if (segments.length > 0) segments[segments.length - 1].text += token;
      continue;
    }
    const lang = classifyWord(token);
    const last = segments[segments.length - 1];
    if (last && (last.lang === lang || lang === 'neutral')) {
      last.text += token;
    } else if (last && last.lang === 'neutral') {
      last.lang = lang;
      last.text += token;
    } else {
      segments.push({ text: token, lang });
    }
  }

  // Resolve leading/unresolved neutrals and merge one-word runs into neighbours.
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].lang === 'neutral') {
      segments[i].lang = (segments[i + 1]?.lang as SegmentLang) || (segments[i - 1]?.lang as SegmentLang) || 'en';
    }
  }
  for (let i = 0; i < segments.length; i++) {
    const words = segments[i].text.trim().split(/\s+/).filter(Boolean).length;
    const prev = segments[i - 1];
    const next = segments[i + 1];
    if (words <= 1 && (prev || next)) {
      if (prev && prev.lang === segments[i].lang) {
        prev.text += segments[i].text;
        segments.splice(i, 1);
        i -= 1;
      } else if (next && next.lang === segments[i].lang) {
        // Keep the original word order: the stray word belongs before the run.
        next.text = segments[i].text.trimEnd() + ' ' + next.text;
        segments.splice(i, 1);
        i -= 1;
      } else if (prev) {
        prev.text += segments[i].text;
        segments.splice(i, 1);
        i -= 1;
      }
    }
  }

  return segments
    .map(segment => ({ text: segment.text.trim(), lang: segment.lang as SegmentLang }))
    .filter(segment => segment.text.length > 0);
}

/** True when the text needs two voices. */
export function isMixedLanguage(text: string): boolean {
  return new Set(segmentByLanguage(text).map(s => s.lang)).size > 1;
}
