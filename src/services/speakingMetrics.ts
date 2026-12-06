/**
 * Speaking metrics computed from stored sessions without any server call.
 *
 * Everything here already exists in local data: ConversationSession carries
 * avgWpm, fluencyMarkersDetected and messages. The dashboard only had score
 * charts; these numbers answer "am I speaking faster, with fewer fillers, and
 * using more of the words I learned?".
 */

import type { ConversationMessage, ConversationSession } from '../types';
import { detectFluencyMarkers } from './analysis';

export interface DailySpeakingPoint {
  dateKey: string;
  wordsSpoken: number;
  minutes: number;
  wpm: number;
  fillerRate: number;
}

export interface SpeakingMetrics {
  sessions: number;
  totalMinutes: number;
  avgWpm: number;
  wpmDelta: number;
  fillerRate: number;
  uniqueWords: number;
  totalWords: number;
  activeVocabularyShare: number;
  trend: DailySpeakingPoint[];
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for', 'with',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'do', 'does', 'did', 'i', 'you',
  'he', 'she', 'it', 'we', 'they', 'my', 'your', 'his', 'her', 'our', 'their', 'that',
  'this', 'so', 'just', 'like', 'well', 'very', 'really', 'not', 'no', 'yes'
]);

function dateKeyOf(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function userWords(messages: ConversationMessage[]): string[] {
  const text = messages
    .filter(m => m.role === 'user')
    .map(m => m.content)
    .join(' ');
  return (text.toLowerCase().match(/[\p{L}']+/gu) || []).filter(Boolean);
}

/** Trend over the last `days`, one point per day that has data. */
export function computeSpeakingMetrics(
  sessions: ConversationSession[],
  days = 30
): SpeakingMetrics {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffKey = cutoff.toISOString().slice(0, 10);

  const buckets = new Map<string, { words: number; minutes: number; fillers: number; messages: number }>();
  const vocabulary = new Set<string>();
  let totalWords = 0;
  let totalFillers = 0;
  let totalMinutes = 0;
  let weightedWpm = 0;
  let wpmWeight = 0;

  for (const session of sessions) {
    const key = dateKeyOf(session.date || '');
    const words = userWords(session.messages || []);
    const fillers = (session.fluencyMarkersDetected || []).length;
    const minutes = Number(session.durationMinutes) || 0;

    for (const w of words) {
      totalWords += 1;
      if (!STOP_WORDS.has(w) && w.length > 2) vocabulary.add(w);
    }

    totalFillers += fillers;
    totalMinutes += minutes;
    if (session.avgWpm > 0 && minutes > 0) {
      weightedWpm += session.avgWpm * minutes;
      wpmWeight += minutes;
    }

    if (key >= cutoffKey) {
      const bucket = buckets.get(key) || { words: 0, minutes: 0, fillers: 0, messages: 0 };
      bucket.words += words.length;
      bucket.minutes += minutes;
      bucket.fillers += fillers;
      bucket.messages += (session.messages || []).length;
      buckets.set(key, bucket);
    }
  }

  const trend: DailySpeakingPoint[] = [...buckets.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dateKey, b]) => ({
      dateKey,
      wordsSpoken: b.words,
      minutes: Math.round(b.minutes * 10) / 10,
      wpm: b.minutes > 0 ? Math.round(b.words / b.minutes) : 0,
      fillerRate: b.words > 0 ? Math.round((b.fillers / b.words) * 1000) / 10 : 0
    }));

  const avgWpm = wpmWeight > 0 ? Math.round(weightedWpm / wpmWeight) : 0;
  const previousWpm = trend.length >= 2 ? trend[trend.length - 2].wpm : 0;
  const latestWpm = trend.length >= 1 ? trend[trend.length - 1].wpm : 0;

  return {
    sessions: sessions.length,
    totalMinutes: Math.round(totalMinutes),
    avgWpm,
    wpmDelta: latestWpm && previousWpm ? latestWpm - previousWpm : 0,
    fillerRate: totalWords > 0 ? Math.round((totalFillers / totalWords) * 1000) / 10 : 0,
    uniqueWords: vocabulary.size,
    totalWords,
    activeVocabularyShare:
      totalWords > 0 ? Math.round((vocabulary.size / totalWords) * 1000) / 10 : 0,
    trend
  };
}

export function quickFillerCount(text: string): number {
  return detectFluencyMarkers(text).length;
}
