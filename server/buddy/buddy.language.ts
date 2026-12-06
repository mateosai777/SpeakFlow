/**
 * Detects what the learner actually wants from the tutor.
 *
 * The product rule:
 *  - a message written fully in Polish is a deliberate Polish question → answer in Polish;
 *  - a single Polish word inside an English sentence is a memory gap → keep the
 *    existing English word-recovery behaviour (confirm the word, continue in English);
 *  - everything else stays pure English practice.
 *
 * Heuristics only: no extra model call, no latency, deterministic tests.
 */

export type UserLanguageIntent = 'polish_message' | 'polish_word_slip' | 'english';

const POLISH_DIACRITICS = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

/** High-frequency Polish function words that almost never appear in English text. */
const POLISH_FUNCTION_WORDS = new Set([
  'czy', 'jak', 'jaka', 'jakie', 'jaki', 'dlaczego', 'czemu', 'co', 'gdzie', 'kiedy',
  'kto', 'ile', 'który', 'która', 'które', 'żeby', 'aby', 'ponieważ', 'ale', 'oraz',
  'jest', 'jestem', 'są', 'być', 'byłem', 'byłam', 'mam', 'masz', 'ma', 'mogę',
  'możesz', 'może', 'muszę', 'musisz', 'chcę', 'chcesz', 'wiem', 'wiesz', 'nie',
  'tak', 'się', 'że', 'to', 'ten', 'ta', 'te', 'tego', 'tej', 'dla', 'przez',
  'bardzo', 'proszę', 'powiedz', 'powiedzieć', 'wyjaśnij', 'wytłumacz', 'znaczy',
  'znaczenie', 'po', 'polsku', 'polski', 'polskiego', 'angielsku', 'angielski',
  'zdanie', 'zdania', 'słowo', 'słowa', 'słów', 'jak', 'się', 'mówi', 'mówić',
  'dzisiaj', 'teraz', 'potem', 'znowu', 'jeszcze', 'tylko', 'już', 'także'
]);

const ENGLISH_FUNCTION_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'am', 'was', 'were', 'be', 'been', 'do', 'does',
  'did', 'have', 'has', 'had', 'i', 'you', 'he', 'she', 'it', 'we', 'they', 'my',
  'your', 'our', 'their', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'and',
  'but', 'or', 'what', 'how', 'why', 'where', 'when', 'who', 'which', 'can',
  'could', 'would', 'should', 'will', 'just', 'please', 'tell', 'explain', 'mean'
]);

function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}'-]+/gu) || []).filter(Boolean);
}

export interface LanguageIntentAnalysis {
  intent: UserLanguageIntent;
  polishTokens: number;
  englishTokens: number;
  totalTokens: number;
  hasDiacritics: boolean;
  looksLikeQuestion: boolean;
}

export function analyzeUserLanguage(message: string): LanguageIntentAnalysis {
  const raw = String(message || '').trim();
  const tokens = tokenize(raw);
  const totalTokens = tokens.length;

  const polishTokens = tokens.filter(
    token => POLISH_DIACRITICS.test(token) || POLISH_FUNCTION_WORDS.has(token)
  ).length;
  // Ambiguous tokens like Polish "to" also exist in English lists; a token that is
  // a Polish function word must not count as English scaffolding.
  const englishTokens = tokens.filter(
    token => ENGLISH_FUNCTION_WORDS.has(token) && !POLISH_FUNCTION_WORDS.has(token)
  ).length;

  const hasDiacritics = POLISH_DIACRITICS.test(raw);
  const looksLikeQuestion =
    /\?\s*$/.test(raw) ||
    /^(czy|jak|co|gdzie|kiedy|dlaczego|czemu|kto|ile|który|która|które)\b/i.test(raw);

  const base = {
    polishTokens,
    englishTokens,
    totalTokens,
    hasDiacritics,
    looksLikeQuestion
  };

  // Single- or two-word Polish insert inside an English sentence → memory gap.
  if (totalTokens === 0) return { intent: 'english', ...base };

  const polishShare = polishTokens / Math.max(1, totalTokens);
  const englishShare = englishTokens / Math.max(1, totalTokens);

  // Deliberate Polish message: several Polish markers, little English scaffolding.
  const deliberatePolish =
    totalTokens >= 3 &&
    polishTokens >= 2 &&
    polishShare >= 0.4 &&
    englishShare <= 0.25;

  if (deliberatePolish) return { intent: 'polish_message', ...base };

  // Fallback for short Polish questions ("Co to znaczy?", "Jak to powiedzieć?")
  if (totalTokens >= 2 && polishTokens >= 2 && looksLikeQuestion && englishTokens === 0) {
    return { intent: 'polish_message', ...base };
  }

  if (polishTokens > 0) return { intent: 'polish_word_slip', ...base };

  return { intent: 'english', ...base };
}

export function detectUserLanguageIntent(message: string): UserLanguageIntent {
  return analyzeUserLanguage(message).intent;
}

/** Prompt fragment appended for the detected intent. Empty for English messages. */
export function buildLanguagePolicyDirective(intent: UserLanguageIntent): string {
  if (intent === 'polish_message') {
    return [
      '# LANGUAGE OVERRIDE (ACTIVE FOR THIS TURN)',
      'The learner wrote the whole message in Polish. That is a deliberate request.',
      '- Answer in natural, conversational Polish (unless they explicitly ask for English).',
      '- Keep 1-3 short spoken sentences, no markdown, no bullet lists.',
      '- Still teach: show the English equivalent of the key expression in quotes, then explain briefly in Polish.',
      '- Do not switch back to English for the rest of this reply.'
    ].join('\n');
  }

  if (intent === 'polish_word_slip') {
    return [
      '# LANGUAGE NOTE (ACTIVE FOR THIS TURN)',
      'The learner used a Polish word inside an English sentence because they forgot the English one.',
      'Keep the existing word-recovery behaviour: confirm the missing word in double quotes, then continue in natural English.'
    ].join('\n');
  }

  return '';
}
