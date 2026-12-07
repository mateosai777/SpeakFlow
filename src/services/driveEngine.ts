/**
 * Pure logic for Drive Mode: answer normalisation, scoring, command parsing and
 * session summaries. No DOM, no audio — every rule here is unit-tested in
 * scripts/validate-p5.ts.
 */

import { scorePhraseWords } from '../utils/wordMatch';
import type { DriveAttemptVerdict, DriveCommand, DriveItemResult, DriveSessionResult } from '../types/drive';

export const MAX_REPEATS = 2;
const OK_RATIO = 0.7;
const NEAR_RATIO = 0.5;

const NUMBER_WORDS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7',
  eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', twenty: '20', thirty: '30',
  forty: '40', fifty: '50', hundred: '100'
};

const CONTRACTIONS: Record<string, string> = {
  "i'm": 'i am', "you're": 'you are', "he's": 'he is', "she's": 'she is', "it's": 'it is',
  "we're": 'we are', "they're": 'they are', "don't": 'do not', "doesn't": 'does not',
  "didn't": 'did not', "can't": 'cannot', "won't": 'will not', "isn't": 'is not',
  "aren't": 'are not', "i'd": 'i would', "i'll": 'i will', "i've": 'i have'
};

const FILLERS = new Set(['uh', 'um', 'er', 'ah', 'hmm', 'mmm']);

const PL_DIACRITICS: Record<string, string> = {
  ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z'
};

function stripDiacritics(text: string): string {
  return text.toLowerCase().replace(/[ąćęłńóśźż]/g, char => PL_DIACRITICS[char] || char);
}

/** Normalises both sides so ASR spelling differences do not decide the score. */
export function normalizeAnswer(text: string): string {
  let value = stripDiacritics(String(text || ''));
  value = value.replace(/[’`]/g, "'");
  for (const [from, to] of Object.entries(CONTRACTIONS)) {
    value = value.replace(new RegExp(`\\b${from.replace("'", "\\'")}\\b`, 'g'), to);
  }
  value = value.replace(/[^a-z0-9'\s]/g, ' ');
  value = value
    .split(/\s+/)
    .filter(Boolean)
    .map(word => NUMBER_WORDS[word] || word)
    .join(' ');
  return value.trim();
}

/** Drops hesitation sounds that the ASR inserts at the start of a sentence. */
function stripFillers(spoken: string, target: string): string {
  const targetWords = new Set(target.split(' '));
  return spoken
    .split(' ')
    .filter(word => !FILLERS.has(word) || targetWords.has(word))
    .join(' ')
    .trim();
}

export interface AnswerEvaluation {
  verdict: DriveAttemptVerdict;
  ratio: number;
  missing: string[];
}

/**
 * 0.70+ and no missing key word => ok; 0.50+ => near (still a retry);
 * everything else is a miss. Key words are target tokens of 4+ characters.
 */
export function evaluateAnswer(target: string, spoken: string): AnswerEvaluation {
  const cleanTarget = normalizeAnswer(target);
  const cleanSpoken = stripFillers(normalizeAnswer(spoken), cleanTarget);
  if (!cleanSpoken || cleanSpoken.split(' ').length < 2) {
    return { verdict: 'miss', ratio: 0, missing: cleanTarget.split(' ') };
  }

  const score = scorePhraseWords(cleanTarget, cleanSpoken);
  const ratio = Math.max(0, Math.min(1, score.accuracy / 100));
  const keyMissing = score.missingWords.filter(word => word.length >= 4);

  if (ratio >= OK_RATIO && keyMissing.length === 0) {
    return { verdict: 'ok', ratio, missing: score.missingWords };
  }
  if (ratio >= NEAR_RATIO || (ratio >= OK_RATIO && keyMissing.length > 0)) {
    return { verdict: 'near', ratio, missing: score.missingWords };
  }
  return { verdict: 'miss', ratio, missing: score.missingWords };
}

const COMMANDS: Array<{ command: DriveCommand; variants: string[] }> = [
  { command: 'skip', variants: ['dalej', 'next', 'skip', 'nastepny', 'nastepna'] },
  { command: 'repeat', variants: ['powtorz', 'repeat', 'again', 'jeszcze raz'] },
  { command: 'stop', variants: ['stop', 'koniec', 'zakoncz', 'pause', 'pauza'] },
  { command: 'slower', variants: ['wolniej', 'slower'] },
  { command: 'louder', variants: ['glosniej', 'louder'] }
];

/** Voice commands are only valid as short utterances and never inside the target. */
export function parseDriveCommand(transcript: string, targetEnglish: string): DriveCommand {
  const normalized = stripDiacritics(transcript).replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  const words = normalized.split(' ');
  if (words.length > 3) return null;

  const targetNormalized = stripDiacritics(targetEnglish);
  for (const entry of COMMANDS) {
    if (entry.variants.some(variant => words.includes(variant))) {
      // "next" inside the phrase being practised must be spoken, not executed.
      if (normalized.split(' ').some(word => targetNormalized.split(' ').includes(word) && entry.variants.includes(word))) {
        return null;
      }
      return entry.command;
    }
  }
  return null;
}

const PRAISE_PL = ['Świetnie!', 'Dokładnie tak.', 'Naturalnie.', 'Bardzo dobrze.', 'Tak trzymaj.', 'Poprawnie.'];

/** Picks praise without repeating the previous one within a session. */
export function pickPraise(lastIndex: number): { text: string; index: number } {
  let index = Math.floor(Math.random() * PRAISE_PL.length);
  if (index === lastIndex) index = (index + 1) % PRAISE_PL.length;
  return { text: PRAISE_PL[index], index };
}

export interface DriveSummary {
  total: number;
  firstTryCorrect: number;
  correctAfterRepeat: number;
  missed: number;
  spokenPl: string;
}

export function summarize(items: DriveItemResult[]): DriveSummary {
  const firstTryCorrect = items.filter(item => item.result === 'first').length;
  const correctAfterRepeat = items.filter(item => item.result === 'repeat').length;
  const missed = items.filter(item => item.result === 'missed').length;
  const total = items.length;
  const spokenPl =
    total === 0
      ? 'Sesja zakończona.'
      : `Sesja zakończona. ${firstTryCorrect} z ${total} poprawnie za pierwszym razem` +
        (correctAfterRepeat ? `, ${correctAfterRepeat} po powtórce` : '') +
        (missed ? `, ${missed} do powtórki.` : '.');
  return { total, firstTryCorrect, correctAfterRepeat, missed, spokenPl };
}

export function buildSessionResult(params: {
  id: string;
  startedAt: number;
  finishedAt: number;
  mode: DriveSessionResult['mode'];
  items: DriveItemResult[];
}): DriveSessionResult {
  const summary = summarize(params.items);
  return {
    id: params.id,
    startedAt: new Date(params.startedAt).toISOString(),
    finishedAt: new Date(params.finishedAt).toISOString(),
    mode: params.mode,
    total: summary.total,
    firstTryCorrect: summary.firstTryCorrect,
    correctAfterRepeat: summary.correctAfterRepeat,
    missed: summary.missed,
    items: params.items
  };
}
