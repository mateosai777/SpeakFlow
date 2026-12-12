import type { PhraseItem } from '../types';
import { ALL_PHRASES } from '../data';
import { WORD_DICTIONARY } from '../data/wordDictionary';
import { COMPREHENSION_SCENARIOS } from '../data/comprehensionScenarios';
import type { LearningMode, LearningModeInfo, LearningStep } from '../types/learning';

export const LEARNING_MODES: LearningModeInfo[] = [
  {
    id: 'correction',
    label: 'A. Pętla korekty',
    short: 'Korekta',
    description:
      'Słyszysz zwrot po polsku, mówisz po angielsku. Po każdej próbie widzisz, które słowa były dobre, które blisko, a które pominięte — plus poprawną formę i powtórkę.',
    windowMs: 8000,
    hidePromptText: false,
  },
  {
    id: 'comprehension',
    label: 'B. Rozumienie w locie',
    short: 'Rozumienie',
    description:
      'Lektor czyta krótką scenkę po angielsku (bez tekstu), a Ty odpowiadasz na dwa pytania o sens — nie o gramatykę.',
    windowMs: 9000,
    hidePromptText: true,
  },
  {
    id: 'antitranslate',
    label: 'C. Anty-tłumaczenie',
    short: 'Bez tłumaczenia',
    description:
      'Słyszysz tylko polecenie po polsku (bez tekstu na ekranie) i masz 5 sekund na odpowiedź po angielsku. Podpowiedź dopiero po dwóch nieudanych próbach.',
    windowMs: 5000,
    hidePromptText: true,
  },
  {
    id: 'vocab',
    label: 'D. Słówka 80/20',
    short: 'Słówka',
    description:
      'Pięć słów dziennie. Zamiast rozpoznawania układasz własne zdanie z każdym słowem — liczy się użycie, nie klik.',
    windowMs: 10000,
    hidePromptText: false,
  }
];

export function getLearningModeInfo(mode: LearningMode): LearningModeInfo {
  return LEARNING_MODES.find(item => item.id === mode) || LEARNING_MODES[0];
}

export function isLearningMode(value: unknown): value is LearningMode {
  return LEARNING_MODES.some(item => item.id === value);
}

/** Small deterministic PRNG so both the lab and tests see the same daily set. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function daySeed(offset = 0): number {
  const now = new Date();
  return Number(
    `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  ) + offset;
}

export function pickDailyPhrases(phrases: PhraseItem[], count: number, seedOffset = 0): PhraseItem[] {
  const pool = (phrases.length ? phrases : ALL_PHRASES).filter(p => p.phrase && p.translation);
  if (pool.length <= count) return pool.slice();
  const random = seeded(daySeed(seedOffset));
  const copy = pool.slice();
  const picked: PhraseItem[] = [];
  while (picked.length < count && copy.length) {
    const index = Math.floor(random() * copy.length);
    picked.push(copy.splice(index, 1)[0]);
  }
  return picked;
}

export function pickDailyVocab(count: number, seedOffset = 0): Array<{ word: string; translationPl: string; exampleEn: string }> {
  const words = Object.entries(WORD_DICTIONARY)
    .filter(([word]) => /^[a-z][a-z-]{3,}$/i.test(word))
    .map(([word, translationPl]) => ({ word, translationPl }));
  const random = seeded(daySeed(seedOffset) + 7);
  const copy = words.slice();
  const picked: Array<{ word: string; translationPl: string; exampleEn: string }> = [];
  while (picked.length < count && copy.length) {
    const index = Math.floor(random() * copy.length);
    const entry = copy.splice(index, 1)[0];
    picked.push({ ...entry, exampleEn: findExample(entry.word) });
  }
  return picked;
}

export function findExample(word: string): string {
  const lower = word.toLowerCase();
  const phrase = ALL_PHRASES.find(p => p.phrase.toLowerCase().includes(lower));
  if (phrase) return phrase.phrase;
  return `Please use "${word}" in a sentence of your own.`;
}

export function pickDailyScenarios(count: number, seedOffset = 0) {
  const random = seeded(daySeed(seedOffset) + 13);
  const copy = COMPREHENSION_SCENARIOS.slice();
  const picked = [];
  while (picked.length < count && copy.length) {
    picked.push(copy.splice(Math.floor(random() * copy.length), 1)[0]);
  }
  return picked;
}

export function buildLearningPlan(mode: LearningMode, phrases: PhraseItem[], options: { seedOffset?: number } = {}): LearningStep[] {
  const seedOffset = options.seedOffset || 0;
  if (mode === 'comprehension') {
    return pickDailyScenarios(2, seedOffset);
  }
  if (mode === 'vocab') {
    return pickDailyVocab(5, seedOffset).map((entry, index) => ({
      kind: 'vocab' as const,
      id: `vocab-${entry.word}-${index}`,
      word: entry.word,
      translationPl: entry.translationPl,
      instructionPl: `Powiedz zdanie po angielsku ze słowem "${entry.word}".`,
      exampleEn: entry.exampleEn
    }));
  }
  const info = getLearningModeInfo(mode);
  return pickDailyPhrases(phrases, 8, seedOffset).map(phrase => ({
    kind: 'say' as const,
    id: `say-${phrase.id}`,
    phraseId: phrase.id,
    promptPl: phrase.translation,
    targetEn: phrase.phrase,
    hidePromptText: info.hidePromptText,
    windowMs: info.windowMs
  }));
}

const DIACRITICS = 'ąćęłńóśźż';
const ASCII = 'acelnoszz';

export function normalizeText(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, char => ASCII[DIACRITICS.indexOf(char)] || char)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keyword coverage for one meaning question (0–1). */
export function evaluateComprehension(answer: string, keywords: string[]): number {
  const normalized = normalizeText(answer);
  if (!normalized) return 0;
  const hits = keywords.filter(keyword => normalized.includes(normalizeText(keyword)));
  return hits.length / Math.max(1, keywords.length);
}

export function containsWord(transcript: string, word: string): boolean {
  const normalized = normalizeText(transcript);
  const target = normalizeText(word);
  if (!normalized || !target) return false;
  if (target.length <= 3) return normalized.split(' ').includes(target);
  return normalized.includes(target) || normalized.includes(target.replace(/s$/, ''));
}

export function learningSummaryText(mode: LearningMode, results: Array<{ ok: boolean }>): string {
  const total = results.length;
  const ok = results.filter(item => item.ok).length;
  const percent = total ? Math.round((ok / total) * 100) : 0;
  if (!total) return 'Sesja zakończona.';
  if (mode === 'comprehension') {
    return `Sesja zakończona. Poprawne odpowiedzi: ${ok} z ${total} (${percent} procent).`;
  }
  if (mode === 'vocab') {
    return `Sesja zakończona. Słowa użyte w zdaniach: ${ok} z ${total}.`;
  }
  return `Sesja zakończona. Trafienia: ${ok} z ${total} (${percent} procent).`;
}
