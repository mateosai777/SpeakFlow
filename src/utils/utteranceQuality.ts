/**
 * Cheap, deterministic sanity check for a transcribed utterance.
 *
 * The ASR happily returns "Дякую." for Polish/English speech in a noisy room.
 * Telling the learner "try weaving the phrase into your sentence" after that is
 * useless — first we must say WHAT was heard, in which language, and whether it
 * can be judged at all.
 */

export type UtteranceIssue = 'ok' | 'wrong_language' | 'gibberish' | 'too_short';

export interface UtteranceAssessment {
  issue: UtteranceIssue;
  script: 'latin' | 'cyrillic' | 'other';
  /** Detected/guessed language code for the message shown to the learner. */
  language: 'en' | 'pl' | 'ru' | 'uk' | 'unknown';
  wordCount: number;
  /** 0-100: crude confidence that this is real, usable speech. */
  quality: number;
  notePl: string;
  noteEn: string;
}

const CYRILLIC = /[\u0400-\u04FF]/;
const LATIN = /[A-Za-z]/;

const PL_WORDS = new Set(['i', 'w', 'na', 'to', 'jest', 'nie', 'się', 'że', 'mam', 'chcę', 'jak', 'co']);
const EN_WORDS = new Set(['the', 'a', 'is', 'are', 'i', 'you', 'to', 'of', 'and', 'it', 'this', 'that']);

function vowelsRatio(words: string[]): number {
  const letters = words.join('').replace(/[^\p{L}]/gu, '');
  if (!letters) return 0;
  const vowels = (letters.match(/[aeiouyąęioóuy]/gi) || []).length;
  return vowels / letters.length;
}

export function assessUtterance(raw: string): UtteranceAssessment {
  const text = String(raw || '').trim();
  const words = (text.toLowerCase().match(/[\p{L}']+/gu) || []).filter(Boolean);
  const wordCount = words.length;
  const hasCyrillic = CYRILLIC.test(text);
  const hasLatin = LATIN.test(text);

  const script: UtteranceAssessment['script'] = hasCyrillic && hasLatin
    ? 'other'
    : hasCyrillic
    ? 'cyrillic'
    : hasLatin
    ? 'latin'
    : 'other';

  let language: UtteranceAssessment['language'] = 'unknown';
  if (hasCyrillic) {
    // Ukrainian has і/ї/є/ґ; Russian does not.
    const ukrainianHits = ['і', 'ї', 'є', 'ґ', 'дякую', 'будь ласка', 'привіт', 'дякую.'];
    language = ukrainianHits.some(marker => text.toLowerCase().includes(marker)) ? 'uk' : 'ru';
  } else if (hasLatin) {
    const plHits = words.filter(w => PL_WORDS.has(w) || /[ąćęłńóśźż]/.test(w)).length;
    const enHits = words.filter(w => EN_WORDS.has(w)).length;
    if (plHits > enHits) language = 'pl';
    else if (enHits > 0) language = 'en';
  }

  const vowelRatio = vowelsRatio(words);
  const lettersOnly = words.join('');
  const looksGibberish =
    wordCount > 0 &&
    (vowelRatio < 0.12 || vowelRatio > 0.85 || /(.)\1{4,}/.test(lettersOnly));

  let issue: UtteranceIssue = 'ok';
  if (wordCount === 0 || lettersOnly.length < 3) issue = 'too_short';
  else if (hasCyrillic) issue = 'wrong_language';
  else if (looksGibberish) issue = 'gibberish';

  const quality = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        100 -
          (issue === 'too_short' ? 60 : 0) -
          (issue === 'wrong_language' ? 55 : 0) -
          (issue === 'gibberish' ? 50 : 0) -
          (wordCount < 3 ? 15 : 0)
      )
    )
  );

  const notes: Record<UtteranceIssue, { pl: string; en: string }> = {
    ok: {
      pl: '',
      en: ''
    },
    too_short: {
      pl: 'Nagranie jest za krótkie, żeby cokolwiek ocenić. Powiedz pełne zdanie.',
      en: 'The recording is too short to judge. Say a full sentence.'
    },
    wrong_language: {
      pl: `Rozpoznano mowę w innym języku (${language === 'uk' ? 'ukraiński' : 'rosyjski'}). Aplikacja ćwiczy angielski — powtórz zdanie po angielsku.`,
      en: `Speech was recognised as ${language === 'uk' ? 'Ukrainian' : 'Russian'}. This drill practises English — repeat in English.`
    },
    gibberish: {
      pl: 'Nie udało się rozpoznać sensownego zdania. Mów wolniej i bliżej mikrofonu.',
      en: 'No meaningful sentence was recognised. Slow down and speak closer to the mic.'
    }
  };

  return {
    issue,
    script,
    language,
    wordCount,
    quality,
    notePl: notes[issue].pl,
    noteEn: notes[issue].en
  };
}
