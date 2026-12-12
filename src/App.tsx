import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense, lazy } from 'react';
import {
  UserPreferences,
  DailyStats,
  PhraseItem,
  ScenarioItem,
  CustomTopicItem,
  ConversationSession,
  ConversationMessage,
  SessionMistake
} from './types';
import {
  DEFAULT_PREFERENCES,
  INITIAL_STATS,
  INITIAL_PHRASES,
  INITIAL_SCENARIOS,
  INITIAL_CUSTOM_TOPICS,
  INITIAL_SESSIONS,
  loadStorage,
  saveStorage,
  getTodayDateKey,
  computeNextSrsState,
  isPhraseDueToday,
  getResolvedExaminerThresholds
} from './utils/storage';
import { applyAppearanceToDocument, getResolvedAppearance } from './utils/appearance';
import { matchesActivePhraseLevel } from './data';
import { useBuddySettings } from './hooks/useBuddySettings';
import { useBuddyMemory } from './hooks/useBuddyMemory';
import type { BuddySettings, BuddyAnalystReport, ActiveScenarioContext } from './types/buddy';
import { LanguageProvider } from './i18n/LanguageContext';
import { translate } from './i18n/translations';
import { primeVoicesCache } from './services/aiService';
import {
  getStreakReminder,
  notificationPermission,
  requestNotificationPermission,
  showStreakNotification
} from './services/reminders';
import { getRecommendedSettingsForLevel } from './utils/storage';
import { Header } from './components/Header';
import { BottomNav } from './components/BottomNav';
import { DailySessionPanel } from './components/DailySessionPanel';
import { HandsFreeAudioCoachModal } from './components/HandsFreeAudioCoachModal';
import { AppUpdatePrompt } from './components/AppUpdatePrompt';
import {
  selectPreChatPrimingPhrases,
  selectEspresso90sPhrases
} from './utils/lowFrictionEngine';
import { DashboardView } from './views/DashboardView';
const AiBuddyView = lazy(() => import('./views/AiBuddyView').then(m => ({ default: m.AiBuddyView })));
const DriveModeView = lazy(() => import('./views/DriveModeView').then(m => ({ default: m.DriveModeView })));
const LearningLabView = lazy(() => import('./views/LearningLabView').then(m => ({ default: m.LearningLabView })));
import { DailyPracticeView } from './views/DailyPracticeView';
import { PhrasebookView } from './views/PhrasebookView';

// Lazy-load secondary views to keep initial mobile bundle lean
const ScenariosView = lazy(() =>
  import('./views/ScenariosView').then(m => ({ default: m.ScenariosView }))
);
const CustomTopicsView = lazy(() =>
  import('./views/CustomTopicsView').then(m => ({ default: m.CustomTopicsView }))
);
const AnalyticsView = lazy(() =>
  import('./views/AnalyticsView').then(m => ({ default: m.AnalyticsView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView').then(m => ({ default: m.SettingsView }))
);

const ACTIVE_CHAT_STORAGE_KEY = 'fluent_buddy_active_chat';

function loadActiveChatMessages(): ConversationMessage[] {
  try {
    const raw = sessionStorage.getItem(ACTIVE_CHAT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m: any) => m && typeof m.content === 'string' && !m.isStreaming)
      .slice(-50);
  } catch {
    return [];
  }
}

function computeNextStreak(prev: DailyStats, todayKey: string): number {
  if (prev.lastActiveDate === todayKey) {
    return Math.max(1, prev.streakDays);
  }
  if (prev.lastActiveDate) {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = getTodayDateKey(yesterday);
    if (prev.lastActiveDate === yesterdayKey) {
      return Math.max(1, prev.streakDays + 1);
    }
  }
  return 1;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const previousTabRef = useRef<string>('dashboard');

  const handleTabChange = useCallback((nextTab: string) => {
    setActiveTab(prev => {
      if (nextTab === 'settings') {
        if (prev === 'settings') {
          return previousTabRef.current && previousTabRef.current !== 'settings'
            ? previousTabRef.current
            : 'dashboard';
        }
        previousTabRef.current = prev;
        return 'settings';
      }
      previousTabRef.current = nextTab;
      return nextTab;
    });
  }, []);
  const [practiceInitialMode, setPracticeInitialMode] = useState<'standard' | 'fast_talk'>('standard');
  const [espressoSubset, setEspressoSubset] = useState<PhraseItem[] | null>(null);
  const [showDashboardAudioCoach, setShowDashboardAudioCoach] = useState(false);
  const [activeScenario, setActiveScenario] = useState<ActiveScenarioContext | null>(null);
  const [chatMessages, setChatMessages] = useState<ConversationMessage[]>(() =>
    loadActiveChatMessages()
  );

  const {
    settings: buddySettings,
    updateSettings: updateBuddySettingsState,
    resetSettings: resetBuddySettingsState
  } = useBuddySettings();
  const {
    memory: buddyMemory,
    recordRecoveredWords,
    applyAnalystReport,
    addInterest,
    removeInterest,
    incrementWordMastery,
    replaceMemory,
    clearMemory: clearBuddyMemory
  } = useBuddyMemory();

  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    const loadedPrefs = {
      ...DEFAULT_PREFERENCES,
      ...loadStorage('preferences', DEFAULT_PREFERENCES)
    };
    const syncedIntensity =
      buddySettings.correctionMode === 'strict'
        ? 'strict'
        : buddySettings.correctionMode === 'balanced'
        ? 'balanced'
        : buddySettings.correctionMode === 'off'
        ? 'off'
        : 'gentle';
    const fixRetiredModel = (m: string | undefined, def: string) => {
      const clean = (m || '').trim();
      if (!clean || clean.startsWith('gemini-2.5') || clean.startsWith('gemini-2.0') || clean.startsWith('gemini-1.5')) {
        return def;
      }
      return clean;
    };
    return {
      ...loadedPrefs,
      primaryModel: fixRetiredModel(loadedPrefs.primaryModel, 'gemini-4-hydrogen'),
      fallbackModel: fixRetiredModel(loadedPrefs.fallbackModel, 'gemini-3.1-flash-lite'),
      uiLanguage: loadedPrefs.uiLanguage === 'en' ? 'en' : 'pl',
      completedScenarioIds: Array.isArray(loadedPrefs.completedScenarioIds)
        ? loadedPrefs.completedScenarioIds
        : [],
      level: buddySettings.cefrLevel,
      accent: buddySettings.englishVariant === 'British' ? 'british' : 'american',
      correctionIntensity: syncedIntensity,
      appearance: getResolvedAppearance(loadedPrefs.appearance)
    };
  });

  const [stats, setStats] = useState<DailyStats>(() => {
    const stored = loadStorage('stats', INITIAL_STATS);
    const todayKey = getTodayDateKey();
    // Reset minutesToday automatically when a new day starts
    if (stored.lastActiveDate && stored.lastActiveDate !== todayKey) {
      return {
        ...stored,
        minutesToday: 0
      };
    }
    return stored;
  });

  const [phrases, setPhrases] = useState<PhraseItem[]>(() => {
    const stored = loadStorage('phrases', INITIAL_PHRASES);
    if (!Array.isArray(stored) || stored.length === 0) return INITIAL_PHRASES;

    const existingIds = new Set(stored.map(p => p.id));
    const existingText = new Set(
      stored.map(p => p.phrase.trim().toLowerCase().replace(/[.!?]+$/, ''))
    );

    const missingBuiltIns = INITIAL_PHRASES.filter(p => {
      const norm = p.phrase.trim().toLowerCase().replace(/[.!?]+$/, '');
      return !existingIds.has(p.id) && !existingText.has(norm);
    });

    return missingBuiltIns.length > 0 ? [...stored, ...missingBuiltIns] : stored;
  });
  const [scenarios] = useState<ScenarioItem[]>(() => loadStorage('scenarios', INITIAL_SCENARIOS));
  const [topics, setTopics] = useState<CustomTopicItem[]>(() => loadStorage('topics', INITIAL_CUSTOM_TOPICS));
  const [sessions, setSessions] = useState<ConversationSession[]>(() =>
    loadStorage('sessions', INITIAL_SESSIONS)
  );
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [showDailySession, setShowDailySession] = useState(false);
  const [newWordLimitNotice, setNewWordLimitNotice] = useState(false);
  const [remindersEnabled, setRemindersEnabled] = useState(
    () => notificationPermission() === 'granted'
  );
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  useEffect(() => {
    primeVoicesCache();
  }, []);

  // Keep silence timeout / speech rate / strictness aligned with the CEFR level
  // unless the learner turned auto-tuning off.
  useEffect(() => {
    if (preferences.autoTuneByLevel === false) return;
    const recommended = getRecommendedSettingsForLevel(preferences.level);
    const needsUpdate =
      Math.abs((preferences.silenceTimeoutSeconds ?? 3) - recommended.silenceTimeoutSeconds) > 0.01 ||
      Math.abs((preferences.speechRate ?? 0.95) - recommended.speechRate) > 0.001 ||
      preferences.examinerLevel !== recommended.examinerLevel;
    if (needsUpdate) updatePreferences(recommended);
  }, [preferences.level, preferences.autoTuneByLevel]);


  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  // Persist active chat across tab switches and page reloads within the session.
  // Debounced 800 ms and skipped while a reply streams: previously every SSE delta
  // serialized 50 messages on the main thread.
  useEffect(() => {
    if (chatMessages.some(m => m.isStreaming)) return;
    const timer = setTimeout(() => {
      try {
        const toPersist = chatMessages.filter(m => !m.isStreaming).slice(-50);
        sessionStorage.setItem(ACTIVE_CHAT_STORAGE_KEY, JSON.stringify(toPersist));
      } catch {
        // Ignore storage quota errors
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [chatMessages]);

  // Sync state to localStorage & document attributes
  useEffect(() => {
    saveStorage('preferences', preferences);
    try {
      const cleanKey = (preferences.apiKey || '').trim().replace(/^["']|["']$/g, '');
      if (cleanKey) {
        localStorage.setItem('fluent_buddy_api_key', cleanKey);
      } else {
        localStorage.removeItem('fluent_buddy_api_key');
      }
      const cleanGroqKey = (preferences.groqApiKey || '').trim().replace(/^["']|["']$/g, '');
      if (cleanGroqKey) {
        localStorage.setItem('fluent_buddy_groq_api_key', cleanGroqKey);
      } else {
        localStorage.removeItem('fluent_buddy_groq_api_key');
      }
    } catch {
      // Ignore storage access errors
    }
    document.documentElement.lang = preferences.uiLanguage || 'pl';
    if (preferences.darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    applyAppearanceToDocument(
      getResolvedAppearance(preferences.appearance),
      preferences.darkMode
    );
  }, [preferences]);

  useEffect(() => {
    saveStorage('stats', stats);
  }, [stats]);

  useEffect(() => {
    saveStorage('phrases', phrases);
  }, [phrases]);

  useEffect(() => {
    saveStorage('topics', topics);
  }, [topics]);

  useEffect(() => {
    saveStorage('sessions', sessions);
  }, [sessions]);

  const updatePreferences = useCallback(
    (newPrefs: Partial<UserPreferences>) => {
      setPreferences(prev => {
        const updated = { ...prev, ...newPrefs };
        if (newPrefs.level && newPrefs.level !== buddySettings.cefrLevel) {
          updateBuddySettingsState({ cefrLevel: newPrefs.level });
        }
        if (newPrefs.accent) {
          updateBuddySettingsState({
            englishVariant: newPrefs.accent === 'british' ? 'British' : 'American'
          });
        }
        return updated;
      });
    },
    [buddySettings.cefrLevel, updateBuddySettingsState]
  );

  const handleUpdateBuddySettings = useCallback(
    (updates: Partial<BuddySettings>) => {
      updateBuddySettingsState(updates);
      if (updates.cefrLevel) {
        setPreferences(prev => ({ ...prev, level: updates.cefrLevel! }));
      }
      if (updates.englishVariant) {
        setPreferences(prev => ({
          ...prev,
          accent: updates.englishVariant === 'British' ? 'british' : 'american'
        }));
      }
      if (updates.correctionMode) {
        const mappedIntensity =
          updates.correctionMode === 'strict'
            ? 'strict'
            : updates.correctionMode === 'balanced'
            ? 'balanced'
            : updates.correctionMode === 'off'
            ? 'off'
            : 'gentle';
        setPreferences(prev => ({
          ...prev,
          correctionIntensity: mappedIntensity
        }));
      }
    },
    [updateBuddySettingsState]
  );

  const handleResetBuddySettings = useCallback(() => {
    resetBuddySettingsState();
    setPreferences(prev => ({
      ...prev,
      level: 'A2',
      correctionIntensity: 'gentle',
      accent: 'american'
    }));
  }, [resetBuddySettingsState]);

  // Unified deduplicated add/refresh phrase handler
  const handleAddPhrase = useCallback((item: PhraseItem) => {
    const todayKey = getTodayDateKey();
    // Soft cap: >8 new phrases a day measurably hurts retention (review:new 4:1).
    try {
      const limitKey = `fluent_buddy_new_words_${todayKey}`;
      const addedToday = Number(localStorage.getItem(limitKey) || '0');
      if (addedToday >= 8) {
        setNewWordLimitNotice(true);
        setTimeout(() => setNewWordLimitNotice(false), 6000);
      } else {
        localStorage.setItem(limitKey, String(addedToday + 1));
      }
    } catch {
      // storage unavailable — skip the counter
    }
    const cleanNew = item.phrase.trim().toLowerCase().replace(/[.!?]+$/, '');
    if (!cleanNew) return;
    setPhrases(prev => {
      const existingIdx = prev.findIndex(
        p => p.phrase.trim().toLowerCase().replace(/[.!?]+$/, '') === cleanNew
      );
      if (existingIdx !== -1) {
        return prev.map((p, idx) =>
          idx === existingIdx
            ? {
                ...p,
                nextReviewAt: todayKey,
                status: p.status === 'Mastered' ? 'Learning' : p.status
              }
            : p
        );
      }
      return [{ ...item, nextReviewAt: item.nextReviewAt || todayKey }, ...prev];
    });
  }, []);

  const handleSyncBuiltInPhrases = useCallback(() => {
    setPhrases(prev => {
      const existingIds = new Set(prev.map(p => p.id));
      const existingText = new Set(
        prev.map(p => p.phrase.trim().toLowerCase().replace(/[.!?]+$/, ''))
      );
      const missingBuiltIns = INITIAL_PHRASES.filter(p => {
        const norm = p.phrase.trim().toLowerCase().replace(/[.!?]+$/, '');
        return !existingIds.has(p.id) && !existingText.has(norm);
      });
      return missingBuiltIns.length > 0 ? [...prev, ...missingBuiltIns] : prev;
    });
  }, []);

  const handleEditPhrase = useCallback((phraseId: string, updates: Partial<PhraseItem>) => {
    setPhrases(prev =>
      prev.map(p => (p.id === phraseId ? { ...p, ...updates } : p))
    );
  }, []);

  const handleDeletePhrase = useCallback((phraseId: string) => {
    setPhrases(prev => prev.filter(p => p.id !== phraseId));
  }, []);

  const handleSavePhraseFromChat = useCallback(
    (item: { phrase: string; translation: string; context?: string; example: string }) => {
      const todayKey = getTodayDateKey();
      const normalizedNew = item.phrase.trim().toLowerCase().replace(/[.!?]+$/, '');
      if (!normalizedNew) return;
      setPhrases(prev => {
        const existingIdx = prev.findIndex(
          p => p.phrase.trim().toLowerCase().replace(/[.!?]+$/, '') === normalizedNew
        );
        if (existingIdx !== -1) {
          return prev.map((p, idx) =>
            idx === existingIdx
              ? {
                  ...p,
                  nextReviewAt: todayKey,
                  status: p.status === 'Mastered' ? 'Learning' : p.status
                }
              : p
          );
        }
        const newPhrase: PhraseItem = {
          id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          phrase: item.phrase.trim(),
          translation: item.translation.trim(),
          context: item.context || 'Zapisane bezpośrednio z rozmowy z AI Buddy',
          example: item.example || item.phrase.trim(),
          category: 'Everyday',
          status: 'New',
          correctUses: 0,
          level: buddySettings.cefrLevel,
          nextReviewAt: todayKey
        };
        return [newPhrase, ...prev];
      });
    },
    [buddySettings.cefrLevel]
  );

  const handleSavePhraseFromReport = useCallback(
    (item: { phrase: string; translation: string; example: string }) => {
      const todayKey = getTodayDateKey();
      const cleanNew = item.phrase.trim().toLowerCase().replace(/[.!?]+$/, '');
      if (!cleanNew) return;
      setPhrases(prev => {
        const existingIdx = prev.findIndex(
          p => p.phrase.trim().toLowerCase().replace(/[.!?]+$/, '') === cleanNew
        );
        if (existingIdx !== -1) {
          return prev.map((p, idx) =>
            idx === existingIdx
              ? {
                  ...p,
                  nextReviewAt: todayKey,
                  status: p.status === 'Mastered' ? 'Learning' : p.status
                }
              : p
          );
        }
        const newPhrase: PhraseItem = {
          id: `report-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          phrase: item.phrase.trim(),
          translation: item.translation.trim() || item.phrase.trim(),
          context: 'Zapisane z raportu sesji AI Buddy',
          example: item.example || item.phrase.trim(),
          category: 'Everyday',
          status: 'New',
          correctUses: 0,
          level: buddySettings.cefrLevel,
          nextReviewAt: todayKey
        };
        return [newPhrase, ...prev];
      });
    },
    [buddySettings.cefrLevel]
  );

  const handlePracticePhraseSuccess = useCallback(
    (phraseId: string, englishPhrase: string) => {
      setPhrases(prev =>
        prev.map(p => {
          if (p.id !== phraseId) return p;
          const nextUses = (p.correctUses || 0) + 1;
          const nextStatus: PhraseItem['status'] =
            nextUses >= 5 ? 'Mastered' : nextUses >= 2 ? 'Familiar' : 'Learning';
          const srs = computeNextSrsState(p.srsIntervalDays);
          return {
            ...p,
            correctUses: nextUses,
            status: p.status === 'Mastered' ? 'Mastered' : nextStatus,
            ...srs
          };
        })
      );

      if (buddySettings.memoryEnabled) {
        incrementWordMastery(englishPhrase);
      }
    },
    [buddySettings.memoryEnabled, incrementWordMastery]
  );

  // Automatically sync Gentle Word Recovery PL->EN words to Phrasebook and BuddyMemory
  const handleSyncRecoveredWords = useCallback(
    (
      pairs: Array<{
        polishWord: string;
        englishWord: string;
        contextSentence?: string;
      }>
    ) => {
      if (!buddySettings.wordRecoveryEnabled || !pairs || pairs.length === 0) return;

      if (buddySettings.memoryEnabled) {
        recordRecoveredWords(pairs);
      }

      setPhrases(prev => {
        const next = [...prev];
        const today = getTodayDateKey();
        for (const pair of pairs) {
          const enClean = pair.englishWord.trim();
          const plClean = pair.polishWord.trim();
          if (!enClean || !plClean) continue;

          const existingIdx = next.findIndex(
            p => p.phrase.trim().toLowerCase() === enClean.toLowerCase()
          );
          if (existingIdx >= 0) {
            next[existingIdx] = {
              ...next[existingIdx],
              nextReviewAt: today
            };
          } else {
            const translationText =
              plClean.toLowerCase() === 'polskie słowo'
                ? 'Słowo podpowiedziane przez AI Buddy'
                : plClean;
            next.unshift({
              id: `recovery-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              phrase: enClean,
              translation: translationText,
              context: 'Słowo podpowiedziane automatycznie przez AI Buddy (Chodziło Ci o...)',
              example:
                pair.contextSentence ||
                `I used the word "${enClean}" during my conversation with Buddy.`,
              category: 'Everyday',
              status: 'New',
              correctUses: 0,
              level: buddySettings.cefrLevel,
              nextReviewAt: today
            });
          }
        }
        return next;
      });
    },
    [
      buddySettings.wordRecoveryEnabled,
      buddySettings.memoryEnabled,
      buddySettings.cefrLevel,
      recordRecoveredWords
    ]
  );

  const handleApplyAnalystReport = useCallback(
    (report: BuddyAnalystReport) => {
      if (buddySettings.memoryEnabled) {
        applyAnalystReport(report);
      }
      if (
        buddySettings.wordRecoveryEnabled &&
        report.polish_word_replacements &&
        report.polish_word_replacements.length > 0
      ) {
        handleSyncRecoveredWords(report.polish_word_replacements);
      }
    },
    [
      buddySettings.memoryEnabled,
      buddySettings.wordRecoveryEnabled,
      applyAnalystReport,
      handleSyncRecoveredWords
    ]
  );

  const handleUpdatePhraseStatus = useCallback((phraseId: string, status: PhraseItem['status']) => {
    setPhrases(prev =>
      prev.map(p => {
        if (p.id !== phraseId) return p;
        if (status === 'Mastered') {
          const srs = computeNextSrsState(p.srsIntervalDays);
          return { ...p, status, ...srs };
        }
        return {
          ...p,
          status,
          nextReviewAt: getTodayDateKey()
        };
      })
    );
  }, []);

  const handleAddTopic = useCallback((topic: CustomTopicItem) => {
    setTopics(prev => [topic, ...prev]);
  }, []);

  const handleDeleteTopic = useCallback((topicId: string) => {
    setTopics(prev => prev.filter(t => t.id !== topicId));
  }, []);

  const handleDeleteSession = useCallback((sessionId: string) => {
    setSessions(prev => prev.filter(s => s.id !== sessionId));
    setSelectedSessionId(prev => (prev === sessionId ? null : prev));
  }, []);

  const handleStartScenarioSession = useCallback((scenario: ScenarioItem) => {
    setChatMessages([]);
    setActiveScenario({
      id: scenario.id,
      title: scenario.title,
      description: scenario.description,
      goal: scenario.goal,
      keyPhrases: scenario.keyPhrases,
      mode: 'scenario',
      autoStartGreeting: true
    });
    setActiveTab('buddy');
  }, []);

  const handleStartCustomTopicSession = useCallback((topic: CustomTopicItem) => {
    setChatMessages([]);
    setActiveScenario({
      id: topic.id,
      title: topic.topic,
      description: topic.description,
      goal: topic.questions[0] || topic.description,
      keyPhrases: topic.phrases,
      mode: 'topic',
      autoStartGreeting: true
    });
    setActiveTab('buddy');
  }, []);

  const handleStartMistakeDrill = useCallback((sessionTitle: string, mistakes: SessionMistake[]) => {
    const drillMistakes = mistakes.slice(0, 5).map(m => ({
      original: m.original,
      correction: m.correction,
      explanation: m.explanation
    }));
    setChatMessages([]);
    setActiveScenario({
      id: `drill-${Date.now()}`,
      title: sessionTitle,
      description: 'Targeted speaking drill to practice corrections from your last session report.',
      goal: 'Naturally use the corrected phrases in a friendly follow-up conversation.',
      keyPhrases: drillMistakes.map(m => m.correction).filter(Boolean),
      mode: 'mistake_drill',
      autoStartGreeting: true,
      mistakesToPractice: drillMistakes
    });
    setActiveTab('buddy');
  }, []);

  const handleStartExamSimulation = useCallback((examContext: ActiveScenarioContext) => {
    setChatMessages([]);
    setActiveScenario({
      ...examContext,
      mode: 'exam_simulation',
      autoStartGreeting: true
    });
    setActiveTab('buddy');
  }, []);

  // Pillar 4: Pre-Chat Priming ("Misja 3 Zwrotów w Czacie z AI Buddy")
  const handleStartPreChatPriming = useCallback(
    (customPhrases?: PhraseItem[]) => {
      const selected =
        customPhrases && customPhrases.length > 0
          ? customPhrases.slice(0, 3)
          : selectPreChatPrimingPhrases(phrases, preferences.level, buddyMemory);
      if (selected.length === 0) return;

      const phraseTranslations: Record<string, string> = {};
      for (const item of selected) {
        phraseTranslations[item.phrase] = item.translation;
      }

      setChatMessages([]);
      setActiveScenario({
        id: `srs-priming-${Date.now()}`,
        title:
          preferences.uiLanguage === 'en'
            ? '3-Phrase Speaking Mission (SRS Priming)'
            : '🔥 Misja 3 Zwrotów w Rozmowie (Pre-Chat Priming)',
        description:
          preferences.uiLanguage === 'en'
            ? 'AI Buddy will steer the conversation so you can naturally weave in your 3 target phrases.'
            : 'AI Buddy poprowadzi rozmowę tak, abyś naturalnie wplótł swoje 3 dzisiejsze zwroty z powtórek.',
        goal:
          preferences.uiLanguage === 'en'
            ? 'Use all 3 target phrases naturally in our conversation.'
            : 'Użyj wszystkich 3 celów językowych w naturalnej rozmowie z AI Buddy.',
        keyPhrases: selected.map(p => p.phrase),
        phraseTranslations,
        mode: 'srs_priming',
        autoStartGreeting: true
      });
      setActiveTab('buddy');
    },
    [phrases, preferences.level, preferences.uiLanguage, buddyMemory]
  );

  // Safe JSON backup export: intentionally excludes apiKey and groqApiKey so secrets are never written to exported files
  const handleExportBackup = useCallback(() => {
    const {
      apiKey: _excludedApiKey,
      groqApiKey: _excludedGroqApiKey,
      ...safePreferences
    } = preferences;
    const payload = {
      version: 3,
      exportedAt: new Date().toISOString(),
      buddySettings,
      buddyMemory,
      preferences: safePreferences,
      phrases,
      topics,
      sessions,
      stats
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `speakflow-backup-${getTodayDateKey()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [buddySettings, buddyMemory, preferences, phrases, topics, sessions, stats]);

  // Validated JSON backup import: allowlists known fields and preserves local apiKey / groqApiKey
  const handleImportBackup = useCallback(
    (file: File) => {
      file
        .text()
        .then(rawJson => {
          const parsed = JSON.parse(rawJson);
          if (!parsed || typeof parsed !== 'object') return;
          if (parsed.buddySettings && typeof parsed.buddySettings === 'object') {
            handleUpdateBuddySettings(parsed.buddySettings);
          }
          if (parsed.buddyMemory && typeof parsed.buddyMemory === 'object') {
            replaceMemory(parsed.buddyMemory);
          }
          if (parsed.preferences && typeof parsed.preferences === 'object') {
            const p = parsed.preferences as Partial<UserPreferences>;
            const sanitizedPrefs: Partial<UserPreferences> = {};
            if (typeof p.name === 'string') sanitizedPrefs.name = p.name.slice(0, 60);
            if (typeof p.dailyGoalMinutes === 'number' && p.dailyGoalMinutes >= 5 && p.dailyGoalMinutes <= 180) {
              sanitizedPrefs.dailyGoalMinutes = p.dailyGoalMinutes;
            }
            if (typeof p.darkMode === 'boolean') sanitizedPrefs.darkMode = p.darkMode;
            if (p.uiLanguage === 'pl' || p.uiLanguage === 'en') sanitizedPrefs.uiLanguage = p.uiLanguage;
            if (Array.isArray(p.completedScenarioIds)) {
              sanitizedPrefs.completedScenarioIds = p.completedScenarioIds.filter(
                (id): id is string => typeof id === 'string' && id.length <= 64
              );
            }
            if (typeof p.silenceTimeoutSeconds === 'number') sanitizedPrefs.silenceTimeoutSeconds = p.silenceTimeoutSeconds;
            if (typeof p.speechRate === 'number') sanitizedPrefs.speechRate = p.speechRate;
            if (typeof p.speechPitch === 'number') sanitizedPrefs.speechPitch = p.speechPitch;
            if (typeof p.selectedVoiceURI === 'string' && !p.selectedVoiceURI.startsWith('gemini:')) {
              sanitizedPrefs.selectedVoiceURI = p.selectedVoiceURI;
            }
            if (typeof p.customPrompt === 'string') sanitizedPrefs.customPrompt = p.customPrompt.slice(0, 6000);
            if (typeof p.useCustomPrompt === 'boolean') sanitizedPrefs.useCustomPrompt = p.useCustomPrompt;
            if (typeof p.primaryModel === 'string') sanitizedPrefs.primaryModel = p.primaryModel;
            if (typeof p.fallbackModel === 'string') sanitizedPrefs.fallbackModel = p.fallbackModel;
            if (p.aiProvider === 'auto' || p.aiProvider === 'groq' || p.aiProvider === 'gemini') {
              sanitizedPrefs.aiProvider = p.aiProvider;
            }
            if (typeof p.groqModel === 'string') sanitizedPrefs.groqModel = p.groqModel;
            if (p.personality) sanitizedPrefs.personality = p.personality;
            if (p.examinerLevel) sanitizedPrefs.examinerLevel = p.examinerLevel;
            if (p.examinerThresholds && typeof p.examinerThresholds === 'object') {
              sanitizedPrefs.examinerThresholds = getResolvedExaminerThresholds(p.examinerThresholds);
            }
            if (p.appearance && typeof p.appearance === 'object') {
              sanitizedPrefs.appearance = getResolvedAppearance(p.appearance);
            }
            setPreferences(prev => ({ ...prev, ...sanitizedPrefs }));
          }
          if (Array.isArray(parsed.phrases) && parsed.phrases.length > 0) {
            const validPhrases = parsed.phrases.filter(
              (item: any) => item && typeof item.id === 'string' && typeof item.phrase === 'string'
            );
            if (validPhrases.length > 0) setPhrases(validPhrases);
          }
          if (Array.isArray(parsed.topics) && parsed.topics.length > 0) {
            const validTopics = parsed.topics.filter(
              (t: any) => t && typeof t.id === 'string' && typeof t.topic === 'string'
            );
            if (validTopics.length > 0) setTopics(validTopics);
          }
          if (Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
            const validSessions = parsed.sessions.filter(
              (s: any) => s && typeof s.id === 'string' && typeof s.title === 'string' && Array.isArray(s.messages)
            );
            if (validSessions.length > 0) setSessions(validSessions);
          }
          if (parsed.stats && typeof parsed.stats === 'object') {
            const s = parsed.stats as Partial<DailyStats>;
            setStats(prev => ({
              ...prev,
              streakDays: typeof s.streakDays === 'number' ? Math.max(0, s.streakDays) : prev.streakDays,
              minutesToday: typeof s.minutesToday === 'number' ? Math.max(0, s.minutesToday) : prev.minutesToday,
              conversationsCompleted:
                typeof s.conversationsCompleted === 'number'
                  ? Math.max(0, s.conversationsCompleted)
                  : prev.conversationsCompleted,
              confidenceScore:
                typeof s.confidenceScore === 'number'
                  ? Math.max(0, Math.min(100, s.confidenceScore))
                  : prev.confidenceScore,
              lastActiveDate: typeof s.lastActiveDate === 'string' ? s.lastActiveDate : prev.lastActiveDate
            }));
          }
        })
        .catch(() => {
          // Ignore invalid JSON file
        });
    },
    [handleUpdateBuddySettings, replaceMemory]
  );

  const handleFinishPractice = useCallback((durationMinutes: number = 5) => {
    const todayKey = getTodayDateKey();
    const addedMinutes = Math.max(1, Math.min(60, Math.round(durationMinutes || 5)));
    setStats(prev => {
      const baseMinutes = prev.lastActiveDate === todayKey ? prev.minutesToday : 0;
      return {
        ...prev,
        streakDays: computeNextStreak(prev, todayKey),
        minutesToday: baseMinutes + addedMinutes,
        confidenceScore: prev.confidenceScore > 0 ? Math.min(100, prev.confidenceScore + 2) : 75,
        lastActiveDate: todayKey
      };
    });
  }, []);

  const handleFinishSession = useCallback((newSession: ConversationSession) => {
    const todayKey = getTodayDateKey();
    setSessions(prev => [newSession, ...prev]);
    if (newSession.scenarioId) {
      setPreferences(prev => {
        const existing = prev.completedScenarioIds || [];
        if (existing.includes(newSession.scenarioId!)) return prev;
        return {
          ...prev,
          completedScenarioIds: [...existing, newSession.scenarioId!]
        };
      });
    }
    setStats(prev => {
      const baseMinutes = prev.lastActiveDate === todayKey ? prev.minutesToday : 0;
      return {
        ...prev,
        streakDays: computeNextStreak(prev, todayKey),
        minutesToday: baseMinutes + newSession.durationMinutes,
        conversationsCompleted: prev.conversationsCompleted + 1,
        confidenceScore:
          prev.confidenceScore > 0
            ? Math.round((prev.confidenceScore + newSession.overallScore) / 2)
            : newSession.overallScore,
        lastActiveDate: todayKey
      };
    });
    setChatMessages([]);
    setActiveScenario(null);
    setSelectedSessionId(newSession.id);
    setActiveTab('analytics');
  }, []);

  // Derive live real-world stats (mastered count matches Phrasebook 1:1)
  const effectiveStats = useMemo<DailyStats>(() => {
    const realMastered = phrases.filter(p => p.status === 'Mastered').length;
    const todayKey = getTodayDateKey();
    return {
      ...stats,
      minutesToday: stats.lastActiveDate === todayKey ? stats.minutesToday : 0,
      phrasesMastered: realMastered
    };
  }, [stats, phrases]);

  // SRS Due Today count for active CEFR level (shown on Dashboard & BottomNav)
  const dueTodayCount = useMemo(() => {
    return phrases.filter(
      p => matchesActivePhraseLevel(p, preferences.level) && isPhraseDueToday(p)
    ).length;
  }, [phrases, preferences.level]);

  const existingPhraseKeys = useMemo(
    () => new Set(phrases.map(p => p.phrase.trim().toLowerCase().replace(/[.!?]+$/, ''))),
    [phrases]
  );

  // Deterministic Daily Phrase selected by today's date + active CEFR level (prefers unmastered)
  const dailyPhrase = useMemo<PhraseItem>(() => {
    const levelPool = phrases.filter(p => matchesActivePhraseLevel(p, preferences.level));
    const unmastered = levelPool.filter(p => p.status !== 'Mastered');
    const pool = unmastered.length > 0 ? unmastered : levelPool.length > 0 ? levelPool : INITIAL_PHRASES;

    const todayKey = getTodayDateKey();
    let hash = 0;
    for (let i = 0; i < todayKey.length; i++) {
      hash = (hash * 31 + todayKey.charCodeAt(i)) >>> 0;
    }
    return pool[hash % pool.length] || INITIAL_PHRASES[0];
  }, [phrases, preferences.level]);

  const isDailyPhraseInBook = useMemo(
    () => existingPhraseKeys.has(dailyPhrase.phrase.trim().toLowerCase()),
    [existingPhraseKeys, dailyPhrase]
  );

  // Pillar 5: Espresso 90 Seconds (1-Click 5-phrase continuous-mic voice sprint)
  const handleLaunchEspresso90s = useCallback(() => {
    const selected = selectEspresso90sPhrases(phrases, preferences.level, dailyPhrase, buddyMemory);
    setEspressoSubset(selected);
    setPracticeInitialMode('fast_talk');
    setActiveTab('practice');
  }, [phrases, preferences.level, dailyPhrase, buddyMemory]);

  // Handle Android Home Screen App Shortcuts (?action=espresso | ?action=audiocoach | ?tab=buddy | ?tab=phrasebook)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const actionParam = params.get('action');
    if (actionParam === 'espresso') {
      handleLaunchEspresso90s();
      window.history.replaceState({}, '', window.location.pathname);
    } else if (actionParam === 'audiocoach') {
      setShowDashboardAudioCoach(true);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (
      tabParam &&
      ['dashboard', 'buddy', 'practice', 'scenarios', 'phrasebook', 'custom', 'analytics', 'settings'].includes(
        tabParam
      )
    ) {
      setActiveTab(tabParam);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [handleLaunchEspresso90s]);

  const uiLang = preferences.uiLanguage || 'pl';
  const streakReminder = useMemo(
    () =>
      getStreakReminder({
        streakDays: effectiveStats.streakDays,
        minutesToday: effectiveStats.minutesToday
      }),
    [effectiveStats.streakDays, effectiveStats.minutesToday]
  );

  // One local notification per day when the streak is about to break.
  useEffect(() => {
    if (!remindersEnabled) return;
    const state = getStreakReminder({
      streakDays: effectiveStats.streakDays,
      minutesToday: effectiveStats.minutesToday
    });
    if (!state.atRisk) return;
    const key = `fluent_buddy_streak_notified_${new Date().toISOString().slice(0, 10)}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      return;
    }
    showStreakNotification(effectiveStats.streakDays, preferences.uiLanguage === 'en');
  }, [remindersEnabled, effectiveStats.streakDays, effectiveStats.minutesToday]);


  const lazyFallback = (
    <div className="max-w-4xl mx-auto px-4 py-12 text-center text-xs text-slate-400">
      {translate(uiLang, 'settings.loadingView')}
    </div>
  );

  return (
    <LanguageProvider
      lang={uiLang}
      onChangeLang={nextLang => updatePreferences({ uiLanguage: nextLang })}
    >
      <div className="fb-app-shell min-h-screen bg-[#F7F8FC] dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 font-sans transition-colors antialiased">
        {!isOnline && (
          <div className="sticky top-0 z-50 bg-amber-500 text-slate-950 text-xs font-semibold px-4 py-2 text-center">
            {uiLang === 'en'
              ? 'No internet connection — voice recognition and AI replies need the network.'
              : 'Brak połączenia z internetem — rozpoznawanie mowy i odpowiedzi AI wymagają sieci.'}
          </div>
        )}
        {newWordLimitNotice && (
          <div className="sticky top-0 z-40 bg-indigo-600 text-white text-xs font-semibold px-4 py-2 text-center">
            {uiLang === 'en'
              ? 'You added 8 new phrases today — review them before adding more (4:1 review ratio).'
              : 'Dodałeś dziś 8 nowych fraz — najpierw je powtórz, zanim dodasz kolejne (proporcja powtórki:nowe 4:1).'}
          </div>
        )}
        {!remindersEnabled && streakReminder.atRisk && (
          <div className="sticky top-0 z-40 bg-amber-500 text-slate-950 text-xs font-semibold px-4 py-2 flex items-center justify-center gap-3">
            <span>{uiLang === 'en' ? streakReminder.messageEn : streakReminder.messagePl}</span>
            <button
              type="button"
              onClick={async () => {
                const granted = await requestNotificationPermission();
                setRemindersEnabled(granted);
              }}
              className="px-2 py-1 rounded-lg bg-slate-950/15 hover:bg-slate-950/25 font-bold cursor-pointer"
            >
              {uiLang === 'en' ? 'Enable reminders' : 'Włącz przypomnienia'}
            </button>
          </div>
        )}
        <Header
          preferences={preferences}
          onUpdatePreferences={updatePreferences}
          activeTab={activeTab}
          onTabChange={handleTabChange}
        />

        <main className="w-full">
          {activeTab === 'dashboard' && (
            <DashboardView
              preferences={preferences}
              stats={effectiveStats}
              dailyPhrase={dailyPhrase}
              isDailyPhraseInBook={isDailyPhraseInBook}
              dueTodayCount={dueTodayCount}
              onNavigate={tab => {
                if (tab === 'practice') {
                  setEspressoSubset(null);
                  setPracticeInitialMode('standard');
                }
                setActiveTab(tab);
              }}
              onLaunchFastTalk={() => {
                setEspressoSubset(null);
                setPracticeInitialMode('fast_talk');
                setActiveTab('practice');
              }}
              onStartDailySession={() => setShowDailySession(true)}
              onLaunchEspresso90s={handleLaunchEspresso90s}
              onOpenAudioCoach={() => setShowDashboardAudioCoach(true)}
              onStartPreChatPriming={() => handleStartPreChatPriming()}
              onPracticePhraseSuccess={handlePracticePhraseSuccess}
              onAddPhraseToBook={handleAddPhrase}
            />
          )}

          {activeTab === 'buddy' && (
            <Suspense fallback={lazyFallback}>
            <AiBuddyView
              messages={chatMessages}
              onMessagesChange={setChatMessages}
              onResetChat={() => setChatMessages([])}
              preferences={preferences}
              onUpdatePreferences={updatePreferences}
              buddySettings={buddySettings}
              onUpdateBuddySettings={handleUpdateBuddySettings}
              buddyMemory={buddyMemory}
              activeScenario={activeScenario}
              onClearScenario={() => setActiveScenario(null)}
              onStartPreChatPriming={() => handleStartPreChatPriming()}
              onSavePhraseFromChat={handleSavePhraseFromChat}
              onSyncRecoveredWords={handleSyncRecoveredWords}
              onApplyAnalystReport={handleApplyAnalystReport}
              onFinishSession={handleFinishSession}
            />
            </Suspense>
          )}

          {activeTab === 'practice' && (
            <DailyPracticeView
              preferences={preferences}
              phrases={phrases}
              buddyMemory={buddyMemory}
              initialMode={practiceInitialMode}
              initialFastTalkSubset={espressoSubset || undefined}
              autoStartFastTalkSubset={Boolean(espressoSubset && espressoSubset.length > 0)}
              onUpdatePhraseStatus={handleUpdatePhraseStatus}
              onPracticePhraseSuccess={handlePracticePhraseSuccess}
              onFinishPractice={handleFinishPractice}
            />
          )}

          {activeTab === 'learn' && (
            <Suspense fallback={lazyFallback}>
              <LearningLabView
                preferences={preferences}
                phrases={phrases}
                onPracticePhraseSuccess={handlePracticePhraseSuccess}
                onExit={() => setActiveTab('dashboard')}
              />
            </Suspense>
          )}

          {activeTab === 'drive' && (
            <Suspense fallback={lazyFallback}>
              <DriveModeView
                preferences={preferences}
                phrases={phrases}
                onPracticePhraseSuccess={handlePracticePhraseSuccess}
                onExit={() => setActiveTab('dashboard')}
              />
            </Suspense>
          )}

          {activeTab === 'scenarios' && (
            <Suspense fallback={lazyFallback}>
              <ScenariosView
                scenarios={scenarios}
                preferences={preferences}
                onUpdatePreferences={updatePreferences}
                completedScenarioIds={preferences.completedScenarioIds || []}
                onStartScenarioSession={handleStartScenarioSession}
                onStartExamSimulation={handleStartExamSimulation}
              />
            </Suspense>
          )}

          {activeTab === 'phrasebook' && (
            <PhrasebookView
              phrases={phrases}
              preferences={preferences}
              onUpdatePreferences={updatePreferences}
              onAddPhrase={handleAddPhrase}
              onEditPhrase={handleEditPhrase}
              onDeletePhrase={handleDeletePhrase}
              onUpdatePhraseStatus={handleUpdatePhraseStatus}
              onPracticePhraseSuccess={handlePracticePhraseSuccess}
              onStartPreChatPriming={() => handleStartPreChatPriming()}
              onLaunchFastTalk={() => {
                setEspressoSubset(null);
                setPracticeInitialMode('fast_talk');
                setActiveTab('practice');
              }}
            />
          )}

          {activeTab === 'custom' && (
            <Suspense fallback={lazyFallback}>
              <CustomTopicsView
                topics={topics}
                preferences={preferences}
                onAddTopic={handleAddTopic}
                onDeleteTopic={handleDeleteTopic}
                onStartTopicSession={handleStartCustomTopicSession}
              />
            </Suspense>
          )}

          {activeTab === 'analytics' && (
            <Suspense fallback={lazyFallback}>
              <AnalyticsView
                stats={effectiveStats}
                preferences={preferences}
                sessions={sessions}
                initialSelectedSessionId={selectedSessionId}
                existingPhraseKeys={existingPhraseKeys}
                onDeleteSession={handleDeleteSession}
                onSavePhraseFromReport={handleSavePhraseFromReport}
                onPracticeMistakes={handleStartMistakeDrill}
                onStartConversation={() => setActiveTab('buddy')}
              />
            </Suspense>
          )}

          {activeTab === 'settings' && (
            <Suspense fallback={lazyFallback}>
              <SettingsView
                preferences={preferences}
                onUpdatePreferences={updatePreferences}
                buddySettings={buddySettings}
                onUpdateBuddySettings={handleUpdateBuddySettings}
                onResetBuddySettings={handleResetBuddySettings}
                buddyMemory={buddyMemory}
                onClearBuddyMemory={clearBuddyMemory}
                onAddInterest={addInterest}
                onRemoveInterest={removeInterest}
                onExportBackup={handleExportBackup}
                onImportBackup={handleImportBackup}
                onSyncPhrases={handleSyncBuiltInPhrases}
              />
            </Suspense>
          )}
        </main>

        {/* Pillar 1: Hands-Free Audio Coach Modal launched from Dashboard */}
        <HandsFreeAudioCoachModal
          isOpen={showDashboardAudioCoach}
          phrases={phrases}
          preferences={preferences}
          onPracticePhraseSuccess={handlePracticePhraseSuccess}
          onFinishAudioSession={handleFinishPractice}
          onClose={() => setShowDashboardAudioCoach(false)}
        />

        {/* Launch-time OTA check: shows "vOLD -> vNEW" when a newer release exists */}
        <AppUpdatePrompt />

        <DailySessionPanel
          open={showDailySession}
          dueCount={dueTodayCount}
          onClose={() => setShowDailySession(false)}
          onOpenReview={() => {
            setPracticeInitialMode('standard');
            setActiveTab('practice');
          }}
          onStartFastTalk={() => {
            setEspressoSubset(null);
            setPracticeInitialMode('fast_talk');
            setActiveTab('practice');
            setShowDailySession(false);
          }}
          onOpenConversation={() => {
            setActiveTab('buddy');
            setShowDailySession(false);
          }}
        />

        <BottomNav
          activeTab={activeTab}
          onTabChange={tab => {
            if (tab === 'practice') setEspressoSubset(null);
            handleTabChange(tab);
          }}
          dueTodayCount={dueTodayCount}
          preferences={preferences}
        />
      </div>
    </LanguageProvider>
  );
}
