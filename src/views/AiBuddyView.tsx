import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  Send,
  Sliders,
  Radio,
  Headphones,
  FileText,
  GraduationCap,
  Gauge,
  Loader2,
  Sparkles,
  BookOpen,
  Lightbulb,
  CheckCircle2,
  X,
  Plus,
  Check,
  Compass,
  Square,
  RotateCcw,
  Trash2,
  Languages,
  Clock,
  Zap,
  Flame
} from 'lucide-react';
import {
  UserPreferences,
  ConversationMessage,
  ConversationSession,
  AIPersonality,
  EnglishLevel,
  ExaminerLevel,
  SessionMistake,
  AIProvider
} from '../types';
import type {
  BuddySettings,
  BuddyMemory,
  BuddyAnalystReport,
  CorrectionMode,
  ActiveScenarioContext,
  BuddyHintItem
} from '../types/buddy';
import {
  speakText,
  stopSpeaking,
  createStreamingSpeaker,
  type StreamingSpeaker
} from '../services/aiService';
import {
  streamMessageToBuddy,
  analyzeBuddySessionWithAI,
  fetchBuddyHints,
  translateAndExtractPhrase,
  translateMessageToPolish,
  correctSentence
} from '../services/buddyApi';
import {
  VoiceCaptureSession,
  type CapturedUtterance
} from '../services/voiceCapture';
import { transcribeUtterance, UtteranceRecorder } from '../services/recordingEngine';
import { translateWord, lookupWordSync, normalizeWord } from '../services/wordTranslator';
import { createStreamBatcher } from '../utils/streamThrottle';
import { AudioLevelMeter } from '../components/AudioLevelMeter';
import { extractRecoveredWords } from '../utils/recoveryWords';
import {
  analyzeSessionMessages,
  calculateSpeakingRate,
  detectFluencyMarkers
} from '../services/analysis';
import { EXAMINER_MODIFIERS } from '../services/teachers';
import { AiAvatar } from '../components/AiAvatar';
import { useLanguage } from '../i18n/LanguageContext';
import { getResolvedAppearance } from '../utils/appearance';

interface AiBuddyViewProps {
  messages: ConversationMessage[];
  onMessagesChange: React.Dispatch<React.SetStateAction<ConversationMessage[]>>;
  onResetChat?: () => void;
  preferences: UserPreferences;
  onUpdatePreferences: (prefs: Partial<UserPreferences>) => void;
  buddySettings: BuddySettings;
  onUpdateBuddySettings: (updates: Partial<BuddySettings>) => void;
  buddyMemory: BuddyMemory;
  activeScenario?: ActiveScenarioContext | null;
  onClearScenario?: () => void;
  onSyncRecoveredWords: (
    pairs: Array<{
      polishWord: string;
      englishWord: string;
      contextSentence?: string;
    }>
  ) => void;
  onSavePhraseFromChat?: (item: {
    phrase: string;
    translation: string;
    example: string;
  }) => void;
  onApplyAnalystReport: (report: BuddyAnalystReport) => void;
  onFinishSession?: (session: ConversationSession) => void;
  onStartPreChatPriming?: () => void;
}

export const AiBuddyView: React.FC<AiBuddyViewProps> = ({
  messages,
  onMessagesChange: setMessages,
  onResetChat,
  preferences,
  onUpdatePreferences,
  buddySettings,
  onUpdateBuddySettings,
  buddyMemory,
  activeScenario,
  onClearScenario,
  onSyncRecoveredWords,
  onSavePhraseFromChat,
  onApplyAnalystReport,
  onFinishSession,
  onStartPreChatPriming
}) => {
  const { t, lang } = useLanguage();
  const appearance = getResolvedAppearance(preferences.appearance);
  const [inputText, setInputText] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [voicePhase, setVoicePhase] = useState<'idle' | 'listening' | 'speaking' | 'transcribing'>('idle');
  const [englishVoiceMissing, setEnglishVoiceMissing] = useState(false);

  // Explains a real failure mode: without an English voice the engine falls back
  // to the default (Polish) speaker, so English sentences sound wrong.
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const check = () => {
      const voices = window.speechSynthesis.getVoices() || [];
      const hasEnglish = voices.some(v =>
        String(v.lang || '').toLowerCase().replace('_', '-').startsWith('en')
      );
      const hasKey = Boolean(localStorage.getItem('fluent_buddy_api_key'));
      setEnglishVoiceMissing(!hasEnglish && !hasKey);
    };
    check();
    window.speechSynthesis.addEventListener?.('voiceschanged', check);
    const timer = setTimeout(check, 800);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', check);
      clearTimeout(timer);
    };
  }, []);
  const [micLevel, setMicLevel] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);
  /** Captured audio kept when transcription fails, so the user can resend it. */
  const [pendingUtterance, setPendingUtterance] = useState<CapturedUtterance | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [isHandsFree, setIsHandsFree] = useState(false);

  // Live Hints ("💡 Podpowiedź") state
  const [hints, setHints] = useState<BuddyHintItem[]>([]);
  const [isLoadingHints, setIsLoadingHints] = useState(false);
  const [showHintsPanel, setShowHintsPanel] = useState(false);

  // Tap-to-Select Words & Save to Phrasebook / Reviews per message ID
  const [savingMsgId, setSavingMsgId] = useState<string | null>(null);
  const [savedPhrasesByMsg, setSavedPhrasesByMsg] = useState<
    Record<string, Array<{ phrase: string; translation: string }>>
  >({});
  const [selectedWordsByMsg, setSelectedWordsByMsg] = useState<Record<string, number[]>>({});
  /** Instant translation popover for a tapped word. */
  const [showAllMessages, setShowAllMessages] = useState(false);
  const [autoSavedWords, setAutoSavedWords] = useState<string[]>([]);
  const [correctionsByMsg, setCorrectionsByMsg] = useState<
    Record<string, { corrected: string; why: string }>
  >({});
  const [wordPopover, setWordPopover] = useState<{
    msgId: string;
    word: string;
    translation: string;
    loading: boolean;
    error?: string;
  } | null>(null);

  // Per-message Polish translation cache & toggle
  const [translatingMsgId, setTranslatingMsgId] = useState<string | null>(null);
  const [translationsByMsg, setTranslationsByMsg] = useState<
    Record<string, { text: string; visible: boolean; isError?: boolean }>
  >({});

  // Pillar 2: Inline "Say It Right" Voice Micro-Drill state
  const [activeMicroDrillKey, setActiveMicroDrillKey] = useState<string | null>(null);
  const [microDrillFeedback, setMicroDrillFeedback] = useState<
    Record<string, { passed: boolean; accuracy: number; spoken: string }>
  >({});
  const microDrillRecognitionRef = useRef<any>(null);

  // Pillar 4: Timed Exam Simulator Countdown state
  const [examSecondsLeft, setExamSecondsLeft] = useState<number>(
    activeScenario?.examConfig?.totalSeconds || 240
  );
  const [examTimerPaused, setExamTimerPaused] = useState<boolean>(false);

  useEffect(() => {
    if (activeScenario?.mode === 'exam_simulation' && activeScenario.examConfig) {
      setExamSecondsLeft(activeScenario.examConfig.totalSeconds);
      setExamTimerPaused(false);
    }
  }, [activeScenario]);

  useEffect(() => {
    if (
      activeScenario?.mode !== 'exam_simulation' ||
      examTimerPaused ||
      examSecondsLeft <= 0
    ) {
      return;
    }
    const timer = setInterval(() => {
      setExamSecondsLeft(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [activeScenario?.mode, examTimerPaused, examSecondsLeft]);

  const formatExamCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleStartMicroDrill = async (drillKey: string, targetEnglish: string) => {
    if (activeMicroDrillKey === drillKey) {
      microDrillRecorderRef.current?.stop();
      return;
    }

    microDrillRecorderRef.current?.cancel();
    microDrillRecorderRef.current = null;
    stopBuddySpeech();
    setActiveMicroDrillKey(drillKey);

    const recorder = new UtteranceRecorder();
    microDrillRecorderRef.current = recorder;

    const started = await recorder.start({
      silenceTimeoutMs: 1500,
      onUtterance: async utterance => {
        microDrillRecorderRef.current = null;
        setActiveMicroDrillKey(null);
        try {
          const res = await transcribeUtterance(utterance, {
            apiKey: preferences.apiKey,
            groqApiKey: preferences.groqApiKey
          });
          const spoken = (res.transcript || '').trim();
          if (!spoken) return;
          const targetWords = targetEnglish
            .toLowerCase()
            .replace(/[.,!?;:"'()[\]{}…–—-]/g, ' ')
            .split(/\s+/)
            .filter(Boolean);
          const spokenWords = spoken
            .toLowerCase()
            .replace(/[.,!?;:"'()[\]{}…–—-]/g, ' ')
            .split(/\s+/)
            .filter(Boolean);
          const matched = targetWords.filter(tw => spokenWords.includes(tw)).length;
          const accuracy =
            targetWords.length > 0
              ? Math.min(100, Math.round((matched / targetWords.length) * 100))
              : 0;
          const passed = accuracy >= 70;
          setMicroDrillFeedback(prev => ({
            ...prev,
            [drillKey]: { passed, accuracy, spoken }
          }));
        } catch {
          // leave feedback empty; user can retry
        }
      },
      onError: () => {
        microDrillRecorderRef.current = null;
        setActiveMicroDrillKey(null);
      }
    });

    if (!started) {
      microDrillRecorderRef.current = null;
      setActiveMicroDrillKey(null);
    }
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const sessionStartTimeRef = useRef<number>(Date.now());

  // Pure Web Audio WAV + VAD capture sessions (Hands-Free persistent & Manual single-shot)
  const handsFreeCaptureRef = useRef<VoiceCaptureSession | null>(null);
  const manualCaptureRef = useRef<VoiceCaptureSession | null>(null);
  const microDrillRecorderRef = useRef<UtteranceRecorder | null>(null);

  // Always-fresh refs to eliminate stale closures during voice turns
  const messagesRef = useRef<ConversationMessage[]>(messages);
  const isLoadingRef = useRef<boolean>(isLoading);
  const isSpeakingRef = useRef<boolean>(isSpeaking);
  const isHandsFreeRef = useRef<boolean>(isHandsFree);
  const isTranscribingRef = useRef<boolean>(isTranscribing);
  const apiKeyRef = useRef<string>(preferences.apiKey || '');
  const silenceTimeoutMsRef = useRef<number>(
    Math.round(Math.min(6, Math.max(1, Number(preferences.silenceTimeoutSeconds ?? 3))) * 1000)
  );
  const activeAbortRef = useRef<AbortController | null>(null);
  const streamingSpeakerRef = useRef<StreamingSpeaker | null>(null);
  const autoStartedScenarioKeyRef = useRef<string | null>(null);
  const handleSendRef = useRef<
    (textToSend?: string, speechConfidence?: number, speakingDurationMs?: number, isRetry?: boolean) => Promise<void>
  >(async () => {});

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    isLoadingRef.current = isLoading;
  }, [isLoading]);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  useEffect(() => {
    isHandsFreeRef.current = isHandsFree;
  }, [isHandsFree]);

  useEffect(() => {
    isTranscribingRef.current = isTranscribing;
  }, [isTranscribing]);

  useEffect(() => {
    apiKeyRef.current = preferences.apiKey || '';
  }, [preferences.apiKey]);

  useEffect(() => {
    const clampedSec = Math.min(6, Math.max(1, Number(preferences.silenceTimeoutSeconds ?? 3)));
    silenceTimeoutMsRef.current = Math.round(clampedSec * 1000);
  }, [preferences.silenceTimeoutSeconds]);

  const isTtsEngineBusy = () =>
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    (window.speechSynthesis.speaking || window.speechSynthesis.pending);

  const transcribeAndSendUtterance = async (utterance: CapturedUtterance) => {
    if (isLoadingRef.current || isTranscribingRef.current) {
      if (isHandsFreeRef.current && !isLoadingRef.current && !isSpeakingRef.current) {
        handsFreeCaptureRef.current?.setPaused(false);
      }
      return;
    }

    setMicError(null);
    setMicLevel(0);
    setIsListening(false);
    setIsTranscribing(true);
    isTranscribingRef.current = true;
    setVoicePhase('transcribing');

    try {
      const res = await transcribeUtterance(utterance, {
        apiKey: preferences.apiKey,
        groqApiKey: preferences.groqApiKey,
        timeoutMs: 22000
      });

      setIsTranscribing(false);
      isTranscribingRef.current = false;

      const cleanTranscript = (res.transcript || '').trim();
      if (!cleanTranscript) {
        // Keep the WAV: the Send / Mic button retries it instead of dropping it.
        setPendingUtterance(utterance);
        if (res.error) setMicError(res.error);
        setVoicePhase('idle');
        return;
      }

      setPendingUtterance(null);
      setVoicePhase('idle');
      await handleSendRef.current(
        cleanTranscript,
        utterance.estimatedConfidence ?? 0.92,
        utterance.durationMs
      );
    } catch {
      setIsTranscribing(false);
      isTranscribingRef.current = false;
      setPendingUtterance(utterance);
      setMicError(
        lang === 'en'
          ? 'Could not transcribe audio — tap Send to retry the recording.'
          : 'Nie udało się rozpoznać mowy — dotknij Wyślij, aby ponowić nagranie.'
      );
      setVoicePhase('idle');
    }
  };

  // Clean teardown on unmount
  useEffect(() => {
    return () => {
      if (activeAbortRef.current) activeAbortRef.current.abort();
      if (streamingSpeakerRef.current) streamingSpeakerRef.current.cancel();
      stopSpeaking();
      if (handsFreeCaptureRef.current) {
        handsFreeCaptureRef.current.destroy();
        handsFreeCaptureRef.current = null;
      }
      if (manualCaptureRef.current) {
        manualCaptureRef.current.destroy();
        manualCaptureRef.current = null;
      }
    };
  }, []);

  const stopBuddySpeech = () => {
    if (streamingSpeakerRef.current) {
      streamingSpeakerRef.current.cancel();
      streamingSpeakerRef.current = null;
    } else {
      stopSpeaking();
    }
    setIsSpeaking(false);
    isSpeakingRef.current = false;
  };

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  // Auto-start AI Buddy greeting when launching a Scenario, Custom Topic, or Mistake Drill
  useEffect(() => {
    if (!activeScenario?.autoStartGreeting) {
      autoStartedScenarioKeyRef.current = null;
      return;
    }
    const scenarioKey = `${activeScenario.id}:${activeScenario.mode || 'scenario'}`;
    if (
      messages.length > 0 ||
      isLoadingRef.current ||
      autoStartedScenarioKeyRef.current === scenarioKey
    ) {
      return;
    }

    autoStartedScenarioKeyRef.current = scenarioKey;
    sessionStartTimeRef.current = Date.now();

    const triggerPrompt =
      activeScenario.mode === 'mistake_drill'
        ? `Start our friendly mistake-drill speaking session now. Greet me warmly in 2 short sentences and ask one natural question that invites me to use the first corrected phrase from our drill list.`
        : `Start the "${activeScenario.title}" roleplay/conversation right now in character. Greet me warmly in 2 short natural sentences and ask your opening question.`;

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const streamMsgId = `model-init-${Date.now()}`;

    setMessages([
      {
        id: streamMsgId,
        role: 'model',
        content: '',
        timestamp: nowTime,
        isStreaming: true
      }
    ]);
    setIsLoading(true);
    isLoadingRef.current = true;

    const abortController = new AbortController();
    activeAbortRef.current = abortController;

    const speaker = createStreamingSpeaker({
      accent: preferences.accent,
      rate: preferences.speechRate || 0.95,
      voiceURI: preferences.selectedVoiceURI,
      pitch: preferences.speechPitch ?? 1.0,
      onStart: () => {
        setIsSpeaking(true);
        isSpeakingRef.current = true;
      },
      onAllEnd: () => {
        setIsSpeaking(false);
        isSpeakingRef.current = false;
        if (streamingSpeakerRef.current === speaker) {
          streamingSpeakerRef.current = null;
        }
      }
    });
    streamingSpeakerRef.current = speaker;

    let streamedSoFar = '';
    // Coalesce SSE deltas: full re-render per token is the main source of jank.
    const streamBatcher = createStreamBatcher(fullText => {
      setMessages(prev =>
        prev.map(m => (m.id === streamMsgId ? { ...m, content: fullText, isStreaming: true } : m))
      );
    });
    streamMessageToBuddy(
      {
        message: triggerPrompt,
        history: [],
        settings: buddySettings,
        memory: buddySettings.memoryEnabled ? buddyMemory : undefined,
        scenarioContext: activeScenario,
        personality: preferences.personality,
        customPrompt: preferences.customPrompt || '',
        useCustomPrompt: !!preferences.useCustomPrompt,
        apiKey: preferences.apiKey,
        primaryModel: preferences.primaryModel || 'gemini-4-hydrogen',
        fallbackModel: preferences.fallbackModel || 'gemini-3.1-flash-lite'
      },
      {
        signal: abortController.signal,
        timeoutMs: 18000,
        onChunk: (delta, fullText) => {
          streamedSoFar = fullText;
          speaker.pushDelta(delta);
          streamBatcher.push(fullText);
        }
      }
    )
      .then(response => {
        const finalText = response.reply || streamedSoFar;
        streamBatcher.cancel();
        void autoSaveRecoveredWords(finalText, triggerPrompt);
        setMessages(prev =>
          prev.map(m =>
            m.id === streamMsgId
              ? {
                  ...m,
                  content: finalText,
                  isStreaming: false,
                  usedModel: response.usedModel
                }
              : m
          )
        );
        // Flush remaining text to TTS BEFORE unlocking isLoading so isSpeaking is already true (zero race window)
        speaker.finish();
        setIsLoading(false);
        isLoadingRef.current = false;
        activeAbortRef.current = null;
      })
      .catch(err => {
        streamBatcher.cancel();
        setIsLoading(false);
        isLoadingRef.current = false;
        activeAbortRef.current = null;
        speaker.cancel();
        setIsSpeaking(false);
        isSpeakingRef.current = false;
        if (abortController.signal.aborted && err?.name === 'AbortError') {
          setMessages(prev => prev.filter(m => m.id !== streamMsgId));
          return;
        }
        setMessages(prev =>
          prev.map(m =>
            m.id === streamMsgId
              ? {
                  ...m,
                  content:
                    lang === 'en'
                      ? `Could not start the opening line: ${err?.message || 'Connection error.'}`
                      : `Nie udało się rozpocząć rozmowy: ${err?.message || 'Błąd połączenia z AI Buddy.'}`,
                  isStreaming: false,
                  isError: true
                }
              : m
          )
        );
      });
  }, [activeScenario]);

  // Compute which keyPhrases from activeScenario have been used by the learner
  const completedScenarioPhrases = useMemo(() => {
    if (!activeScenario || !activeScenario.keyPhrases?.length) return new Set<string>();
    const userCombined = messages
      .filter(m => m.role === 'user')
      .map(m => m.content.toLowerCase())
      .join(' ');

    const completed = new Set<string>();
    for (const kp of activeScenario.keyPhrases) {
      const cleanStem = kp
        .toLowerCase()
        .replace(/\.{2,}|[.,!?;:"]/g, '')
        .trim();
      if (cleanStem && userCombined.includes(cleanStem)) {
        completed.add(kp);
      }
    }
    return completed;
  }, [activeScenario, messages]);

  // 1. Hands-Free persistent pure audio stream lifecycle (16 kHz WAV + Web Audio VAD, zero en-US browser STT)
  useEffect(() => {
    if (!isHandsFree) {
      if (handsFreeCaptureRef.current) {
        handsFreeCaptureRef.current.destroy();
        handsFreeCaptureRef.current = null;
      }
      if (!manualCaptureRef.current && !isTranscribingRef.current) {
        setIsListening(false);
        setMicLevel(0);
        setVoicePhase('idle');
      }
      return;
    }

    // Close any manual recording before starting Hands-Free
    if (manualCaptureRef.current) {
      manualCaptureRef.current.destroy();
      manualCaptureRef.current = null;
    }

    let cancelled = false;
    setMicError(null);

    const session = new VoiceCaptureSession({
      getSilenceTimeoutMs: () => silenceTimeoutMsRef.current,
      isPaused: () =>
        isLoadingRef.current ||
        isSpeakingRef.current ||
        isTranscribingRef.current ||
        isTtsEngineBusy(),
      onPhaseChange: phase => {
        if (cancelled || isTranscribingRef.current) return;
        setVoicePhase(phase);
        setIsListening(phase === 'listening' || phase === 'speaking');
      },
      onLevel: level => {
        if (!cancelled) setMicLevel(level);
      },
      onUtteranceReady: utterance => {
        if (cancelled) return;
        session.setPaused(true);
        void transcribeAndSendUtterance(utterance);
      },
      onError: (_code, message) => {
        if (cancelled) return;
        setMicError(message);
        setIsHandsFree(false);
        setIsListening(false);
        setVoicePhase('idle');
      }
    });

    handsFreeCaptureRef.current = session;

    void (async () => {
      const ok = await session.start();
      if (!ok || cancelled) {
        session.destroy();
        if (handsFreeCaptureRef.current === session) {
          handsFreeCaptureRef.current = null;
        }
        return;
      }
      if (
        isLoadingRef.current ||
        isSpeakingRef.current ||
        isTranscribingRef.current ||
        isTtsEngineBusy()
      ) {
        session.setPaused(true);
      }
    })();

    return () => {
      cancelled = true;
      session.destroy();
      if (handsFreeCaptureRef.current === session) {
        handsFreeCaptureRef.current = null;
      }
    };
  }, [isHandsFree]);

  // 2. Hands-Free TTS/loading/transcribing pause & 550ms acoustic echo-guard sync
  useEffect(() => {
    const session = handsFreeCaptureRef.current;
    if (!isHandsFree || !session) return;

    if (isLoading || isSpeaking || isTranscribing) {
      session.setPaused(true);
      setIsListening(false);
      setMicLevel(0);
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const resumeAfterEchoGuard = () => {
      if (
        cancelled ||
        !isHandsFreeRef.current ||
        isLoadingRef.current ||
        isSpeakingRef.current ||
        isTranscribingRef.current
      ) {
        return;
      }
      if (isTtsEngineBusy()) {
        pollTimer = setTimeout(resumeAfterEchoGuard, 220);
        return;
      }
      handsFreeCaptureRef.current?.setPaused(false);
    };

    // 550ms acoustic echo guard after Buddy stops speaking so speaker reverb isn't picked up
    pollTimer = setTimeout(resumeAfterEchoGuard, 550);

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [isHandsFree, isLoading, isSpeaking, isTranscribing]);

  // 3. Manual Mic Button (pure 16 kHz WAV + VAD auto-stop OR click again to send immediately)
  const startManualListening = async () => {
    if (isTranscribingRef.current) return;

    // A previous capture failed to transcribe — resend it instead of asking the
    // user to repeat themselves.
    if (pendingUtterance && !manualCaptureRef.current && !isHandsFree) {
      const retry = pendingUtterance;
      setPendingUtterance(null);
      void transcribeAndSendUtterance(retry);
      return;
    }

    // If Hands-Free is currently capturing speech, clicking mic immediately flushes & sends it
    if (isHandsFree && handsFreeCaptureRef.current) {
      if (voicePhase === 'speaking') {
        handsFreeCaptureRef.current.flushCurrentUtterance();
      }
      return;
    }

    // If already recording manually, clicking mic immediately finishes, transcribes, and sends
    if (manualCaptureRef.current) {
      const activeSession = manualCaptureRef.current;
      manualCaptureRef.current = null;
      const flushed = activeSession.flushCurrentUtterance();
      activeSession.destroy();
      setIsListening(false);
      setMicLevel(0);
      if (!flushed) {
        setVoicePhase('idle');
      }
      return;
    }

    stopBuddySpeech();
    setMicError(null);

    const session = new VoiceCaptureSession({
      getSilenceTimeoutMs: () => silenceTimeoutMsRef.current,
      onPhaseChange: phase => {
        if (isTranscribingRef.current) return;
        setVoicePhase(phase);
        setIsListening(phase === 'listening' || phase === 'speaking');
      },
      onLevel: level => setMicLevel(level),
      onUtteranceReady: utterance => {
        if (manualCaptureRef.current === session) {
          manualCaptureRef.current = null;
        }
        session.destroy();
        void transcribeAndSendUtterance(utterance);
      },
      onError: (_code, message) => {
        if (manualCaptureRef.current === session) {
          manualCaptureRef.current = null;
        }
        session.destroy();
        setMicError(message);
        setIsListening(false);
        setVoicePhase('idle');
      }
    });

    manualCaptureRef.current = session;
    const started = await session.start();
    if (!started) {
      if (manualCaptureRef.current === session) {
        manualCaptureRef.current = null;
      }
      session.destroy();
    }
  };

  const handleRequestHints = async () => {
    setShowHintsPanel(true);
    setIsLoadingHints(true);
    try {
      const generatedHints = await fetchBuddyHints({
        history: messages.map(m => ({ role: m.role, text: m.content })),
        cefrLevel: buddySettings.cefrLevel,
        scenarioContext: activeScenario || undefined,
        apiKey: preferences.apiKey,
        primaryModel: preferences.primaryModel || 'gemini-4-hydrogen',
        fallbackModel: preferences.fallbackModel || 'gemini-3.1-flash-lite'
      });
      setHints(generatedHints);
    } finally {
      setIsLoadingHints(false);
    }
  };

  const stripEdgePunctuation = (raw: string) =>
    raw.replace(/^[.,!?;:"'()[\]{}…–—-]+|[.,!?;:"'()[\]{}…–—-]+$/g, '').trim();

  const handleWordTranslate = async (msg: ConversationMessage, token: string) => {
    const word = token.replace(/[^\p{L}'’-]/gu, '').trim();
    if (!word) return;

    const local = lookupWordSync(word);
    setWordPopover({
      msgId: msg.id,
      word,
      translation: local || '',
      loading: !local
    });
    if (local) return;

    const res = await translateWord(word, msg.content, {
      apiKey: preferences.apiKey,
      groqApiKey: preferences.groqApiKey
    });
    setWordPopover(prev =>
      prev && normalizeWord(prev.word) === res.word
        ? { ...prev, translation: res.translation, loading: false, error: res.error }
        : prev
    );
  };

  const handleToggleWordSelect = (msgId: string, tokenIndex: number) => {
    setSelectedWordsByMsg(prev => {
      const current = prev[msgId] || [];
      const exists = current.includes(tokenIndex);
      const next = exists
        ? current.filter(i => i !== tokenIndex)
        : [...current, tokenIndex].sort((a, b) => a - b);
      if (next.length === 0) {
        const copy = { ...prev };
        delete copy[msgId];
        return copy;
      }
      return { ...prev, [msgId]: next };
    });
  };

  const handleClearWordSelect = (msgId: string) => {
    setSelectedWordsByMsg(prev => {
      if (!prev[msgId]) return prev;
      const copy = { ...prev };
      delete copy[msgId];
      return copy;
    });
  };

  const handleSavePhraseFromBubble = async (msg: ConversationMessage, explicitText?: string) => {
    if (savingMsgId) return;
    setSavingMsgId(msg.id);

    // Priority: explicitly tapped words -> browser highlighted text -> AI extracts best expression
    const selection = window.getSelection()?.toString().trim() || '';
    const selectedFromBrowser =
      selection && msg.content.toLowerCase().includes(selection.toLowerCase())
        ? stripEdgePunctuation(selection)
        : '';
    const finalSelected = stripEdgePunctuation(explicitText || selectedFromBrowser);

    try {
      const result = await translateAndExtractPhrase({
        selectedText: finalSelected || undefined,
        fullMessage: msg.content,
        cefrLevel: buddySettings.cefrLevel,
        apiKey: preferences.apiKey,
        primaryModel: preferences.primaryModel || 'gemini-4-hydrogen',
        fallbackModel: preferences.fallbackModel || 'gemini-3.1-flash-lite'
      });

      setSavedPhrasesByMsg(prev => {
        const list = prev[msg.id] || [];
        const dup = list.some(
          item => item.phrase.toLowerCase() === result.phrase.toLowerCase()
        );
        if (dup) return prev;
        return {
          ...prev,
          [msg.id]: [
            ...list,
            { phrase: result.phrase, translation: result.translation }
          ]
        };
      });

      handleClearWordSelect(msg.id);

      if (onSavePhraseFromChat) {
        onSavePhraseFromChat(result);
      }
    } finally {
      setSavingMsgId(null);
    }
  };

  const handleTranslateMessage = async (msg: ConversationMessage) => {
    const existing = translationsByMsg[msg.id];
    if (existing && !existing.isError) {
      setTranslationsByMsg(prev => ({
        ...prev,
        [msg.id]: { ...existing, visible: !existing.visible }
      }));
      return;
    }

    if (translatingMsgId === msg.id) return;
    setTranslatingMsgId(msg.id);

    try {
      const translated = await translateMessageToPolish({
        text: msg.content,
        apiKey: preferences.apiKey,
        primaryModel: preferences.primaryModel || 'gemini-4-hydrogen',
        fallbackModel: preferences.fallbackModel || 'gemini-3.1-flash-lite'
      });
      setTranslationsByMsg(prev => ({
        ...prev,
        [msg.id]: { text: translated, visible: true, isError: false }
      }));
    } catch (err: any) {
      setTranslationsByMsg(prev => ({
        ...prev,
        [msg.id]: {
          text:
            err?.message ||
            (lang === 'en'
              ? 'Could not translate this message.'
              : 'Nie udało się przetłumaczyć wypowiedzi.'),
          visible: true,
          isError: true
        }
      }));
    } finally {
      setTranslatingMsgId(null);
    }
  };

  const handleCancelGeneration = () => {
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    stopBuddySpeech();
    setIsLoading(false);
    isLoadingRef.current = false;
  };

  const handleRetryMessage = (errorMsgId: string, retryText: string) => {
    if (isLoadingRef.current || !retryText.trim()) return;
    // Remove the failed error bubble before retrying
    setMessages(prev => prev.filter(m => m.id !== errorMsgId));
    handleSendMessage(retryText, undefined, undefined, true);
  };

  /** Extracts "Did you mean “receipt”?" targets and stores them as SRS cards. */
  const autoSaveRecoveredWords = useCallback(
    async (replyText: string, userText: string) => {
      if (!buddySettings.wordRecoveryEnabled || !onSavePhraseFromChat) return;

      const found = extractRecoveredWords(replyText);
      if (found.length === 0) return;

      const added: string[] = [];
      for (const word of found.slice(0, 3)) {
        const local = lookupWordSync(word);
        const translation = local || (await translateWord(word, userText, {
          apiKey: preferences.apiKey,
          groqApiKey: preferences.groqApiKey
        })).translation;
        if (!translation) continue;
        onSavePhraseFromChat({
          phrase: word,
          translation,
          example: userText.slice(0, 160)
        });
        added.push(word);
      }

      if (added.length > 0) {
        setAutoSavedWords(added);
        setTimeout(() => setAutoSavedWords([]), 6000);
      }
    },
    [
      buddySettings.wordRecoveryEnabled,
      onSavePhraseFromChat,
      preferences.apiKey,
      preferences.groqApiKey
    ]
  );

  const handleSendMessage = async (
    textToSend?: string,
    speechConfidence?: number,
    speakingDurationMs?: number,
    isRetry: boolean = false
  ) => {
    if (isLoadingRef.current) return;

    const text = (textToSend ?? inputText).trim();
    if (!text) return;

    stopBuddySpeech();
    setShowHintsPanel(false);

    // Build clean rolling history (last 10 non-error messages) from always-fresh ref
    const baseMessages = messagesRef.current.filter(
      m => !m.isError && !m.isStreaming && !m.content.startsWith('Error:')
    );
    // If retrying, exclude the trailing identical user message so we don't duplicate it in history
    const historySource =
      isRetry && baseMessages.length > 0 && baseMessages[baseMessages.length - 1].role === 'user'
        ? baseMessages.slice(0, -1)
        : baseMessages;

    const historyForBuddy = historySource.slice(-10).map(m => ({
      role: m.role,
      text: m.content
    }));

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const streamMsgId = `model-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (!isRetry) {
      const isSpoken = typeof speakingDurationMs === 'number' && speakingDurationMs > 0;
      const wpm = isSpoken ? calculateSpeakingRate(text, speakingDurationMs) : undefined;
      const fluencyMarkers = detectFluencyMarkers(text);

      const userMsg: ConversationMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        content: text,
        timestamp: nowTime,
        speechConfidence: isSpoken ? (speechConfidence ?? 0.92) : undefined,
        speakingDurationMs: isSpoken ? speakingDurationMs : undefined,
        wpm,
        fluencyMarkers
      };

      if (buddySettings.correctionMode !== 'off' && text.split(/\s+/).filter(Boolean).length >= 3) {
        const targetId = userMsg.id;
        void correctSentence({
          text,
          apiKey: preferences.apiKey,
          groqApiKey: preferences.groqApiKey,
          primaryModel: preferences.primaryModel,
          fallbackModel: preferences.fallbackModel
        }).then(result => {
          const corrected = (result.corrected || '').trim();
          if (!corrected) return;
          const normalize = (v: string) => v.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
          if (normalize(corrected) === normalize(text)) return;
          setCorrectionsByMsg(prev => ({ ...prev, [targetId]: { corrected, why: result.why } }));
        });
      }

      setMessages(prev => [
        ...prev,
        userMsg,
        {
          id: streamMsgId,
          role: 'model',
          content: '',
          timestamp: nowTime,
          isStreaming: true
        }
      ]);
      if (!textToSend) setInputText('');
    } else {
      setMessages(prev => [
        ...prev,
        {
          id: streamMsgId,
          role: 'model',
          content: '',
          timestamp: nowTime,
          isStreaming: true
        }
      ]);
    }

    setIsLoading(true);
    isLoadingRef.current = true;

    const abortController = new AbortController();
    activeAbortRef.current = abortController;

    // Sentence-by-sentence streaming TTS queue: starts speaking as soon as sentence #1 completes!
    const speaker = createStreamingSpeaker({
      accent: preferences.accent,
      rate: preferences.speechRate || 0.95,
      voiceURI: preferences.selectedVoiceURI,
      pitch: preferences.speechPitch ?? 1.0,
      onStart: () => {
        setIsSpeaking(true);
        isSpeakingRef.current = true;
      },
      onAllEnd: () => {
        setIsSpeaking(false);
        isSpeakingRef.current = false;
        if (streamingSpeakerRef.current === speaker) {
          streamingSpeakerRef.current = null;
        }
      }
    });
    streamingSpeakerRef.current = speaker;

    let streamedSoFar = '';
    const streamBatcher = createStreamBatcher(fullText => {
      setMessages(prev =>
        prev.map(m => (m.id === streamMsgId ? { ...m, content: fullText, isStreaming: true } : m))
      );
    });

    try {
      const response = await streamMessageToBuddy(
        {
          message: text,
          history: historyForBuddy,
          settings: buddySettings,
          memory: buddySettings.memoryEnabled ? buddyMemory : undefined,
          scenarioContext: activeScenario || undefined,
          personality: preferences.personality,
          customPrompt: preferences.customPrompt || '',
          useCustomPrompt: !!preferences.useCustomPrompt,
          apiKey: preferences.apiKey,
          primaryModel: preferences.primaryModel || 'gemini-4-hydrogen',
          fallbackModel: preferences.fallbackModel || 'gemini-3.1-flash-lite'
        },
        {
          signal: abortController.signal,
          timeoutMs: 18000,
          onChunk: (delta, fullText) => {
            streamedSoFar = fullText;
            speaker.pushDelta(delta);
            streamBatcher.push(fullText);
          }
        }
      );

      const recoveredWords =
        buddySettings.wordRecoveryEnabled && Array.isArray(response.recoveredWords)
          ? response.recoveredWords
          : [];

      if (recoveredWords.length > 0) {
        onSyncRecoveredWords(recoveredWords);
      }

      const finalText = response.reply || streamedSoFar;
      streamBatcher.cancel();
      void autoSaveRecoveredWords(finalText, text);
      setMessages(prev =>
        prev.map(m =>
          m.id === streamMsgId
            ? {
                ...m,
                content: finalText,
                isStreaming: false,
                usedModel: response.usedModel,
                recoveredWords: recoveredWords.length > 0 ? recoveredWords : undefined
              }
            : m
        )
      );

      // Flush any trailing sentence fragment to TTS BEFORE clearing isLoading so Hands-Free never opens mid-speech
      speaker.finish();

      setIsLoading(false);
      isLoadingRef.current = false;
      activeAbortRef.current = null;
    } catch (err: any) {
      streamBatcher.cancel();
      setIsLoading(false);
      isLoadingRef.current = false;
      activeAbortRef.current = null;

      if (abortController.signal.aborted && err?.name === 'AbortError') {
        speaker.cancel();
        if (streamedSoFar.trim()) {
          setMessages(prev =>
            prev.map(m =>
              m.id === streamMsgId ? { ...m, content: streamedSoFar.trim(), isStreaming: false } : m
            )
          );
        } else {
          setMessages(prev => prev.filter(m => m.id !== streamMsgId));
        }
        return;
      }

      speaker.cancel();
      setIsSpeaking(false);
      isSpeakingRef.current = false;

      setMessages(prev =>
        prev.map(m =>
          m.id === streamMsgId
            ? {
                ...m,
                content: `Nie udało się uzyskać odpowiedzi: ${err?.message || 'Błąd połączenia z AI Buddy.'}`,
                isStreaming: false,
                isError: true,
                retryText: text
              }
            : m
        )
      );
    }
  };

  handleSendRef.current = handleSendMessage;

  const handleCompleteAndReport = async () => {
    setIsGeneratingReport(true);
    const examinerLevel = preferences.examinerLevel || 'medium';

    let analystReport: BuddyAnalystReport | undefined = undefined;
    let aiMistakes: SessionMistake[] = [];

    // Only call the asynchronous post-session Gemini Language Analyst if analysisEnabled === true
    if (buddySettings.analysisEnabled) {
      const report = await analyzeBuddySessionWithAI({
        messages: messages.map(m => ({ role: m.role, text: m.content })),
        settings: buddySettings,
        examinerLevel,
        apiKey: preferences.apiKey,
        primaryModel: preferences.primaryModel || 'gemini-4-hydrogen',
        fallbackModel: preferences.fallbackModel || 'gemini-3.1-flash-lite'
      });

      if (report) {
        analystReport = report;
        onApplyAnalystReport(report);
        aiMistakes = (report.recurring_mistakes || []).map((m, idx) => ({
          id: `buddy-analyst-${Date.now()}-${idx}`,
          original: m.original,
          correction: m.correction,
          category: m.category,
          explanation: m.explanation
        }));
      }
    }

    const analyzed = analyzeSessionMessages(messages, examinerLevel, aiMistakes);
    const durationMinutes = Math.max(
      1,
      Math.round((Date.now() - sessionStartTimeRef.current) / 60000)
    );

    const newSession: ConversationSession = {
      id: `sess-${Date.now()}`,
      scenarioId: activeScenario?.mode === 'scenario' ? activeScenario.id : undefined,
      title: activeScenario
        ? `${activeScenario.title} (${buddySettings.cefrLevel})`
        : lang === 'en'
        ? `Buddy Session (${buddySettings.cefrLevel} · ${buddySettings.correctionMode.toUpperCase()})`
        : `Sesja z Buddy (${buddySettings.cefrLevel} · ${buddySettings.correctionMode.toUpperCase()})`,
      category: preferences.personality === 'business' ? 'Business' : 'Conversation',
      date: new Date().toLocaleString([], {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      }),
      durationMinutes,
      examinerLevel,
      messages,
      mistakes: analyzed.mistakes,
      avgWpm: analyzed.avgWpm,
      avgConfidence: analyzed.avgConfidence,
      fluencyMarkersDetected: analyzed.fluencyMarkersDetected,
      overallScore: analyzed.overallScore,
      summary: analystReport?.summary || analyzed.summary,
      analystReport
    };

    setIsGeneratingReport(false);
    if (onFinishSession) {
      onFinishSession(newSession);
    }
  };

  const personalities: Array<{ id: AIPersonality; label: string; desc: string }> = [
    { id: 'friendly', label: 'Friendly Buddy', desc: 'Casual everyday conversationalist' },
    { id: 'native', label: 'Native Speaker', desc: 'Natural idioms & slang' },
    { id: 'patient', label: 'Patient Teacher', desc: 'Encouraging & supportive' },
    { id: 'business', label: 'Business Partner', desc: 'Professional workplace English' },
    { id: 'travel', label: 'Travel Companion', desc: 'Airport, hotel & restaurant' },
    { id: 'funny', label: 'Funny Friend', desc: 'Humor & light banter' },
  ];

  const userMessagesCount = messages.filter(m => m.role === 'user').length;
  const silenceSeconds = Math.min(
    6,
    Math.max(1, Math.round((preferences.silenceTimeoutSeconds ?? 3) * 10) / 10)
  );
  const formatSilenceSec = (val: number) =>
    lang === 'en' ? `${val.toFixed(1)}s` : `${val.toFixed(1).replace('.', ',')} s`;

  const handleSilenceChange = (rawVal: string) => {
    const parsed = Math.round(parseFloat(rawVal) * 10) / 10;
    if (!Number.isNaN(parsed)) {
      const clamped = Math.min(6, Math.max(1, parsed));
      onUpdatePreferences({ silenceTimeoutSeconds: clamped });
    }
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-8.2rem)] max-w-4xl mx-auto px-3 sm:px-6 pt-2 pb-2">
      {/* Top Bar Config Bar: Single horizontal line without wrapping */}
      <div className="flex items-center justify-between gap-1.5 py-2 px-2.5 mb-2 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm rounded-2xl border border-slate-200 dark:border-slate-800 shrink-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setIsHandsFree(!isHandsFree)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-all shadow-xs whitespace-nowrap shrink-0 cursor-pointer ${
              isHandsFree
                ? 'bg-teal-500 text-white animate-pulse'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
            }`}
            title="Talk with Buddy (Hands-Free Live Mode)"
          >
            <Radio className="w-3.5 h-3.5 shrink-0" />
            <span>{isHandsFree ? t('buddy.liveOn') : t('buddy.handsFree')}</span>
          </button>

          {/* Direct Examiner Level Quick Selector in the same line */}
          <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl shrink-0">
            <GraduationCap className="w-3.5 h-3.5 text-indigo-600 ml-1.5 mr-0.5 shrink-0" />
            {(['low', 'medium', 'high'] as ExaminerLevel[]).map(lvl => (
              <button
                key={lvl}
                onClick={() => onUpdatePreferences({ examinerLevel: lvl })}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase transition-all whitespace-nowrap cursor-pointer ${
                  (preferences.examinerLevel || 'medium') === lvl
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                title={EXAMINER_MODIFIERS[lvl].description}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Pillar 4: Quick Launch 3-Phrase Pre-Chat Priming Mission */}
          {appearance.enablePillar4PreChatPriming && !activeScenario && onStartPreChatPriming && (
            <button
              type="button"
              onClick={onStartPreChatPriming}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 text-white hover:opacity-95 text-[11px] font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
              title={
                lang === 'en'
                  ? 'Pillar 4: Start 3-Phrase Mission — AI Buddy steers the chat so you use 3 due phrases'
                  : 'Filar 4: Rozpocznij Misję 3 Zwrotów — AI Buddy tak poprowadzi rozmowę, byś użył 3 dzisiejszych zwrotów'
              }
            >
              <Flame className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'en' ? '🔥 3-Phrase Mission' : '🔥 Misja 3 Zwrotów'}</span>
            </button>
          )}

          {/* Live Hint Button */}
          <button
            type="button"
            onClick={handleRequestHints}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/70 hover:bg-amber-100 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Lightbulb className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>{t('buddy.hint')}</span>
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                handleCancelGeneration();
                autoStartedScenarioKeyRef.current = null;
                setInputText('');
                setShowHintsPanel(false);
                sessionStartTimeRef.current = Date.now();
                if (onResetChat) {
                  onResetChat();
                } else {
                  setMessages([]);
                }
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/60 text-slate-600 dark:text-slate-300 hover:text-rose-600 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{t('buddy.newChat')}</span>
            </button>
          )}

          {userMessagesCount > 0 && (
            <button
              onClick={handleCompleteAndReport}
              disabled={isGeneratingReport}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[11px] font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isGeneratingReport ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span className="hidden sm:inline">{t('buddy.analyzing')}</span>
                </>
              ) : (
                <>
                  <FileText className="w-3.5 h-3.5" />
                  <span>{t('buddy.report')}</span>
                </>
              )}
            </button>
          )}

          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`w-8 h-8 sm:w-auto sm:px-3 sm:py-1.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-medium transition-colors shrink-0 cursor-pointer ${
              showSettings
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200'
            }`}
            title={t('buddy.configure')}
          >
            <Sliders className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">{t('buddy.configure')}</span>
          </button>
        </div>
      </div>

      {/* Live Silence Timeout Slider when Hands-Free is active */}
      {isHandsFree && (
        <div className="flex flex-wrap items-center gap-3 px-3 py-2 mb-2 rounded-2xl bg-teal-50/90 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/70 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-teal-800 dark:text-teal-200 whitespace-nowrap">
            <Radio className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            <span>
              {lang === 'en' ? 'Silence timeout:' : 'Cisza przed odpowiedzią:'}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-teal-600 text-white text-[11px] font-bold tabular-nums">
              {formatSilenceSec(silenceSeconds)}
            </span>
          </div>
          <div className="flex-1 min-w-[150px] flex items-center gap-2">
            <span className="text-[10px] font-semibold text-teal-700/80 dark:text-teal-300/80 tabular-nums">
              1s
            </span>
            <input
              type="range"
              min={1}
              max={6}
              step={0.2}
              value={silenceSeconds}
              onChange={e => handleSilenceChange(e.target.value)}
              aria-label={lang === 'en' ? 'Silence timeout in seconds' : 'Czas ciszy w sekundach'}
              className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-teal-200 dark:bg-teal-900 accent-teal-600"
            />
            <span className="text-[10px] font-semibold text-teal-700/80 dark:text-teal-300/80 tabular-nums">
              6s
            </span>
          </div>
        </div>
      )}

      {/* Active Scenario / Topic / Mistake Drill / Timed Exam Bar */}
      {activeScenario && appearance.showScenarioChallengeBar && (
        <div
          className={`rounded-2xl p-2.5 mb-2 shrink-0 space-y-1.5 border ${
            activeScenario.mode === 'mistake_drill'
              ? 'bg-amber-50/90 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-800/70'
              : activeScenario.mode === 'exam_simulation'
              ? 'bg-teal-50/90 dark:bg-teal-950/50 border-teal-300/80 dark:border-teal-800/70'
              : 'bg-indigo-50/90 dark:bg-indigo-950/60 border-indigo-200/80 dark:border-indigo-800/70'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {activeScenario.mode === 'exam_simulation' ? (
                <Clock className="w-4 h-4 shrink-0 text-teal-600 dark:text-teal-400" />
              ) : (
                <Compass
                  className={`w-4 h-4 shrink-0 ${
                    activeScenario.mode === 'mistake_drill'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-indigo-600 dark:text-indigo-400'
                  }`}
                />
              )}
              <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                {activeScenario.mode === 'mistake_drill'
                  ? `${t('buddy.mistakeDrillLabel')}: ${activeScenario.title}`
                  : activeScenario.mode === 'exam_simulation'
                  ? `${lang === 'en' ? 'Exam' : 'Egzamin'}: ${activeScenario.title}`
                  : `${t('buddy.scenarioLabel')}: ${activeScenario.title}`}
              </span>
              {activeScenario.mode === 'exam_simulation' && (
                <button
                  type="button"
                  onClick={() => setExamTimerPaused(p => !p)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 tabular-nums cursor-pointer ${
                    examSecondsLeft <= 30
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-teal-600 text-white'
                  }`}
                  title={
                    lang === 'en'
                      ? 'Click to pause/resume exam timer'
                      : 'Kliknij, aby wstrzymać/wznowić zegar egzaminu'
                  }
                >
                  ⏱ {formatExamCountdown(examSecondsLeft)}
                  {examTimerPaused ? ' (PAUZA)' : ''}
                </button>
              )}
              <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-[10px] font-bold shrink-0 tabular-nums">
                {t('buddy.usedCount', {
                  used: completedScenarioPhrases.size,
                  total: activeScenario.keyPhrases.length
                })}
              </span>
            </div>
            {onClearScenario && (
              <button
                type="button"
                onClick={onClearScenario}
                className="text-xs text-slate-500 hover:text-rose-600 flex items-center gap-0.5 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span className="hidden sm:inline text-[11px]">{t('buddy.disable')}</span>
              </button>
            )}
          </div>

          {activeScenario.mode === 'exam_simulation' &&
            activeScenario.examConfig?.cueCardBullets && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-teal-900 dark:text-teal-200">
                <span className="font-bold">Cue Card:</span>
                {activeScenario.examConfig.cueCardBullets.map((b, i) => (
                  <span
                    key={i}
                    className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-teal-200/80 dark:border-teal-800/70"
                  >
                    {i + 1}. {b}
                  </span>
                ))}
              </div>
            )}

          <div className="flex flex-wrap items-center gap-1.5">
            {activeScenario.keyPhrases.map((kp, idx) => {
              const isDone = completedScenarioPhrases.has(kp);
              const plTranslation = activeScenario.phraseTranslations?.[kp];
              return (
                <div
                  key={idx}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-medium flex items-center gap-1.5 transition-all ${
                    isDone
                      ? 'bg-emerald-500 text-white font-bold shadow-2xs'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-indigo-200/70 dark:border-indigo-800/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setInputText(prev => (prev ? `${prev} ${kp}` : kp))}
                    className="flex items-center gap-1 text-left cursor-pointer"
                  >
                    {isDone && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                    <span>"{kp}"</span>
                    {plTranslation && (
                      <span className={`text-[10px] ${isDone ? 'text-emerald-100' : 'text-slate-400'}`}>
                        ({plTranslation})
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      speakText(
                        kp,
                        preferences.accent,
                        preferences.speechRate || 0.95,
                        preferences.selectedVoiceURI,
                        preferences.speechPitch
                      )
                    }
                    className={`p-0.5 rounded hover:opacity-80 cursor-pointer ${
                      isDone ? 'text-white' : 'text-indigo-500'
                    }`}
                    title={lang === 'en' ? 'Listen' : 'Odsłuchaj'}
                  >
                    <Volume2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {activeScenario.keyPhrases.length > 0 &&
            completedScenarioPhrases.size >= activeScenario.keyPhrases.length && (
              <div className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-extrabold flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'en'
                    ? '🎉 Mission Complete! All target phrases used naturally in conversation!'
                    : '🎉 Misja Wykonana! Wszystkie docelowe zwroty użyte naturalnie w rozmowie!'}
                </span>
              </div>
            )}
        </div>
      )}

      {/* Settings Modal Drawer */}
      {showSettings && (
        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xl mb-2 space-y-3 shrink-0 max-h-72 overflow-y-auto">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-xs text-slate-900 dark:text-white">
              {t('buddy.settingsTitle')}
            </h3>
            <button onClick={() => setShowSettings(false)} className="text-xs text-slate-500 cursor-pointer">
              {t('buddy.close')}
            </button>
          </div>

          <div className="space-y-3">
            {/* Pillar 1: Quick AI Engine Switcher (Auto Hybrid / Groq LPU / Google Gemini) */}
            <div>
              <label className="text-[11px] font-medium text-slate-500 block mb-1">
                Silnik AI (Groq LPU Voice Turbo / Google Gemini)
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'auto' as AIProvider, label: '🔄 Auto Hybrid' },
                    { id: 'groq' as AIProvider, label: '⚡ Groq LPU' },
                    { id: 'gemini' as AIProvider, label: '✨ Gemini' }
                  ]
                ).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onUpdatePreferences({ aiProvider: p.id })}
                    className={`py-1.5 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      (preferences.aiProvider || 'auto') === p.id
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Correction Mode Selector (Off / Soft / Balanced / Strict) */}
            <div>
              <label className="text-[11px] font-medium text-slate-500 block mb-1">
                Tryb korekty Buddy (Correction Mode)
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['off', 'soft', 'balanced', 'strict'] as CorrectionMode[]).map(mode => (
                  <button
                    key={mode}
                    onClick={() => onUpdateBuddySettings({ correctionMode: mode })}
                    className={`py-1.5 rounded-xl text-xs font-bold capitalize border transition-all cursor-pointer ${
                      buddySettings.correctionMode === mode
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            {/* Hands-Free Silence Timeout Slider (1.0s – 6.0s, step 0.2s) */}
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {lang === 'en'
                    ? 'Silence timeout (Hands-Free)'
                    : 'Czas ciszy przed odpowiedzią AI (Hands-Free)'}
                </label>
                <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold tabular-nums">
                  {formatSilenceSec(silenceSeconds)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-medium text-slate-500 tabular-nums">1s</span>
                <input
                  type="range"
                  min={1}
                  max={6}
                  step={0.2}
                  value={silenceSeconds}
                  onChange={e => handleSilenceChange(e.target.value)}
                  className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-slate-200 dark:bg-slate-700 accent-indigo-600"
                />
                <span className="text-[10px] font-medium text-slate-500 tabular-nums">6s</span>
              </div>
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>{lang === 'en' ? 'Faster reply (1.0s)' : 'Szybsza reakcja (1,0s)'}</span>
                <span>{lang === 'en' ? 'Step: 0.2s' : 'Skok: co 0,2s'}</span>
                <span>{lang === 'en' ? 'More time to think (6.0s)' : 'Więcej czasu na namysł (6,0s)'}</span>
              </div>
            </div>

            {/* AI Voice Speed (0.75x – 1.25x, step 0.05) */}
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {lang === 'en' ? 'AI voice speed' : 'Prędkość wypowiedzi lektora AI'}
                </label>
                <span className="px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold tabular-nums">
                  {(preferences.speechRate || 0.95).toFixed(2)}x
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-medium text-slate-500 tabular-nums">0.75x</span>
                <input
                  type="range"
                  min={0.75}
                  max={1.25}
                  step={0.05}
                  value={preferences.speechRate || 0.95}
                  onChange={e => onUpdatePreferences({ speechRate: parseFloat(e.target.value) })}
                  className="w-full h-1.5 rounded-lg appearance-none cursor-pointer bg-slate-200 dark:bg-slate-700 accent-indigo-600"
                />
                <span className="text-[10px] font-medium text-slate-500 tabular-nums">1.25x</span>
              </div>
              <div className="grid grid-cols-6 gap-1">
                {[0.75, 0.85, 0.95, 1.05, 1.15, 1.25].map(rate => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onUpdatePreferences({ speechRate: rate })}
                    className={`py-1 rounded-lg text-[10px] font-semibold border transition-all cursor-pointer ${
                      Math.abs((preferences.speechRate || 0.95) - rate) < 0.01
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {rate.toFixed(2)}x
                  </button>
                ))}
              </div>
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>{lang === 'en' ? 'Slower / clearer' : 'Wolniej / wyraźniej'}</span>
                <span>{lang === 'en' ? 'Step: 0.05x' : 'Skok: co 0,05x'}</span>
                <span>{lang === 'en' ? 'Faster / natural' : 'Szybciej / naturalnie'}</span>
              </div>
            </div>

            {/* Buddy Features Quick Switches */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateBuddySettings({
                    wordRecoveryEnabled: !buddySettings.wordRecoveryEnabled
                  })
                }
                className={`p-2 rounded-xl border text-left text-xs transition-all flex items-center justify-between cursor-pointer ${
                  buddySettings.wordRecoveryEnabled
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-semibold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                <span>Gentle Word Recovery</span>
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800">
                  {buddySettings.wordRecoveryEnabled ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateBuddySettings({
                    memoryEnabled: !buddySettings.memoryEnabled
                  })
                }
                className={`p-2 rounded-xl border text-left text-xs transition-all flex items-center justify-between cursor-pointer ${
                  buddySettings.memoryEnabled
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 font-semibold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                <span>Conversation Memory</span>
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800">
                  {buddySettings.memoryEnabled ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onUpdateBuddySettings({
                    analysisEnabled: !buddySettings.analysisEnabled
                  })
                }
                className={`p-2 rounded-xl border text-left text-xs transition-all flex items-center justify-between cursor-pointer ${
                  buddySettings.analysisEnabled
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200 font-semibold'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500'
                }`}
              >
                <span>Language Analysis</span>
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800">
                  {buddySettings.analysisEnabled ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            {/* Sprint C: Examiner Mode Detailed Selector */}
            <div>
              <label className="text-[11px] font-medium text-slate-500 block mb-1">
                Tryb Egzaminatora w Raporcie (Examiner Level)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(['low', 'medium', 'high'] as ExaminerLevel[]).map(lvl => {
                  const meta = EXAMINER_MODIFIERS[lvl];
                  const active = (preferences.examinerLevel || 'medium') === lvl;
                  return (
                    <button
                      key={lvl}
                      onClick={() => onUpdatePreferences({ examinerLevel: lvl })}
                      className={`p-2.5 rounded-xl text-left border text-xs transition-all cursor-pointer ${
                        active
                          ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-semibold'
                          : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold">{meta.label}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800">
                          {lvl.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 font-normal mt-0.5">
                        {meta.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-500 block mb-1">
                Poziom CEFR
              </label>
              <div className="grid grid-cols-6 gap-1.5">
                {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as EnglishLevel[]).map(lvl => (
                  <button
                    key={lvl}
                    onClick={() => onUpdateBuddySettings({ cefrLevel: lvl })}
                    className={`py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                      buddySettings.cefrLevel === lvl
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-500 block mb-1">
                Osobowość AI Coach
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                {personalities.map(p => (
                  <button
                    key={p.id}
                    onClick={() => onUpdatePreferences({ personality: p.id })}
                    className={`p-2 rounded-xl text-left border text-xs transition-all cursor-pointer ${
                      preferences.personality === p.id
                        ? 'border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div>{p.label}</div>
                    <div className="text-[10px] text-slate-400 font-normal">{p.desc}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compact AI Avatar Banner */}
      {appearance.showAiAvatar && (
        <div className="bg-gradient-to-r from-indigo-900 via-indigo-950 to-slate-900 rounded-2xl py-2.5 px-4 shadow-md relative overflow-hidden mb-2 shrink-0 flex items-center justify-between">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-teal-500/10 via-transparent to-transparent pointer-events-none" />
          <AiAvatar isSpeaking={isSpeaking || isListening} personality={preferences.personality} />
          <div className="flex items-center gap-2">
            {(preferences.groqApiKey || preferences.aiProvider === 'groq') && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-300">
                <Zap className="w-3 h-3" />
                <span className="hidden sm:inline">Groq LPU Turbo</span>
              </span>
            )}
            {isHandsFree && (
              <div className="flex items-center gap-1 bg-teal-500/20 text-teal-300 border border-teal-500/30 px-2.5 py-1 rounded-full text-[10px] font-medium animate-pulse">
                <Headphones className="w-3 h-3" />
                <span className="hidden sm:inline">Hands-Free Active</span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Expanded Chat Context Window */}
      {englishVoiceMissing && (
        <div className="mb-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
          Brak angielskiego głosu w systemie — angielskie zdania czyta polski lektor, więc brzmią niezrozumiale.
          Dodaj klucz Gemini i wybierz „Głosy chmurowe Gemini" dla EN w Ustawieniach albo zainstaluj pakiet mowy
          (Android: Język → Syntezator mowy → Dane głosowe).
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto space-y-3 p-3 bg-white/60 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-inner">
        {messages.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Mic className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {t('buddy.emptyTitle')}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm leading-relaxed">
              {t('buddy.emptySubtitle')}
            </p>
          </div>
        )}
        {(() => {
          const MAX_VISIBLE = 80;
          const hiddenCount = Math.max(0, messages.length - MAX_VISIBLE);
          const visible = showAllMessages ? messages : messages.slice(-MAX_VISIBLE);
          return (
            <>
              {hiddenCount > 0 && !showAllMessages && (
                <button
                  type="button"
                  onClick={() => setShowAllMessages(true)}
                  className="mx-auto px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                >
                  {lang === 'en'
                    ? `Show ${hiddenCount} earlier messages`
                    : `Pokaż ${hiddenCount} wcześniejszych wiadomości`}
                </button>
              )}
              {visible.map((msg) => {
          const savedFromMsg = savedPhrasesByMsg[msg.id] || [];
          const isSavingThis = savingMsgId === msg.id;
          const selectedIndices = selectedWordsByMsg[msg.id] || [];
          const tokens = msg.content.split(/(\s+)/);
          const selectedTextCombined = stripEdgePunctuation(
            selectedIndices.map(i => tokens[i] || '').join(' ')
          );
          const msgTranslation = translationsByMsg[msg.id];
          const isTranslatingThis = translatingMsgId === msg.id;
          const canSelectWords = !msg.isStreaming && !msg.isError;

          return (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`w-full sm:max-w-[88%] rounded-2xl px-4 py-3 space-y-1.5 shadow-xs whitespace-pre-wrap leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-indigo-600 text-white rounded-br-xs fb-user-bubble'
                    : msg.isError
                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-900 dark:text-rose-200 border border-rose-300 dark:border-rose-800 rounded-bl-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-bl-xs'
                }`}
              >
                {msg.isStreaming && !msg.content ? (
                  <div className="flex items-center justify-between gap-3 py-0.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-indigo-600 animate-bounce" />
                      <span className="w-2 h-2 rounded-full bg-indigo-600 animate-bounce [animation-delay:0.2s]" />
                      <span className="w-2 h-2 rounded-full bg-indigo-600 animate-bounce [animation-delay:0.4s]" />
                      <span className="text-xs text-slate-500 ml-1">
                        {msg.id.startsWith('model-init-')
                          ? t('buddy.startingScenario')
                          : t('buddy.responding')}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCancelGeneration}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-600 dark:text-slate-300 hover:text-rose-600 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>{t('buddy.cancel')}</span>
                    </button>
                  </div>
                ) : canSelectWords ? (
                  <div className="fb-chat-text text-sm">
                    {tokens.map((tok, idx) => {
                      if (/^\s+$/.test(tok) || !tok) {
                        return <React.Fragment key={idx}>{tok}</React.Fragment>;
                      }
                      const isSelected = selectedIndices.includes(idx);
                      return (
                        <span
                          key={idx}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            handleToggleWordSelect(msg.id, idx);
                            void handleWordTranslate(msg, tok);
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              handleToggleWordSelect(msg.id, idx);
                              void handleWordTranslate(msg, tok);
                            }
                          }}
                          title={
                            lang === 'en'
                              ? 'Tap a word for an instant translation'
                              : 'Kliknij słowo, aby zobaczyć tłumaczenie'
                          }
                          className={`rounded-sm px-0.5 -mx-0.5 transition-colors cursor-pointer ${
                            isSelected
                              ? msg.role === 'user'
                                ? 'bg-amber-300 text-slate-950 font-semibold'
                                : 'bg-amber-200 dark:bg-amber-400/90 text-slate-950 font-semibold'
                              : msg.role === 'user'
                              ? 'hover:bg-white/20'
                              : 'hover:bg-indigo-100/80 dark:hover:bg-indigo-900/60'
                          }`}
                        >
                          {tok}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div className="fb-chat-text text-sm">
                    {msg.content}
                    {msg.isStreaming && (
                      <span className="inline-block w-1.5 h-4 ml-1 bg-indigo-500 align-middle animate-pulse rounded-xs" />
                    )}
                  </div>
                )}

                {/* Selected Word / Phrase Action Bar ("Dodaj do powtórek") */}
                {selectedTextCombined && (
                  <div
                    className={`mt-2 p-2 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                      msg.role === 'user'
                        ? 'bg-indigo-700/90 border-indigo-400/50 text-white'
                        : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-300/80 dark:border-amber-700/70 text-slate-900 dark:text-amber-100'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <BookOpen className="w-3.5 h-3.5 shrink-0 opacity-80" />
                      <span className="font-bold truncate">"{selectedTextCombined}"</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          speakText(
                            selectedTextCombined,
                            preferences.accent,
                            preferences.speechRate || 0.95,
                            preferences.selectedVoiceURI,
                            preferences.speechPitch ?? 1.0
                          )
                        }
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                          msg.role === 'user'
                            ? 'bg-white/15 hover:bg-white/25 text-white'
                            : 'bg-white dark:bg-slate-800 hover:bg-indigo-50 text-indigo-600 dark:text-indigo-400 border border-slate-200 dark:border-slate-700'
                        }`}
                        title={t('report.listen')}
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isSavingThis}
                        onClick={() => handleSavePhraseFromBubble(msg, selectedTextCombined)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {isSavingThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Plus className="w-3 h-3" />
                        )}
                        <span>
                          {lang === 'en' ? 'Add to reviews' : 'Dodaj do powtórek'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleClearWordSelect(msg.id)}
                        className={`p-1 rounded-lg transition-colors cursor-pointer ${
                          msg.role === 'user'
                            ? 'hover:bg-white/15 text-indigo-100'
                            : 'hover:bg-amber-200/60 dark:hover:bg-amber-900/50 text-slate-500'
                        }`}
                        title={lang === 'en' ? 'Clear selection' : 'Odznacz'}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* On-demand Polish Translation Block */}
                {msgTranslation?.visible && (
                  <div
                    className={`mt-2 pt-2 border-t fb-phrase-pl text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'border-white/20 text-indigo-100'
                        : msgTranslation.isError
                        ? 'border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400'
                        : 'border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span className="font-bold uppercase tracking-wider text-[10px] mr-1.5 opacity-80">
                      PL:
                    </span>
                    <span>{msgTranslation.text}</span>
                  </div>
                )}

                {msg.isError && msg.retryText && (
                  <div className="pt-1 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRetryMessage(msg.id, msg.retryText!)}
                      disabled={isLoading}
                      className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t('buddy.retry')}</span>
                    </button>
                  </div>
                )}

                {/* Gentle Word Recovery ("Chodziło Ci o...") Callout + Pillar 2 Say It Right Micro-Drill */}
                {appearance.showWordRecoveryCard && msg.recoveredWords && msg.recoveredWords.length > 0 && (
                  <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/70 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {lang === 'en'
                            ? 'Did you mean:'
                            : 'Chodziło Ci o / Masz na myśli:'}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                        <Check className="w-3 h-3" />
                        <span>{lang === 'en' ? 'Added to reviews' : 'Dodano do powtórek'}</span>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {msg.recoveredWords.map((rw, idx) => {
                        const showPolishSource =
                          Boolean(rw.polishWord) &&
                          rw.polishWord.toLowerCase() !== 'polskie słowo' &&
                          rw.polishWord.toLowerCase() !== rw.englishWord.toLowerCase();
                        const drillKey = `${msg.id}-rw-${idx}`;
                        const isDrilling = activeMicroDrillKey === drillKey;
                        const drillResult = microDrillFeedback[drillKey];

                        return (
                          <div
                            key={`${rw.polishWord}-${rw.englishWord}-${idx}`}
                            className="inline-flex flex-wrap items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/60 text-slate-800 dark:text-slate-100 shadow-2xs"
                          >
                            {showPolishSource && (
                              <>
                                <span className="text-slate-500 dark:text-slate-400 italic">
                                  „{rw.polishWord}”
                                </span>
                                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                  →
                                </span>
                              </>
                            )}
                            <strong className="text-indigo-700 dark:text-indigo-300 font-bold">
                              {rw.englishWord}
                            </strong>
                            <button
                              type="button"
                              onClick={() =>
                                speakText(
                                  rw.englishWord,
                                  preferences.accent,
                                  preferences.speechRate || 0.95,
                                  preferences.selectedVoiceURI,
                                  preferences.speechPitch ?? 1.0
                                )
                              }
                              className="p-0.5 rounded hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 cursor-pointer transition-colors"
                              title={t('report.listen')}
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                            </button>

                            {/* Pillar 2: Say It Right inline pronunciation micro-drill */}
                            <button
                              type="button"
                              onClick={() => handleStartMicroDrill(drillKey, rw.englishWord)}
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                isDrilling
                                  ? 'bg-rose-500 text-white animate-pulse'
                                  : drillResult?.passed
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100'
                              }`}
                              title={
                                lang === 'en'
                                  ? 'Say It Right: Repeat this word out loud to test pronunciation'
                                  : 'Powtórz poprawnie: Kliknij i wypowiedz to słowo na głos'
                              }
                            >
                              {isDrilling ? (
                                <>
                                  <MicOff className="w-3 h-3" />
                                  <span>{lang === 'en' ? 'Speak...' : 'Mów...'}</span>
                                </>
                              ) : (
                                <>
                                  <Mic className="w-3 h-3" />
                                  <span>
                                    {drillResult
                                      ? `${drillResult.accuracy}%`
                                      : lang === 'en'
                                      ? 'Repeat'
                                      : 'Powtórz'}
                                  </span>
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Saved Phrases from Chat Message Feedback */}
                {savedFromMsg.length > 0 && (
                  <div
                    className={`mt-2 pt-2 border-t space-y-1 text-[11px] font-semibold ${
                      msg.role === 'user'
                        ? 'border-white/20 text-emerald-200'
                        : 'border-slate-100 dark:border-slate-800 text-emerald-700 dark:text-emerald-300'
                    }`}
                  >
                    {savedFromMsg.map((saved, sIdx) => (
                      <div key={`${saved.phrase}-${sIdx}`} className="flex items-center gap-1.5">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {lang === 'en' ? 'Added to reviews:' : 'Dodano do powtórek:'}{' '}
                          <strong>"{saved.phrase}"</strong> → {saved.translation}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.role === 'user' && correctionsByMsg[msg.id] && (
                  <div className="mt-1.5 rounded-xl bg-white/15 border border-white/25 px-2.5 py-2 text-[11px] leading-snug">
                    <div className="font-semibold flex items-start gap-1">
                      <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{correctionsByMsg[msg.id].corrected}</span>
                    </div>
                    {correctionsByMsg[msg.id].why && correctionsByMsg[msg.id].why.toUpperCase() !== 'OK' && (
                      <div className="opacity-80 mt-0.5">{correctionsByMsg[msg.id].why}</div>
                    )}
                  </div>
                )}

                {!msg.isStreaming && !msg.isError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] opacity-90 pt-1.5 border-t border-current/10">
                    <div className="flex items-center gap-2 opacity-80">
                      <span>{msg.timestamp}</span>
                      {msg.role === 'user' && msg.wpm && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/15">
                          <Gauge className="w-3 h-3" />
                          {msg.wpm} WPM
                        </span>
                      )}
                      {msg.role === 'user' && typeof msg.speechConfidence === 'number' && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/15">
                          STT: {Math.round(msg.speechConfidence * 100)}%
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {/* Translate full message to Polish button (on every message) */}
                      <button
                        type="button"
                        onClick={() => handleTranslateMessage(msg)}
                        disabled={isTranslatingThis}
                        className={`font-semibold transition-opacity flex items-center gap-1 cursor-pointer ${
                          msg.role === 'user'
                            ? 'text-indigo-100 hover:text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400'
                        }`}
                        title={
                          lang === 'en'
                            ? 'Translate this message into Polish'
                            : 'Przetłumacz tę wypowiedź na język polski'
                        }
                      >
                        {isTranslatingThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Languages className="w-3 h-3" />
                        )}
                        <span>
                          {msgTranslation?.visible && !msgTranslation.isError
                            ? lang === 'en'
                              ? 'Hide PL'
                              : 'Ukryj tłumaczenie'
                            : lang === 'en'
                            ? 'Translate'
                            : 'Tłumacz'}
                        </span>
                      </button>

                      {msg.role === 'model' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleSavePhraseFromBubble(msg, selectedTextCombined || undefined)
                            }
                            disabled={isSavingThis}
                            className="hover:opacity-100 text-indigo-600 dark:text-indigo-400 font-semibold transition-opacity flex items-center gap-1 cursor-pointer"
                            title={
                              lang === 'en'
                                ? 'Tap words above or click to save useful phrase to reviews'
                                : 'Kliknij wybrane słowa powyżej lub dodaj zwrot z tej wypowiedzi do powtórek'
                            }
                          >
                            {isSavingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            <span>
                              {selectedTextCombined
                                ? lang === 'en'
                                  ? '+ Reviews'
                                  : '+ Do powtórek'
                                : '+ Phrasebook'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setIsSpeaking(true);
                              isSpeakingRef.current = true;
                              speakText(
                                msg.content,
                                preferences.accent,
                                preferences.speechRate || 0.95,
                                preferences.selectedVoiceURI,
                                preferences.speechPitch ?? 1.0,
                                {
                                  onStart: () => {
                                    setIsSpeaking(true);
                                    isSpeakingRef.current = true;
                                  },
                                  onEnd: () => {
                                    setIsSpeaking(false);
                                    isSpeakingRef.current = false;
                                  }
                                }
                              );
                            }}
                            className="hover:opacity-100 transition-opacity flex items-center gap-1 cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            <span>{t('report.listen')}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
              })}
            </>
          );
        })()}
        <div ref={messagesEndRef} />
      </div>

      {/* Live Hints Drawer */}
      {showHintsPanel && (
        <div className="mt-2 p-3 rounded-2xl bg-amber-50/95 dark:bg-amber-950/80 border border-amber-200 dark:border-amber-800/80 shadow-md space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
              <span>{t('buddy.hintsTitle', { level: buddySettings.cefrLevel })}</span>
            </span>
            <button
              type="button"
              onClick={() => setShowHintsPanel(false)}
              className="text-xs text-amber-700 dark:text-amber-300 hover:underline cursor-pointer"
            >
              {t('buddy.close')}
            </button>
          </div>

          {isLoadingHints ? (
            <div className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200 py-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>{t('buddy.hintsLoading')}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {hints.map((h, i) => (
                <div
                  key={i}
                  className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-200/70 dark:border-amber-800/60 flex flex-col justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      "{h.english}"
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {h.polish}
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        speakText(
                          h.english,
                          preferences.accent,
                          preferences.speechRate || 0.95,
                          preferences.selectedVoiceURI,
                          preferences.speechPitch ?? 1.0
                        )
                      }
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1 cursor-pointer"
                    >
                      <Volume2 className="w-3 h-3" />
                      <span>{t('report.listen')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInputText(h.english);
                        setShowHintsPanel(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      {t('buddy.useHint')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Input Action Bar */}
      <div className="pt-2 shrink-0 space-y-1.5">
        {micError && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/70 text-xs font-medium text-rose-700 dark:text-rose-300">
            <span>{micError}</span>
            <button
              type="button"
              onClick={() => setMicError(null)}
              className="p-0.5 rounded hover:bg-rose-100 dark:hover:bg-rose-900/60 cursor-pointer shrink-0"
              aria-label="Zamknij"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {voicePhase === 'transcribing' && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/70 dark:border-indigo-800/60 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>
              {lang === 'en'
                ? 'Transcribing EN + PL audio...'
                : 'Rozpoznaję mowę EN + PL...'}
            </span>
          </div>
        )}

        {(voicePhase === 'listening' || voicePhase === 'speaking') && (
          <div
            className={`flex items-center justify-between gap-3 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors ${
              voicePhase === 'speaking'
                ? 'bg-rose-50/90 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300'
                : 'bg-teal-50/90 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800/70 text-teal-800 dark:text-teal-200'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {/* Live 5-bar microphone volume equalizer */}
              <div className="flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                {[0.35, 0.7, 1.0, 0.75, 0.45].map((weight, idx) => {
                  const barHeight = Math.max(
                    3,
                    Math.min(14, Math.round((micLevel / 100) * 14 * weight) + 3)
                  );
                  return (
                    <span
                      key={idx}
                      style={{ height: `${barHeight}px` }}
                      className={`w-1 rounded-full transition-[height] duration-75 ${
                        voicePhase === 'speaking'
                          ? 'bg-rose-500'
                          : 'bg-teal-500'
                      }`}
                    />
                  );
                })}
              </div>
              <span className="truncate">
                {voicePhase === 'speaking'
                  ? lang === 'en'
                    ? `Speaking (EN + PL)... auto-sends after ${formatSilenceSec(silenceSeconds)} silence`
                    : `Mówisz (EN + PL)... wyśle po ${formatSilenceSec(silenceSeconds)} ciszy`
                  : lang === 'en'
                  ? 'Listening (EN + PL) — speak naturally...'
                  : 'Nasłuchuję (EN + PL) — mów swobodnie...'}
              </span>
            </div>
            {!isHandsFree && (
              <span className="text-[10px] opacity-80 whitespace-nowrap shrink-0">
                {lang === 'en' ? 'Tap mic to send now' : 'Kliknij mikrofon, aby wysłać'}
              </span>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-1.5 shadow-md">
          <button
            onClick={() => void startManualListening()}
            disabled={isTranscribing}
            className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all shrink-0 cursor-pointer disabled:opacity-60 ${
              voicePhase === 'speaking'
                ? 'bg-rose-600 text-white animate-pulse shadow-sm'
                : isListening
                ? 'bg-red-500 text-white animate-pulse'
                : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100'
            }`}
            title={
              isListening
                ? lang === 'en'
                  ? 'Stop & send audio'
                  : 'Zatrzymaj i wyślij'
                : t('buddy.speak')
            }
          >
            {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          <div className="h-11 px-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                onUpdatePreferences({
                  speechRate: Math.max(0.75, Math.round(((preferences.speechRate || 0.95) - 0.05) * 100) / 100)
                })
              }
              className="w-6 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 font-bold cursor-pointer"
              title={lang === 'en' ? 'Slower AI speech' : 'Wolniejszy lektor AI'}
            >
              −
            </button>
            <span className="text-[10px] font-bold tabular-nums text-slate-700 dark:text-slate-200 w-9 text-center">
              {(preferences.speechRate || 0.95).toFixed(2)}x
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdatePreferences({
                  speechRate: Math.min(1.25, Math.round(((preferences.speechRate || 0.95) + 0.05) * 100) / 100)
                })
              }
              className="w-6 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 font-bold cursor-pointer"
              title={lang === 'en' ? 'Faster AI speech' : 'Szybszy lektor AI'}
            >
              +
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setMicError(null);
              setIsHandsFree(prev => !prev);
            }}
            className={`h-11 px-2.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer border ${
              isHandsFree
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
            }`}
            title={
              lang === 'en'
                ? 'Keep microphone always on (Hands-Free — no clicking required)'
                : 'Włącz mikrofon na stałe (Hands-Free — mów bez klikania w mikrofon)'
            }
          >
            {isHandsFree && <span className="w-2 h-2 rounded-full bg-white animate-ping" />}
            <Headphones className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {isHandsFree
                ? lang === 'en'
                  ? 'Always-On: ON'
                  : 'Na stałe: WŁ.'
                : lang === 'en'
                ? 'Always-On Mic'
                : 'Mikrofon na stałe'}
            </span>
          </button>

          {(voicePhase !== 'idle' || isHandsFree) && (
            <div className="shrink-0 pl-1">
              <AudioLevelMeter
                level={micLevel}
                active={voicePhase === 'listening' || voicePhase === 'speaking'}
                bars={10}
              />
            </div>
          )}

          <input
            type="text"
            value={inputText}
            onChange={e => setInputText(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSendMessage()}
            placeholder={
              isHandsFree
                ? `${t('buddy.liveOn')} — ${t('buddy.placeholder')}`
                : t('buddy.placeholder')
            }
            className="flex-1 bg-transparent border-none outline-none text-sm text-slate-900 dark:text-white px-2 placeholder:text-slate-400"
          />

          {isLoading ? (
            <button
              type="button"
              onClick={handleCancelGeneration}
              className="w-10 h-10 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center transition-colors shadow-xs shrink-0 cursor-pointer"
              title={t('buddy.cancel')}
            >
              <Square className="w-4 h-4 fill-current" />
            </button>
          ) : (
            <button
              onClick={() => {
                if (pendingUtterance) {
                  const retry = pendingUtterance;
                  setPendingUtterance(null);
                  void transcribeAndSendUtterance(retry);
                  return;
                }
                handleSendMessage();
              }}
              disabled={!inputText.trim() && !pendingUtterance}
              className={`w-10 h-10 rounded-xl disabled:opacity-50 text-white flex items-center justify-center transition-colors shadow-xs shrink-0 cursor-pointer ${
                pendingUtterance
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
              title={
                pendingUtterance
                  ? lang === 'en'
                    ? 'Send the recorded audio'
                    : 'Wyślij nagrane audio'
                  : t('buddy.send')
              }
            >
              <Send className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Instant word translation popover */}
      {wordPopover && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,26rem)] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                  {wordPopover.word}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    speakText(
                      wordPopover.word,
                      preferences.accent,
                      preferences.speechRate || 0.95,
                      preferences.selectedVoiceURI,
                      preferences.speechPitch ?? 1.0
                    )
                  }
                  className="p-1 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 cursor-pointer"
                  title={lang === 'en' ? 'Listen' : 'Odsłuchaj'}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="mt-1 text-xs text-slate-700 dark:text-slate-300">
                {wordPopover.loading
                  ? lang === 'en'
                    ? 'Translating…'
                    : 'Tłumaczę…'
                  : wordPopover.translation ||
                    wordPopover.error ||
                    (lang === 'en' ? 'No translation' : 'Brak tłumaczenia')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setWordPopover(null)}
              className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title={lang === 'en' ? 'Close' : 'Zamknij'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
