import type { BuddyAnalystReport } from './types/buddy';

export type AIPersonality = 'friendly' | 'native' | 'patient' | 'business' | 'travel' | 'funny';
export type CorrectionIntensity = 'off' | 'gentle' | 'balanced' | 'strict';
export type EnglishLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
export type AccentType = 'american' | 'british';
export type ExaminerLevel = 'low' | 'medium' | 'high';
export type MistakeCategory = 'grammar' | 'vocabulary' | 'collocation' | 'style';
export type UILanguage = 'pl' | 'en';
export type AIProvider = 'auto' | 'groq' | 'gemini';

export interface StrictnessThresholdConfig {
  /** Minimum word accuracy % required for Green (Passed). */
  greenMin: number;
  /** Minimum word accuracy % for Yellow (Close). Anything strictly below this highlights Red. */
  yellowMin: number;
  /** Minimum Speech-to-Text (STT) recognition clarity % required for Green (Passed). */
  minStt: number;
}

export type ExaminerThresholdsMap = Record<ExaminerLevel, StrictnessThresholdConfig>;

export interface SessionMistake {
  id: string;
  original: string;
  correction: string;
  category: MistakeCategory;
  explanation: string;
  messageId?: string;
}

export type TabType =
  | 'dashboard'
  | 'buddy'
  | 'scenarios'
  | 'phrasebook'
  | 'practice'
  | 'drive'
  | 'learn'
  | 'custom'
  | 'analytics'
  | 'settings';

export type MenuSizePreset = 'small' | 'compact' | 'normal' | 'large';
export type ButtonSizePreset = 'small' | 'compact' | 'normal' | 'large';
export type BorderRadiusPreset = 'sharp' | 'rounded' | 'pill';
export type CardDensityPreset = 'large' | 'compact' | 'normal' | 'spacious';
export type FontFamilyPreset = 'inter' | 'system' | 'serif' | 'mono' | 'dyslexic';
export type ThemePresetId =
  | 'indigo'
  | 'emerald'
  | 'ocean'
  | 'sunset'
  | 'rose'
  | 'violet'
  | 'midnight'
  | 'custom';

export interface AppearanceConfig {
  // 1. Menu & Navigation
  menuSize: MenuSizePreset;
  showMenuLabels: boolean;
  visibleNavTabs: TabType[];

  // 2. Font sizes & Typography
  englishFontSizePx: number;
  translationFontSizePx: number;
  exampleFontSizePx: number;
  chatFontSizePx: number;
  uiScalePercent: number;
  fontFamily: FontFamilyPreset;

  // 3. Buttons, Corners & Card Density
  buttonSize: ButtonSizePreset;
  borderRadius: BorderRadiusPreset;
  cardDensity: CardDensityPreset;

  // 4. Themes ("Skórki")
  themePreset: ThemePresetId;

  // 5. Custom Individual Colors (empty string = follow theme / dark mode default)
  customPrimaryColor: string;
  customBgColor: string;
  customCardBgColor: string;
  customEnglishColor: string;
  customTranslationColor: string;
  customExampleColor: string;
  customUserBubbleColor: string;

  // 6. Module & Section Visibility Toggles
  showExamSimulator: boolean;
  showDailyPhraseCard: boolean;
  showDashboardStats: boolean;
  showQuickActions: boolean;
  showSrsBanner: boolean;
  showAiAvatar: boolean;
  showScenarioChallengeBar: boolean;
  showWordRecoveryCard: boolean;
  showShadowingButton: boolean;
  showPronunciationButton: boolean;
  showExampleSentences: boolean;
  showPowerDrillInPractice: boolean;
  showExamBandSheet: boolean;
  showVocabularyRadar: boolean;
  reducedMotion: boolean;

  // 7. 6 Filarów Szybkiego Przyswajania Mowy przy Minimalnym Wysiłku (Low-Friction Spoken Acquisition Pillars)
  enablePillar1AudioCoach: boolean;
  enablePillar2PatternDrill: boolean;
  enablePillar3IntraSessionRecall: boolean;
  enablePillar4PreChatPriming: boolean;
  enablePillar5Espresso90s: boolean;
  enablePillar6MemoryHooks: boolean;
}

export interface UserPreferences {
  name: string;
  uiLanguage: UILanguage;
  level: EnglishLevel;
  accent: AccentType;
  personality: AIPersonality;
  correctionIntensity: CorrectionIntensity;
  examinerLevel: ExaminerLevel;
  examinerThresholds?: ExaminerThresholdsMap;
  dailyGoalMinutes: number;
  apiKey: string;
  primaryModel: string;
  fallbackModel: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
  customPrompt: string;
  useCustomPrompt: boolean;
  darkMode: boolean;
  silenceTimeoutSeconds: number;
  /** When true, silence timeout / speech rate / strictness follow the CEFR level. */
  autoTuneByLevel?: boolean;
  speechRate: number;
  speechPitch?: number;
  selectedVoiceURI: string;
  completedScenarioIds?: string[];
  appearance?: Partial<AppearanceConfig>;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'model';
  content: string;
  timestamp: string;
  speechConfidence?: number; // 0.0 - 1.0 from Web Speech API
  speakingDurationMs?: number;
  wpm?: number; // Words per minute per utterance
  fluencyMarkers?: string[];
  recoveredWords?: Array<{
    polishWord: string;
    englishWord: string;
    contextSentence?: string;
  }>;
  correction?: {
    original: string;
    natural: string;
    explanation: string;
  };
  isError?: boolean;
  retryText?: string;
  isStreaming?: boolean;
  usedModel?: string;
}

export interface ConversationSession {
  id: string;
  title: string;
  category: string;
  date: string;
  durationMinutes: number;
  examinerLevel: ExaminerLevel;
  messages: ConversationMessage[];
  mistakes: SessionMistake[];
  avgWpm: number;
  avgConfidence: number; // 0 - 100%
  fluencyMarkersDetected: string[];
  overallScore: number; // 0 - 100 scaled by examiner_level
  summary: string;
  analystReport?: BuddyAnalystReport;
  scenarioId?: string;
}

export interface PhraseItem {
  id: string;
  phrase: string;
  translation: string;
  context: string;
  example: string;
  category: 'Everyday' | 'Business' | 'Travel' | 'Social' | 'Work' | 'Personal' | 'Custom';
  status: 'New' | 'Learning' | 'Familiar' | 'Mastered';
  correctUses: number;
  level?: EnglishLevel;
  nextReviewAt?: string; // YYYY-MM-DD
  srsIntervalDays?: number;
  lastReviewedAt?: string; // YYYY-MM-DD
}

export interface ScenarioItem {
  id: string;
  title: string;
  category: 'Everyday Life' | 'Travel' | 'Shopping' | 'Business' | 'Social English';
  level: EnglishLevel;
  description: string;
  goal: string;
  keyPhrases: string[];
}

export interface CustomTopicItem {
  id: string;
  topic: string;
  description: string;
  phrases: string[];
  phraseTranslations?: Record<string, string>;
  questions: string[];
  level?: EnglishLevel;
  createdAt: string;
}

export interface DailyStats {
  streakDays: number;
  minutesToday: number;
  phrasesMastered: number;
  confidenceScore: number; // 0-100
  conversationsCompleted: number;
  lastActiveDate?: string; // YYYY-MM-DD
}
