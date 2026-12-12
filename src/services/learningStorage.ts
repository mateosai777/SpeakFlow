import type { LearningMode } from '../types/learning';
import { isLearningMode } from './learningEngine';

export const LEARNING_MODE_KEY = 'fluent_buddy_learning_mode_v1';

export function loadLearningMode(): LearningMode {
  try {
    const stored = localStorage.getItem(LEARNING_MODE_KEY);
    if (isLearningMode(stored)) return stored;
  } catch {
    // ignore storage failures
  }
  return 'correction';
}

export function saveLearningMode(mode: LearningMode): void {
  try {
    localStorage.setItem(LEARNING_MODE_KEY, mode);
  } catch {
    // ignore storage failures
  }
}
