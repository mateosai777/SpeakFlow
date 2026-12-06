/**
 * User-editable overrides for AI Buddy prompts.
 *
 * The defaults live in `src/services/teachers.ts`; anything saved here replaces
 * the corresponding block in the system prompt without touching the source.
 * Stored in localStorage so it survives updates and works offline.
 */

import type { AIPersonality, CorrectionIntensity, EnglishLevel, ExaminerLevel } from '../types';

const KEY = 'fluent_buddy_prompt_overrides_v1';

export interface PromptOverrides {
  personality: Partial<Record<AIPersonality, string>>;
  correction: Partial<Record<CorrectionIntensity, string>>;
  examiner: Partial<Record<ExaminerLevel, string>>;
  /** Extra instructions appended to "Target Student Proficiency Level: CEFR X". */
  cefr: Partial<Record<EnglishLevel, string>>;
  /** Comma/newline separated words the tutor should actively use and teach. */
  cefrWords: Partial<Record<EnglishLevel, string>>;
}

const EMPTY: PromptOverrides = { personality: {}, correction: {}, examiner: {}, cefr: {}, cefrWords: {} };

export function getPromptOverrides(): PromptOverrides {
  if (typeof localStorage === 'undefined') return EMPTY;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw);
    return {
      personality: parsed.personality || {},
      correction: parsed.correction || {},
      examiner: parsed.examiner || {},
      cefr: parsed.cefr || {},
      cefrWords: parsed.cefrWords || {}
    };
  } catch {
    return EMPTY;
  }
}

export function setPromptOverrides(next: PromptOverrides): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // storage disabled — overrides last for this session only
  }
}

export function patchPromptOverrides(patch: Partial<PromptOverrides>): PromptOverrides {
  const next = { ...getPromptOverrides(), ...patch };
  setPromptOverrides(next);
  return next;
}

/** Parses the free-text word list into a compact comma string for the prompt. */
export function normalizeWordList(raw: string): string {
  return String(raw || '')
    .split(/[,;\n]+/)
    .map(word => word.trim())
    .filter(Boolean)
    .slice(0, 120)
    .join(', ');
}
