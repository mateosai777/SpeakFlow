/** Types for the Drive Mode (hands-free car sessions). */
import type { EnglishLevel } from '../types';

export type DriveMode = 'reaction' | 'shadow' | 'scenario' | 'sos' | 'micro';

export interface DriveConfig {
  mode: DriveMode;
  answerWindowMs: number;
  promptRate: number;
  modelRate: number;
  noiseCalibration: boolean;
  autoPauseOnCall: boolean;
  voiceCommands: boolean;
  sessionLimitMs: number;
}

export const DEFAULT_DRIVE_CONFIG: DriveConfig = {
  mode: 'reaction',
  answerWindowMs: 6000,
  promptRate: 0.92,
  modelRate: 0.9,
  noiseCalibration: true,
  autoPauseOnCall: true,
  voiceCommands: true,
  sessionLimitMs: 45 * 60 * 1000
};

export interface DriveItem {
  phraseId: string;
  english: string;
  polish: string;
  level?: EnglishLevel;
}

export type DriveAttemptVerdict = 'ok' | 'near' | 'miss';

export interface DriveAttempt {
  transcript: string;
  verdict: DriveAttemptVerdict;
  ratio: number;
  attempt: 0 | 1 | 2;
}

export interface DriveItemResult {
  phraseId: string;
  attempts: DriveAttempt[];
  result: 'first' | 'repeat' | 'missed';
}

export interface DriveSessionResult {
  id: string;
  startedAt: string;
  finishedAt: string;
  mode: DriveMode;
  total: number;
  firstTryCorrect: number;
  correctAfterRepeat: number;
  missed: number;
  items: DriveItemResult[];
}

export type DrivePhase =
  | 'idle'
  | 'prompt'
  | 'answer'
  | 'correct'
  | 'praise'
  | 'missed'
  | 'paused'
  | 'finished';

export type DrivePauseReason = 'call' | 'noisy' | 'manual' | 'hidden';

export interface DrivePublicState {
  phase: DrivePhase;
  index: number;
  total: number;
  attempt: 0 | 1 | 2;
  promptPl: string;
  english: string;
  heard: string;
  micLevel: number;
  deadlineAt: number;
  pauseReason?: DrivePauseReason;
  result?: DriveSessionResult;
}

export type DriveCommand = 'skip' | 'repeat' | 'stop' | 'slower' | 'louder' | null;
