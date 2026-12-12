import type { PhraseWordScore } from '../utils/wordMatch';

/** Four learning loops. The user picks a default in Settings; the lab can switch live. */
export type LearningMode = 'correction' | 'comprehension' | 'antitranslate' | 'vocab';

export interface LearningModeInfo {
  id: LearningMode;
  label: string;
  short: string;
  description: string;
  /** Seconds the learner gets before the recorder closes. */
  windowMs: number;
  /** Anti-translation hides the Polish prompt text on purpose. */
  hidePromptText: boolean;
}

export interface SayStep {
  kind: 'say';
  id: string;
  phraseId?: string;
  /** Polish cue, spoken (and shown unless hidePromptText). */
  promptPl: string;
  /** English target the learner has to produce. */
  targetEn: string;
  hidePromptText: boolean;
  windowMs: number;
}

export interface ComprehensionQuestion {
  id: string;
  questionPl: string;
  /** Accepted meanings (Polish or English keywords, lowercase). */
  keywords: string[];
  answerHintPl: string;
}

export interface ComprehensionStep {
  kind: 'comprehension';
  id: string;
  titlePl: string;
  scenarioEn: string;
  questions: ComprehensionQuestion[];
}

export interface VocabStep {
  kind: 'vocab';
  id: string;
  word: string;
  translationPl: string;
  /** Polish instruction, spoken. */
  instructionPl: string;
  /** English sentence that shows the word in context. */
  exampleEn?: string;
}

export type LearningStep = SayStep | ComprehensionStep | VocabStep;

export interface SayFeedback {
  heard: string;
  expected: string;
  ratio: number;
  verdict: 'ok' | 'near' | 'miss';
  words: PhraseWordScore['words'];
  repeated: boolean;
}

export interface ComprehensionFeedback {
  answers: Array<{
    questionPl: string;
    heard: string;
    correct: boolean;
    ratio: number;
    hintPl: string;
  }>;
}

export interface VocabFeedback {
  heard: string;
  used: boolean;
  exampleEn: string;
}

export interface LearningResult {
  stepId: string;
  mode: LearningMode;
  label: string;
  ok: boolean;
  heard: string;
  expected: string;
}

export type LearningPhase = 'idle' | 'prompt' | 'listening' | 'feedback' | 'summary';

export interface LearningPublicState {
  phase: LearningPhase;
  mode: LearningMode;
  index: number;
  total: number;
  title: string;
  promptPl: string;
  targetEn: string;
  hidePromptText: boolean;
  scenarioEn: string;
  questionPl: string;
  questionIndex: number;
  questionTotal: number;
  heard: string;
  micLevel: number;
  status: string;
  deadlineAt: number;
  sayFeedback: SayFeedback | null;
  comprehensionFeedback: ComprehensionFeedback | null;
  vocabFeedback: VocabFeedback | null;
  results: LearningResult[];
}
