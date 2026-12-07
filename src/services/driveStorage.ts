/** Local persistence + item selection for Drive Mode. */

import { DEFAULT_DRIVE_CONFIG, type DriveConfig, type DriveItem, type DriveMode, type DriveSessionResult } from '../types/drive';
import type { EnglishLevel, PhraseItem } from '../types';

const CONFIG_KEY = 'fluent_buddy_drive_settings_v1';
const HISTORY_KEY = 'fluent_buddy_drive_history_v1';
const AUTOSTART_KEY = 'fluent_buddy_drive_autostart_v1';

export function loadDriveConfig(): DriveConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_DRIVE_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_DRIVE_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_DRIVE_CONFIG };
  }
}

export function saveDriveConfig(config: DriveConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // storage disabled — session still works with in-memory config
  }
}

export function loadDriveHistory(): DriveSessionResult[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as DriveSessionResult[]) : [];
  } catch {
    return [];
  }
}

export function appendDriveHistory(result: DriveSessionResult): DriveSessionResult[] {
  const history = [result, ...loadDriveHistory()].slice(0, 30);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {}
  return history;
}

export function clearDriveHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {}
}

export function isDriveCardEnabled(): boolean {
  try {
    return localStorage.getItem(AUTOSTART_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setDriveCardEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(AUTOSTART_KEY, enabled ? '1' : '0');
  } catch {}
}

/** Picks phrases for the session: due first, then the rest of the level. */
export function buildDriveItems(
  phrases: PhraseItem[],
  mode: DriveMode,
  level: EnglishLevel,
  limit = 10
): DriveItem[] {
  const byLevel = phrases.filter(phrase => !phrase.level || phrase.level === level);
  const pool =
    mode === 'sos'
      ? byLevel.filter(phrase => phrase.category === 'Travel')
      : mode === 'micro'
      ? byLevel.filter(phrase => phrase.status !== 'Mastered')
      : byLevel;

  const today = new Date().toISOString().slice(0, 10);
  const due = pool.filter(phrase => (phrase.nextReviewAt || '') <= today && phrase.status !== 'Mastered');
  const rest = pool.filter(phrase => !due.includes(phrase));
  const ordered = [...due, ...rest].slice(0, Math.max(1, Math.min(limit, 30)));

  return ordered.map(phrase => ({
    phraseId: phrase.id,
    english: phrase.phrase,
    polish: phrase.translation,
    level: phrase.level
  }));
}
