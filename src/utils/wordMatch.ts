/**
 * Word-level comparison of a target phrase against what the ASR actually heard.
 *
 * Used by "Ćwicz wymowę" to colour each target word (hit / close / miss) so the
 * learner sees WHICH sound failed instead of one opaque percentage. Evidence:
 * segmental feedback carries the largest effect size in ASR pronunciation
 * training (Ngo et al., ReCALL 2024, g = 0.69).
 */

export type WordStatus = 'hit' | 'close' | 'miss';

export interface ScoredWord {
  word: string;
  status: WordStatus;
  heard?: string;
}

export interface PhraseWordScore {
  words: ScoredWord[];
  hits: number;
  close: number;
  misses: number;
  /** 0-100, hits count fully, close counts as half. */
  accuracy: number;
  missingWords: string[];
  extraWords: string[];
}

const WORD_RE = /[\p{L}\p{N}']+/gu;

export function tokenizeWords(text: string): string[] {
  return (String(text || '').toLowerCase().match(WORD_RE) || []).filter(Boolean);
}

/** Levenshtein distance with an early exit for the length we care about. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

/** Two words are "close" when one typo/phoneme apart, scaled by length. */
export function isCloseMatch(target: string, heard: string): boolean {
  if (target === heard) return true;
  // Same onset is required: "receipt"/"recipt" is a pronunciation slip, while
  // "station"/"nation" are simply different words and must not be excused.
  if (target[0] !== heard[0]) return false;
  const maxDistance = target.length >= 7 ? 2 : 1;
  if (Math.abs(target.length - heard.length) > maxDistance) return false;
  return editDistance(target, heard) <= maxDistance;
}

/**
 * Aligns two token streams greedily: each target word takes the best unused
 * heard word (exact first, then closest). Prevents "the" stealing a match from
 * "them" and keeps the result deterministic for tests.
 */
export function scorePhraseWords(targetText: string, spokenText: string): PhraseWordScore {
  const target = tokenizeWords(targetText);
  const spoken = tokenizeWords(spokenText);
  const used = new Array(spoken.length).fill(false);

  const words: ScoredWord[] = target.map(word => {
    let exactIdx = -1;
    let closeIdx = -1;
    let closeDistance = Number.POSITIVE_INFINITY;

    for (let i = 0; i < spoken.length; i++) {
      if (used[i]) continue;
      const candidate = spoken[i];
      if (candidate === word) {
        exactIdx = i;
        break;
      }
      if (isCloseMatch(word, candidate)) {
        const d = editDistance(word, candidate);
        if (d < closeDistance) {
          closeDistance = d;
          closeIdx = i;
        }
      }
    }

    if (exactIdx >= 0) {
      used[exactIdx] = true;
      return { word, status: 'hit' as WordStatus, heard: spoken[exactIdx] };
    }
    if (closeIdx >= 0) {
      used[closeIdx] = true;
      return { word, status: 'close' as WordStatus, heard: spoken[closeIdx] };
    }
    return { word, status: 'miss' as WordStatus };
  });

  const hits = words.filter(w => w.status === 'hit').length;
  const close = words.filter(w => w.status === 'close').length;
  const misses = words.length - hits - close;
  const accuracy = words.length
    ? Math.round(((hits + close * 0.5) / words.length) * 100)
    : 0;

  return {
    words,
    hits,
    close,
    misses,
    accuracy,
    missingWords: words.filter(w => w.status === 'miss').map(w => w.word),
    extraWords: spoken.filter((_, i) => !used[i])
  };
}
