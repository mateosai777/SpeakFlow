import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Zap,
  Mic,
  MicOff,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Volume2,
  RotateCcw,
  ArrowRight,
  Pause,
  Play,
  Sparkles,
  Flame,
  Loader2,
  Check,
  VolumeX
} from 'lucide-react';
import { EnglishLevel, PhraseItem, UserPreferences } from '../types';
import { getPhraseLevel, matchesActivePhraseLevel } from '../data';
import { speakText } from '../services/aiService';
import { VoiceCaptureSession, type CapturedUtterance } from '../services/voiceCapture';
import { transcribeUtterance } from '../services/recordingEngine';
import { mergeTranscripts } from '../utils/transcriptMerge';
import { AudioLevelMeter } from './AudioLevelMeter';
import { CLEAR_COMMAND_HINT_PL, CLEAR_COMMAND_HINT_EN } from '../utils/voiceCommands';
import {
  evaluateFastTalkWithAI,
  FastTalkAiReport
} from '../services/buddyApi';
import { useLanguage } from '../i18n/LanguageContext';

export type FastTalkCount = 5 | 10 | 15 | 20;
export type FastTalkTimerSec = 3 | 5 | 10;
export type FastTalkChallengeMode = 'pl_to_en' | 'en_speed' | 'cloze';
export type FastTalkPoolMode = 'active_level' | 'unmastered' | 'all_levels';

export interface FastTalkAttemptResult {
  phraseItem: PhraseItem;
  userSpoken: string;
  reactionTimeSec: number;
  localScorePercent: number;
  localStatus: 'perfect' | 'partial' | 'missed';
  aiScore?: number;
  aiStatus?: 'perfect' | 'synonym' | 'partial' | 'missed';
  aiFeedback?: string;
  aiNaturalAlternative?: string;
}

import { getResolvedAppearance } from '../utils/appearance';

interface FastTalkChallengeProps {
  preferences: UserPreferences;
  phrases: PhraseItem[];
  initialPresetSubset?: PhraseItem[] | null;
  autoStartPreset?: boolean;
  onClearPresetSubset?: () => void;
  onUpdatePhraseStatus: (phraseId: string, status: PhraseItem['status']) => void;
  onPracticePhraseSuccess?: (phraseId: string, englishPhrase: string) => void;
  onFinishFastTalkSession?: (durationMinutes: number, scorePercent: number) => void;
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[.,!?;:"'()[\]{}…–—/-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function evaluateLocalPhraseMatch(targetPhrase: string, spoken: string): {
  scorePercent: number;
  status: 'perfect' | 'partial' | 'missed';
} {
  const spokenTokens = normalizeTokens(spoken);
  if (spokenTokens.length === 0) {
    return { scorePercent: 0, status: 'missed' };
  }

  const variants = targetPhrase
    .split('/')
    .map(v => v.trim())
    .filter(Boolean);

  let bestScore = 0;

  for (const variant of variants.length > 0 ? variants : [targetPhrase]) {
    const targetTokens = normalizeTokens(variant);
    if (targetTokens.length === 0) continue;

    const spokenSet = new Set(spokenTokens);
    const matchedCount = targetTokens.filter(t => spokenSet.has(t)).length;
    const recall = matchedCount / targetTokens.length;

    // Order similarity bonus
    let inOrder = 0;
    let searchIdx = 0;
    for (const tok of targetTokens) {
      const foundAt = spokenTokens.indexOf(tok, searchIdx);
      if (foundAt !== -1) {
        inOrder++;
        searchIdx = foundAt + 1;
      }
    }
    const orderRatio = inOrder / targetTokens.length;
    const score = Math.round((recall * 0.65 + orderRatio * 0.35) * 100);
    if (score > bestScore) bestScore = score;
  }

  const clamped = Math.max(0, Math.min(100, bestScore));
  const status: 'perfect' | 'partial' | 'missed' =
    clamped >= 80 ? 'perfect' : clamped >= 45 ? 'partial' : 'missed';

  return { scorePercent: clamped, status };
}

function maskPhraseForCloze(phrase: string): string {
  return phrase
    .split(/\s+/)
    .map(word => {
      const clean = word.replace(/[^a-zA-Z]/g, '');
      if (clean.length <= 2) return word;
      return `${word[0]}${'_'.repeat(Math.min(5, clean.length - 1))}`;
    })
    .join(' ');
}

function playFeedbackTone(type: 'tick' | 'success' | 'next') {
  try {
    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;
    if (type === 'success') {
      osc.frequency.setValueAtTime(587.33, now); // D5
      osc.frequency.setValueAtTime(880, now + 0.07); // A5
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.18);
    } else if (type === 'next') {
      osc.frequency.setValueAtTime(440, now);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.09);
    } else {
      osc.frequency.setValueAtTime(320, now);
      gain.gain.setValueAtTime(0.025, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.start(now);
      osc.stop(now + 0.05);
    }
    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 260);
  } catch {
    // Ignore audio context restrictions
  }
}

export const FastTalkChallenge: React.FC<FastTalkChallengeProps> = ({
  preferences,
  phrases,
  initialPresetSubset,
  autoStartPreset = false,
  onClearPresetSubset,
  onUpdatePhraseStatus,
  onPracticePhraseSuccess,
  onFinishFastTalkSession
}) => {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const appearance = getResolvedAppearance(preferences.appearance);

  // Configuration state
  const [phraseCount, setPhraseCount] = useState<FastTalkCount>(10);
  // Beginners need thinking time; B1+ must answer under pressure for automaticity.
  const [timerSec, setTimerSec] = useState<FastTalkTimerSec>(() =>
    preferences.level === 'A1' || preferences.level === 'A2' ? 5 : 3
  );
  const [challengeMode, setChallengeMode] = useState<FastTalkChallengeMode>('pl_to_en');
  const [poolMode, setPoolMode] = useState<FastTalkPoolMode>('active_level');
  const [autoAdvanceOnMatch, setAutoAdvanceOnMatch] = useState<boolean>(true);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [alwaysOnMic, setAlwaysOnMic] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('fluent_buddy_always_on_mic_v1');
      return saved !== null ? saved === 'true' : true;
    } catch {
      return true;
    }
  });

  // Runtime state
  const [phase, setPhase] = useState<'setup' | 'countdown_321' | 'running' | 'report'>('setup');
  const [preStartCount, setPreStartCount] = useState<number>(3);
  const [roundPhrases, setRoundPhrases] = useState<PhraseItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [timeLeftMs, setTimeLeftMs] = useState<number>(() =>
    (preferences.level === 'A1' || preferences.level === 'A2' ? 5 : 3) * 1000
  );
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [liveSpoken, setLiveSpoken] = useState<string>('');
  const [manualInput, setManualInput] = useState<string>('');
  const [micActive, setMicActive] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [micPermissionPrewarmed, setMicPermissionPrewarmed] = useState<boolean>(false);
  const [instantMatchFlash, setInstantMatchFlash] = useState<boolean>(false);

  // Results & AI Report state
  const [attempts, setAttempts] = useState<FastTalkAttemptResult[]>([]);
  const [isEvaluatingAi, setIsEvaluatingAi] = useState<boolean>(false);
  const [aiReport, setAiReport] = useState<FastTalkAiReport | null>(null);

  // Refs for accurate timer & continuous speech recognition across rapid card transitions
  const recognitionRef = useRef<any>(null);
  const isRecognitionRunningRef = useRef<boolean>(false);
  const shouldKeepListeningRef = useRef<boolean>(false);
  const restartTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);

  const fullTranscriptRef = useRef<string>('');
  const cardTranscriptOffsetRef = useRef<number>(0);
  const carriedCardSpokenRef = useRef<string>('');
  const currentSpokenRef = useRef<string>('');
  // Parallel always-on 16 kHz WAV buffer → Whisper/Gemini. Browser STT stays for
  // instant interim text; this guarantees every utterance is transcribed even
  // when SpeechRecognition drops a `no-speech`/`network` result mid-sentence.
  const parallelCaptureRef = useRef<VoiceCaptureSession | null>(null);
  const aiSpokenRef = useRef<string>('');
  const pendingAttemptIndexRef = useRef<number | null>(null);
  const pendingAttemptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Wipes everything captured for the current card so the learner can restart. */
  const clearCardTranscript = useCallback(() => {
    aiSpokenRef.current = '';
    carriedCardSpokenRef.current = '';
    currentSpokenRef.current = '';
    manualInputRef.current = '';
    pendingAttemptIndexRef.current = null;
    setLiveSpoken('');
    setManualInput('');
    setInstantMatchFlash(false);
  }, []);
  const manualInputRef = useRef<string>('');
  const cardStartTimeRef = useRef<number>(Date.now());
  const roundStartTimeRef = useRef<number>(Date.now());
  const advancingLockRef = useRef<boolean>(false);
  const attemptsRef = useRef<FastTalkAttemptResult[]>([]);
  attemptsRef.current = attempts;
  // Pillar 3 (5-25-120 Intra-Session Recall): track how many times a missed phrase was re-queued in this round
  const intraSessionRetriesRef = useRef<Record<string, number>>({});
  const [recallIndices, setRecallIndices] = useState<Record<number, boolean>>({});

  const toggleAlwaysOnMic = (nextVal?: boolean) => {
    const resolved = typeof nextVal === 'boolean' ? nextVal : !alwaysOnMic;
    setAlwaysOnMic(resolved);
    try {
      localStorage.setItem('fluent_buddy_always_on_mic_v1', String(resolved));
    } catch {}
    if (resolved) {
      startContinuousRecognition(true);
    } else if (phase === 'setup' || phase === 'report') {
      stopContinuousRecognition(true);
    }
  };

  const effectiveLevel: EnglishLevel = preferences.level || 'B1';

  const availablePoolCount = useMemo(() => {
    if (poolMode === 'all_levels') return phrases.length;
    const levelPool = phrases.filter(p => matchesActivePhraseLevel(p, effectiveLevel));
    if (poolMode === 'unmastered') {
      const unmastered = levelPool.filter(p => p.status !== 'Mastered');
      return unmastered.length > 0 ? unmastered.length : levelPool.length;
    }
    return levelPool.length > 0 ? levelPool.length : phrases.length;
  }, [phrases, poolMode, effectiveLevel]);

  const stopAudioMeter = useCallback(() => {
    if (levelRafRef.current) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (audioContextRef.current) {
      try {
        void audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
    }
    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach(t => t.stop());
      } catch {}
      mediaStreamRef.current = null;
    }
    setMicLevel(0);
  }, []);

  const ensurePersistentAudioStream = useCallback(async () => {
    if (mediaStreamRef.current && mediaStreamRef.current.active) {
      setMicPermissionPrewarmed(true);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      mediaStreamRef.current = stream;
      setMicPermissionPrewarmed(true);

      const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx: AudioContext = new AudioCtx();
        audioContextRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const dataArray = new Uint8Array(analyser.frequencyBinCount);

        const updateMeter = () => {
          if (!mediaStreamRef.current || !shouldKeepListeningRef.current) {
            setMicLevel(0);
            return;
          }
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          for (let i = 0; i < dataArray.length; i++) {
            sum += dataArray[i];
          }
          const avg = sum / dataArray.length;
          const normalized = Math.min(100, Math.round((avg / 65) * 100));
          setMicLevel(normalized);
          levelRafRef.current = requestAnimationFrame(updateMeter);
        };
        levelRafRef.current = requestAnimationFrame(updateMeter);
      }
    } catch {
      // Ignore if getUserMedia is handled solely by SpeechRecognition
    }
  }, []);

  const stopContinuousRecognition = useCallback(
    (forceReleaseStream = false) => {
      shouldKeepListeningRef.current = false;
      isRecognitionRunningRef.current = false;
      if (restartTimeoutRef.current) {
        clearTimeout(restartTimeoutRef.current);
        restartTimeoutRef.current = null;
      }
      setMicActive(false);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.onerror = null;
          recognitionRef.current.onresult = null;
          recognitionRef.current.stop();
        } catch {}
        recognitionRef.current = null;
      }
      if (forceReleaseStream) {
        stopAudioMeter();
        parallelCaptureRef.current?.destroy();
        parallelCaptureRef.current = null;
      }
    },
    [stopAudioMeter]
  );

  useEffect(() => {
    return () => {
      stopContinuousRecognition(true);
    };
  }, [stopContinuousRecognition]);

  const handleCapturedUtterance = useCallback(
    async (utterance: CapturedUtterance) => {
      try {
        const res = await transcribeUtterance(utterance, {
          apiKey: preferences.apiKey,
          groqApiKey: preferences.groqApiKey,
          timeoutMs: 18000
        });
        const text = (res.transcript || '').trim();
        if (!text) return;

        aiSpokenRef.current = mergeTranscripts(aiSpokenRef.current, text);

        // Audio recorded before the current card started belongs to the previous
        // attempt — never carry a stray word into the next card.
        const startedAt = utterance.startedAtMs ?? Date.now() - utterance.durationMs;
        const isLateUtterance = startedAt < cardStartTimeRef.current;
        const pendingIdx = isLateUtterance ? pendingAttemptIndexRef.current : null;
        if (pendingIdx !== null && attemptsRef.current[pendingIdx]) {
          const updated = attemptsRef.current.map((attempt, idx) => {
            if (idx !== pendingIdx) return attempt;
            const mergedSpoken = mergeTranscripts(attempt.userSpoken, text);
            const { scorePercent, status } = evaluateLocalPhraseMatch(
              attempt.phraseItem.phrase,
              mergedSpoken
            );
            return {
              ...attempt,
              userSpoken: mergedSpoken,
              localScorePercent: Math.max(attempt.localScorePercent, scorePercent),
              localStatus: scorePercent >= attempt.localScorePercent ? status : attempt.localStatus
            };
          });
          attemptsRef.current = updated;
          setAttempts(updated);
          return;
        }

        const mergedCardText = mergeTranscripts(
          mergeTranscripts(carriedCardSpokenRef.current, aiSpokenRef.current),
          currentSpokenRef.current
        );
        currentSpokenRef.current = mergedCardText;
        setLiveSpoken(mergedCardText);
      } catch {
        // Transcription is an additive safety net — never block the drill on it.
      }
    },
    [preferences.apiKey, preferences.groqApiKey]
  );

  const ensureParallelCapture = useCallback(async () => {
    if (parallelCaptureRef.current) return;
    const session = new VoiceCaptureSession({
      getSilenceTimeoutMs: () => 700,
      onUtteranceReady: utterance => {
        void handleCapturedUtterance(utterance);
      },
      onError: () => {
        parallelCaptureRef.current = null;
      }
    });
    parallelCaptureRef.current = session;
    const started = await session.start();
    if (!started) {
      parallelCaptureRef.current = null;
      session.destroy();
    }
  }, [handleCapturedUtterance]);

  const startContinuousRecognition = useCallback(
    (resetTranscripts = true) => {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      // The 16 kHz WAV capture is the guaranteed path — start it even when the
      // browser has no SpeechRecognition, otherwise Android WebView records nothing.
      shouldKeepListeningRef.current = true;
      void ensureParallelCapture();
      if (!SpeechRecognition) {
        setMicActive(false);
        return;
      }

      if (restartTimeoutRef.current) {
        clearTimeout(restartTimeoutRef.current);
        restartTimeoutRef.current = null;
      }

      shouldKeepListeningRef.current = true;
      void ensurePersistentAudioStream();
      void ensureParallelCapture();

      if (resetTranscripts) {
        fullTranscriptRef.current = '';
        cardTranscriptOffsetRef.current = 0;
        carriedCardSpokenRef.current = '';
        currentSpokenRef.current = '';
      }

      // If already actively listening, just keep the existing instance running smoothly
      if (isRecognitionRunningRef.current && recognitionRef.current) {
        setMicActive(true);
        return;
      }

      const launchInstance = () => {
        if (!shouldKeepListeningRef.current) return;
        if (isRecognitionRunningRef.current) return;

        try {
          if (recognitionRef.current) {
            try {
              recognitionRef.current.onend = null;
              recognitionRef.current.onerror = null;
              recognitionRef.current.onresult = null;
              recognitionRef.current.stop();
            } catch {}
            recognitionRef.current = null;
          }

          const recognition = new SpeechRecognition();
          recognitionRef.current = recognition;
          recognition.lang = preferences.accent === 'british' ? 'en-GB' : 'en-US';
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.maxAlternatives = 3;

          recognition.onstart = () => {
            isRecognitionRunningRef.current = true;
            setMicActive(true);
            setMicPermissionPrewarmed(true);
          };

          recognition.onresult = (event: any) => {
            let combined = '';
            for (let i = 0; i < event.results.length; i++) {
              combined += ' ' + String(event.results[i][0].transcript || '');
            }
            const cleanFull = combined.trim();
            fullTranscriptRef.current = cleanFull;
            const newSlice = cleanFull.slice(cardTranscriptOffsetRef.current).trim();
            const mergedCardText = [carriedCardSpokenRef.current, newSlice]
              .filter(Boolean)
              .join(' ')
              .trim();
            currentSpokenRef.current = mergedCardText;
            setLiveSpoken(mergedCardText);
          };

          recognition.onerror = (event: any) => {
            const errCode = String(event?.error || '');
            if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
              shouldKeepListeningRef.current = false;
              isRecognitionRunningRef.current = false;
              setMicActive(false);
            }
            // For 'no-speech', 'aborted', 'network', 'audio-capture', onend will auto-restart
          };

          recognition.onend = () => {
            isRecognitionRunningRef.current = false;
            if (shouldKeepListeningRef.current) {
              // Preserve any words already spoken on the current card before restarting
              carriedCardSpokenRef.current = currentSpokenRef.current;
              fullTranscriptRef.current = '';
              cardTranscriptOffsetRef.current = 0;
              restartTimeoutRef.current = setTimeout(() => {
                if (shouldKeepListeningRef.current && !isRecognitionRunningRef.current) {
                  launchInstance();
                }
              }, 90);
            } else {
              setMicActive(false);
            }
          };

          recognition.start();
          isRecognitionRunningRef.current = true;
          setMicActive(true);
        } catch {
          isRecognitionRunningRef.current = false;
          if (shouldKeepListeningRef.current) {
            restartTimeoutRef.current = setTimeout(() => {
              if (shouldKeepListeningRef.current && !isRecognitionRunningRef.current) {
                launchInstance();
              }
            }, 250);
          } else {
            setMicActive(false);
          }
        }
      };

      launchInstance();
    },
    [preferences.accent, ensurePersistentAudioStream]
  );

  // Automatic Watchdog: if Always-On Mic is enabled or round is active, ensure mic never stays dead
  useEffect(() => {
    const shouldBeActive =
      phase === 'running' ||
      phase === 'countdown_321' ||
      (alwaysOnMic && micPermissionPrewarmed && phase === 'setup');

    if (!shouldBeActive) return;

    const watchdog = setInterval(() => {
      if (shouldKeepListeningRef.current && !isRecognitionRunningRef.current) {
        startContinuousRecognition(false);
      }
    }, 650);

    return () => clearInterval(watchdog);
  }, [phase, alwaysOnMic, micPermissionPrewarmed, startContinuousRecognition]);

  const triggerAiEvaluation = useCallback(
    async (finalAttempts: FastTalkAttemptResult[]) => {
      setIsEvaluatingAi(true);
      try {
        const report = await evaluateFastTalkWithAI({
          items: finalAttempts.map(a => ({
            targetEnglish: a.phraseItem.phrase,
            polishTranslation: a.phraseItem.translation,
            userSpoken: a.userSpoken,
            reactionTimeSec: a.reactionTimeSec,
            localScorePercent: a.localScorePercent
          })),
          challengeMode,
          secondsPerPhrase: timerSec,
          cefrLevel: effectiveLevel,
          uiLanguage: isEn ? 'en' : 'pl',
          apiKey: preferences.apiKey,
          primaryModel: preferences.primaryModel,
          fallbackModel: preferences.fallbackModel,
          aiProvider: preferences.aiProvider,
          groqApiKey: preferences.groqApiKey,
          groqModel: preferences.groqModel
        });

        if (report) {
          setAiReport(report);
          if (Array.isArray(report.evaluations) && report.evaluations.length > 0) {
            setAttempts(prev =>
              prev.map((att, idx) => {
                const found =
                  report.evaluations.find(e => e.index === idx) || report.evaluations[idx];
                if (!found) return att;
                const mergedScore =
                  typeof found.score === 'number'
                    ? Math.max(att.localScorePercent, Math.min(100, Math.round(found.score)))
                    : att.localScorePercent;

                if (mergedScore >= 75) {
                  onPracticePhraseSuccess?.(att.phraseItem.id, att.phraseItem.phrase);
                }

                return {
                  ...att,
                  aiScore: mergedScore,
                  aiStatus: found.status || att.localStatus,
                  aiFeedback: found.feedback,
                  aiNaturalAlternative: found.naturalAlternative
                };
              })
            );
          }
        }
      } finally {
        setIsEvaluatingAi(false);
      }
    },
    [
      challengeMode,
      timerSec,
      effectiveLevel,
      isEn,
      preferences,
      onPracticePhraseSuccess
    ]
  );

  const finishRound = useCallback(
    (finalAttempts: FastTalkAttemptResult[]) => {
      if (!alwaysOnMic) {
        stopContinuousRecognition(true);
      } else {
        // Pause SpeechRecognition during report view unless user keeps talking, or stop STT while keeping permission warm
        stopContinuousRecognition(false);
      }
      setPhase('report');

      const durationMinutes = Math.max(
        1,
        Math.round((Date.now() - roundStartTimeRef.current) / 60000)
      );
      const avgScore =
        finalAttempts.length > 0
          ? Math.round(
              finalAttempts.reduce((acc, item) => acc + item.localScorePercent, 0) /
                finalAttempts.length
            )
          : 0;

      // Update SRS immediately for locally passed phrases
      finalAttempts.forEach(att => {
        if (att.localScorePercent >= 75) {
          onPracticePhraseSuccess?.(att.phraseItem.id, att.phraseItem.phrase);
        }
      });

      onFinishFastTalkSession?.(durationMinutes, avgScore);
      triggerAiEvaluation(finalAttempts);
    },
    [
      alwaysOnMic,
      stopContinuousRecognition,
      onPracticePhraseSuccess,
      onFinishFastTalkSession,
      triggerAiEvaluation
    ]
  );

  const recordCurrentAndAdvance = useCallback(
    (overrideSpoken?: string) => {
      if (advancingLockRef.current) return;
      advancingLockRef.current = true;

      const currentItem = roundPhrases[currentIndex];
      if (!currentItem) {
        advancingLockRef.current = false;
        return;
      }

      const rawSpoken = (
        overrideSpoken !== undefined
          ? overrideSpoken
          : currentSpokenRef.current || manualInputRef.current || ''
      ).trim();

      const elapsedSec = Math.min(
        timerSec,
        Math.max(0.4, Math.round(((Date.now() - cardStartTimeRef.current) / 1000) * 10) / 10)
      );

      const { scorePercent, status } = evaluateLocalPhraseMatch(currentItem.phrase, rawSpoken);

      const newAttempt: FastTalkAttemptResult = {
        phraseItem: currentItem,
        userSpoken: rawSpoken,
        reactionTimeSec: elapsedSec,
        localScorePercent: scorePercent,
        localStatus: status
      };

      const updatedAttempts = [...attemptsRef.current, newAttempt];
      setAttempts(updatedAttempts);

      // Give the parallel 16 kHz buffer a chance to deliver the tail of this
      // utterance; a late transcript upgrades this attempt instead of being lost.
      pendingAttemptIndexRef.current = updatedAttempts.length - 1;
      if (pendingAttemptTimerRef.current) clearTimeout(pendingAttemptTimerRef.current);
      pendingAttemptTimerRef.current = setTimeout(() => {
        pendingAttemptIndexRef.current = null;
      }, 6000);
      parallelCaptureRef.current?.flushCurrentUtterance();
      aiSpokenRef.current = '';

      // Slice transcript offset for the next card while keeping mic continuously open
      cardTranscriptOffsetRef.current = fullTranscriptRef.current.length;
      carriedCardSpokenRef.current = '';
      currentSpokenRef.current = '';
      manualInputRef.current = '';
      setLiveSpoken('');
      setManualInput('');
      setInstantMatchFlash(false);

      // Ensure recognition is still alive for the next card without clicking
      if (!isRecognitionRunningRef.current && shouldKeepListeningRef.current) {
        startContinuousRecognition(false);
      }

      // Pillar 3 (5-25-120 Intra-Session Recall): If user missed (< 70%) and Pillar 3 is active, re-insert phrase +2 cards ahead and/or at end of round!
      let workingPhrases = roundPhrases;
      const retriesForPhrase = intraSessionRetriesRef.current[currentItem.id] || 0;
      if (
        appearance.enablePillar3IntraSessionRecall &&
        scorePercent < 70 &&
        retriesForPhrase < 2
      ) {
        intraSessionRetriesRef.current[currentItem.id] = retriesForPhrase + 1;
        const insertAt =
          retriesForPhrase === 0
            ? Math.min(roundPhrases.length, currentIndex + 3)
            : roundPhrases.length;
        workingPhrases = [
          ...roundPhrases.slice(0, insertAt),
          currentItem,
          ...roundPhrases.slice(insertAt)
        ];
        setRoundPhrases(workingPhrases);
        setRecallIndices(prev => ({ ...prev, [insertAt]: true }));
      }

      if (currentIndex + 1 < workingPhrases.length) {
        if (soundEnabled) {
          playFeedbackTone(status === 'perfect' ? 'success' : 'next');
        }
        setCurrentIndex(prev => prev + 1);
        setTimeLeftMs(timerSec * 1000);
        cardStartTimeRef.current = Date.now();
        setTimeout(() => {
          advancingLockRef.current = false;
        }, 80);
      } else {
        if (soundEnabled) playFeedbackTone('success');
        advancingLockRef.current = false;
        finishRound(updatedAttempts);
      }
    },
    [
      roundPhrases,
      currentIndex,
      timerSec,
      soundEnabled,
      appearance.enablePillar3IntraSessionRecall,
      finishRound,
      startContinuousRecognition
    ]
  );

  // Space / Enter advances the card without waiting for the timer.
  useEffect(() => {
    if (phase !== 'running') return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        clearCardTranscript();
        return;
      }
      if (event.code !== 'Space' && event.key !== 'Enter') return;
      event.preventDefault();
      recordCurrentAndAdvance();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, recordCurrentAndAdvance, clearCardTranscript]);

  // Auto-advance early when user speaks the target phrase accurately
  useEffect(() => {
    if (phase !== 'running' || isPaused || !autoAdvanceOnMatch || advancingLockRef.current) return;
    const currentItem = roundPhrases[currentIndex];
    if (!currentItem) return;

    const candidate = (liveSpoken || manualInput).trim();
    if (!candidate) return;

    const { scorePercent } = evaluateLocalPhraseMatch(currentItem.phrase, candidate);
    if (scorePercent >= 85) {
      setInstantMatchFlash(true);
      const t = setTimeout(() => {
        recordCurrentAndAdvance(candidate);
      }, 380);
      return () => clearTimeout(t);
    }
  }, [
    liveSpoken,
    manualInput,
    phase,
    isPaused,
    autoAdvanceOnMatch,
    roundPhrases,
    currentIndex,
    recordCurrentAndAdvance
  ]);

  // 3-2-1 Pre-start countdown
  useEffect(() => {
    if (phase !== 'countdown_321') return;
    if (preStartCount <= 0) {
      roundStartTimeRef.current = Date.now();
      cardStartTimeRef.current = Date.now();
      // Reset card transcript slice right at GO! while keeping the already-warm microphone running
      cardTranscriptOffsetRef.current = fullTranscriptRef.current.length;
      carriedCardSpokenRef.current = '';
      currentSpokenRef.current = '';
      aiSpokenRef.current = '';
      setLiveSpoken('');
      setTimeLeftMs(timerSec * 1000);
      setPhase('running');
      startContinuousRecognition(false);
      return;
    }
    if (soundEnabled) playFeedbackTone('tick');
    const timer = setTimeout(() => {
      setPreStartCount(c => c - 1);
    }, 750);
    return () => clearTimeout(timer);
  }, [phase, preStartCount, timerSec, soundEnabled, startContinuousRecognition]);

  // Per-phrase high-precision countdown timer (3s / 5s / 10s)
  useEffect(() => {
    if (phase !== 'running' || isPaused) return;

    // 250 ms is enough for a whole-second display; 50 ms meant 20 full re-renders
    // of this 1.9k-line screen per second while a card was on screen.
    const interval = setInterval(() => {
      setTimeLeftMs(prev => (prev <= 250 ? 0 : prev - 250));
    }, 250);

    return () => clearInterval(interval);
  }, [phase, isPaused]);

  // Advance automatically when timeLeftMs hits 0
  useEffect(() => {
    if (phase === 'running' && !isPaused && timeLeftMs <= 0) {
      recordCurrentAndAdvance();
    }
  }, [timeLeftMs, phase, isPaused, recordCurrentAndAdvance]);

  const startNewFastTalkRound = (customSubset?: PhraseItem[]) => {
    let sourcePool: PhraseItem[] = [];

    if (customSubset && customSubset.length > 0) {
      sourcePool = [...customSubset];
    } else {
      const levelPhrases = phrases.filter(p => matchesActivePhraseLevel(p, effectiveLevel));
      if (poolMode === 'all_levels') {
        sourcePool = [...phrases];
      } else if (poolMode === 'unmastered') {
        const unmastered = levelPhrases.filter(p => p.status !== 'Mastered');
        sourcePool =
          unmastered.length >= phraseCount
            ? unmastered
            : levelPhrases.length > 0
            ? levelPhrases
            : [...phrases];
      } else {
        sourcePool = levelPhrases.length > 0 ? levelPhrases : [...phrases];
      }

      // Deduplicate and Fisher-Yates shuffle
      const uniqueMap = new Map<string, PhraseItem>();
      sourcePool.forEach(p => uniqueMap.set(p.id, p));
      const shuffled = Array.from(uniqueMap.values());
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      sourcePool = shuffled.slice(0, phraseCount);
    }

    // Start microphone IMMEDIATELY inside the user's click gesture so the browser never blocks it!
    startContinuousRecognition(true);

    intraSessionRetriesRef.current = {};
    setRecallIndices({});
    setRoundPhrases(sourcePool);
    setCurrentIndex(0);
    setAttempts([]);
    setAiReport(null);
    setLiveSpoken('');
    setManualInput('');
    setIsPaused(false);
    setInstantMatchFlash(false);
    advancingLockRef.current = false;
    setPreStartCount(3);
    setPhase('countdown_321');
  };

  // Pillar 5 ("Espresso 90s"): Auto-launch 5-phrase round immediately when triggered from Dashboard
  useEffect(() => {
    if (autoStartPreset && initialPresetSubset && initialPresetSubset.length > 0) {
      setPhraseCount(5);
      setTimerSec(5);
      startNewFastTalkRound(initialPresetSubset);
      onClearPresetSubset?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartPreset, initialPresetSubset]);

  // Compute summary metrics for report view
  const reportStats = useMemo(() => {
    if (attempts.length === 0) {
      return {
        finalScore: 0,
        passedCount: 0,
        avgReactionSec: 0,
        maxStreak: 0,
        grade: 'C',
        missedPhrases: [] as PhraseItem[]
      };
    }

    let totalScore = 0;
    let passedCount = 0;
    let totalReaction = 0;
    let curStreak = 0;
    let maxStreak = 0;
    const missedPhrases: PhraseItem[] = [];

    for (const att of attempts) {
      const effScore = att.aiScore ?? att.localScorePercent;
      const effStatus = att.aiStatus ?? att.localStatus;
      totalScore += effScore;
      totalReaction += att.reactionTimeSec;

      if (effScore >= 70 || effStatus === 'perfect' || effStatus === 'synonym') {
        passedCount++;
        curStreak++;
        if (curStreak > maxStreak) maxStreak = curStreak;
      } else {
        curStreak = 0;
        missedPhrases.push(att.phraseItem);
      }
    }

    const avgLocalOrMerged = Math.round(totalScore / attempts.length);
    const finalScore = aiReport?.overallAiScore ?? avgLocalOrMerged;
    const avgReactionSec = Math.round((totalReaction / attempts.length) * 10) / 10;

    const grade =
      aiReport?.reflexGrade ||
      (finalScore >= 92
        ? 'A+'
        : finalScore >= 82
        ? 'A'
        : finalScore >= 70
        ? 'B'
        : finalScore >= 55
        ? 'C'
        : 'D');

    return {
      finalScore,
      passedCount,
      avgReactionSec,
      maxStreak,
      grade,
      missedPhrases
    };
  }, [attempts, aiReport]);

  const currentPhrase = roundPhrases[currentIndex];
  const progressRatio = Math.max(0, Math.min(1, timeLeftMs / (timerSec * 1000)));
  const secondsDisplay = (timeLeftMs / 1000).toFixed(1);

  return (
    <div className="space-y-6">
      {/* PHASE 1: SETUP SCREEN */}
      {phase === 'setup' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 text-white flex items-center justify-center shadow-md shrink-0">
                <Zap className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {isEn ? 'Fast-Talk Reflex Challenge' : 'Fast-Talk — Trening Refleksu na Czas'}
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300">
                    {isEn ? `Level ${effectiveLevel}` : `Poziom ${effectiveLevel}`}
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {isEn
                    ? 'Random phrases appear with a strict countdown timer (3s, 5s, or 10s). Speak each phrase in English before time runs out — AI evaluates your accuracy, synonyms, and reflex speed!'
                    : 'Losowe zwroty pojawiają się z zegarem odliczającym czas (3s, 5s lub 10s). Powiedz każdy zwrot po angielsku przed upływem czasu — na koniec AI oceni Twoją poprawność, synonimy i czas reakcji!'}
                </p>
              </div>
            </div>

            {/* Persistent Always-On Microphone Toggle Button in Header */}
            <button
              type="button"
              onClick={() => toggleAlwaysOnMic()}
              className={`px-3.5 py-2.5 rounded-2xl border text-xs font-extrabold flex items-center gap-2 shrink-0 transition-all cursor-pointer ${
                alwaysOnMic
                  ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-emerald-400'
              }`}
            >
              {alwaysOnMic ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                  <Mic className="w-4 h-4" />
                  <span>
                    {isEn
                      ? 'Always-On Mic: ACTIVE (Hands-Free)'
                      : 'Mikrofon na stałe: WŁĄCZONY (Bez klikania)'}
                  </span>
                </>
              ) : (
                <>
                  <MicOff className="w-4 h-4" />
                  <span>
                    {isEn ? 'Enable Always-On Mic' : 'Włącz mikrofon na stałe'}
                  </span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 1. Number of Phrases: 5, 10, 15, 20 */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {isEn ? '1. Number of Phrases in Round' : '1. Liczba zwrotów w serii'}
                </span>
                <span className="text-xs font-extrabold text-indigo-600 dark:text-indigo-400">
                  {phraseCount} {isEn ? 'phrases' : 'zwrotów'}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {([5, 10, 15, 20] as FastTalkCount[]).map(cnt => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setPhraseCount(cnt)}
                    className={`py-2.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                      phraseCount === cnt
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                    }`}
                  >
                    {cnt}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Seconds per Phrase: 3s, 5s, 10s */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {isEn ? '2. Time Limit per Phrase' : '2. Czas na wypowiedzenie zwrotu'}
                </span>
                <span className="text-xs font-extrabold text-amber-600 dark:text-amber-400">
                  {timerSec}s / {isEn ? 'phrase' : 'zwrot'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { sec: 3 as FastTalkTimerSec, labelPl: '3s (Turbo)', labelEn: '3s (Turbo)' },
                    { sec: 5 as FastTalkTimerSec, labelPl: '5s (Standard)', labelEn: '5s (Standard)' },
                    { sec: 10 as FastTalkTimerSec, labelPl: '10s (Spokojny)', labelEn: '10s (Relaxed)' }
                  ]
                ).map(item => (
                  <button
                    key={item.sec}
                    type="button"
                    onClick={() => setTimerSec(item.sec)}
                    className={`py-2.5 px-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                      timerSec === item.sec
                        ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-xs'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-amber-400'
                    }`}
                  >
                    {isEn ? item.labelEn : item.labelPl}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 3. Challenge Mode Selector */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 space-y-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              {isEn
                ? '3. Reflex Training Mode'
                : '3. Tryb wyzwania Fast-Talk (Wybierz jak chcesz ćwiczyć refleks)'}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: 'pl_to_en' as FastTalkChallengeMode,
                    titlePl: '🇵🇱 → 🇬🇧 Polskie znaczenie → Powiedz po angielsku',
                    titleEn: '🇵🇱 → 🇬🇧 Polish Prompt → Speak English',
                    descPl:
                      'Widzisz tylko polskie tłumaczenie i kontekst — musisz błyskawicznie powiedzieć zwrot po angielsku (AI akceptuje też synonimy!)',
                    descEn:
                      'See the Polish meaning and say it in English before time expires (AI also accepts natural synonyms!)'
                  },
                  {
                    id: 'en_speed' as FastTalkChallengeMode,
                    titlePl: '🇬🇧 → 🇬🇧 Angielski zwrot → Szybka wymowa na czas',
                    titleEn: '🇬🇧 → 🇬🇧 English Phrase → Speed Pronunciation',
                    descPl:
                      'Widzisz angielski zwrot i tłumaczenie — ćwicz płynność, dykcję i brak zawahania pod presją czasu',
                    descEn:
                      'See the English phrase and speak it clearly and fluently without hesitation'
                  },
                  {
                    id: 'cloze' as FastTalkChallengeMode,
                    titlePl: '🧩 Podpowiedź pierwszych liter (Memory Reflex)',
                    titleEn: '🧩 First-Letters Hint (Memory Reflex)',
                    descPl:
                      'Widzisz polskie tłumaczenie oraz pierwsze litery angielskich słów (np. L___ t____ b___)',
                    descEn:
                      'See the Polish translation plus first-letter hints of each English word'
                  }
                ]
              ).map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChallengeMode(m.id)}
                  className={`p-3.5 rounded-2xl border text-left transition-all flex flex-col justify-between gap-2 cursor-pointer ${
                    challengeMode === m.id
                      ? 'border-indigo-600 bg-indigo-50/60 dark:bg-indigo-950/40 ring-2 ring-indigo-600/20'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {isEn ? m.titleEn : m.titlePl}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {isEn ? m.descEn : m.descPl}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/* 4. Phrase Pool & Smart Hands-Free Options */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {isEn ? '4. Phrase Source Pool' : '4. Pula losowanych zwrotów'}
                </span>
                <span className="text-[11px] font-semibold text-slate-500">
                  {isEn ? `Pool: ${availablePoolCount}` : `W puli: ${availablePoolCount}`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    {
                      id: 'active_level' as FastTalkPoolMode,
                      labelPl: `Poziom ${effectiveLevel}`,
                      labelEn: `Level ${effectiveLevel}`
                    },
                    {
                      id: 'unmastered' as FastTalkPoolMode,
                      labelPl: 'Nieopanowane',
                      labelEn: 'Unmastered'
                    },
                    {
                      id: 'all_levels' as FastTalkPoolMode,
                      labelPl: 'Wszystkie A1–B2',
                      labelEn: 'All A1–B2'
                    }
                  ]
                ).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPoolMode(p.id)}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      poolMode === p.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {isEn ? p.labelEn : p.labelPl}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 flex flex-col justify-between gap-2.5">
              {/* Permanent Always-On Microphone Option */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Mic className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {isEn
                      ? 'Always-On Microphone (Hands-Free)'
                      : 'Włącz mikrofon na stałe (bez klikania w mikrofon)'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => toggleAlwaysOnMic()}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                    alwaysOnMic
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {alwaysOnMic ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {isEn
                    ? 'Auto-jump when spoken early'
                    : 'Auto-przejście od razu po poprawnej wypowiedzi'}
                </span>
                <button
                  type="button"
                  onClick={() => setAutoAdvanceOnMatch(v => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                    autoAdvanceOnMatch
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {autoAdvanceOnMatch ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {isEn ? 'Audio cue on card change' : 'Sygnał dźwiękowy przy zmianie zwrotu'}
                </span>
                <button
                  type="button"
                  onClick={() => setSoundEnabled(v => !v)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                    soundEnabled
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {soundEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => startNewFastTalkRound()}
            className="w-full py-4 px-6 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-indigo-600 hover:opacity-95 text-white font-extrabold text-sm shadow-lg flex items-center justify-center gap-2.5 transition-all cursor-pointer"
          >
            <Zap className="w-5 h-5" />
            <span>
              {isEn
                ? `Start Fast-Talk (${phraseCount} phrases · ${timerSec}s each · Mic Always-On)`
                : `Rozpocznij Fast-Talk (${phraseCount} zwrotów · po ${timerSec}s · Mikrofon na stałe)`}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* PHASE 2: 3-2-1 COUNTDOWN SCREEN */}
      {phase === 'countdown_321' && (
        <div className="bg-gradient-to-br from-indigo-950 via-slate-900 to-indigo-950 rounded-3xl p-12 text-center text-white border border-indigo-800/60 shadow-xl space-y-4">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-bold">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            <Mic className="w-3.5 h-3.5" />
            <span>
              {isEn
                ? 'Always-On Microphone Active — Hands-Free Mode (no clicking needed)'
                : 'Mikrofon włączony na stałe — tryb Hands-Free (mów bez klikania)'}
            </span>
          </div>
          <div className="text-7xl font-black text-white tabular-nums animate-pulse">
            {preStartCount > 0 ? preStartCount : 'GO!'}
          </div>
          <p className="text-xs text-indigo-200">
            {isEn
              ? `${roundPhrases.length} phrases · ${timerSec} seconds per phrase`
              : `${roundPhrases.length} zwrotów · ${timerSec} sekundy na każdy zwrot`}
          </p>
        </div>
      )}

      {/* PHASE 3: ACTIVE FAST-TALK TIMED CHALLENGE */}
      {phase === 'running' && currentPhrase && (
        <div
          className={`rounded-3xl p-6 sm:p-8 border shadow-md space-y-6 transition-all ${
            instantMatchFlash
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700'
              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800'
          }`}
        >
          {/* Top Bar: Progress & Countdown Timer */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
            <AudioLevelMeter level={micLevel} active={micActive} bars={10} />
              <span className="px-3 py-1 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 text-xs font-extrabold tabular-nums">
                {isEn
                  ? `Phrase ${currentIndex + 1} / ${roundPhrases.length}`
                  : `Zwrot ${currentIndex + 1} z ${roundPhrases.length}`}
              </span>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {currentPhrase.category} · {getPhraseLevel(currentPhrase)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* Countdown Badge */}
              <div
                className={`px-3.5 py-1.5 rounded-xl font-black text-sm flex items-center gap-1.5 tabular-nums transition-colors ${
                  timeLeftMs <= 1200
                    ? 'bg-rose-600 text-white animate-pulse'
                    : timeLeftMs <= 2200
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-slate-900 dark:bg-indigo-600 text-white'
                }`}
              >
                <Clock className="w-4 h-4" />
                <span>{secondsDisplay}s</span>
              </div>

              {/* Pause / Resume */}
              <button
                type="button"
                onClick={() => setIsPaused(p => !p)}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 text-xs font-bold cursor-pointer"
                title={isPaused ? (isEn ? 'Resume' : 'Wznów') : isEn ? 'Pause' : 'Pauza'}
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>

              {/* Sound toggle */}
              <button
                type="button"
                onClick={() => setSoundEnabled(s => !s)}
                className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 text-xs font-bold cursor-pointer"
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Smooth Time Remaining Bar */}
          <div className="w-full h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ease-linear ${
                timeLeftMs <= 1200
                  ? 'bg-rose-600'
                  : timeLeftMs <= 2200
                  ? 'bg-amber-500'
                  : 'bg-indigo-600'
              }`}
              style={{ width: `${progressRatio * 100}%` }}
            />
          </div>

          {/* Prompt Card Content based on Challenge Mode */}
          <div className="py-4 text-center space-y-3">
            {recallIndices[currentIndex] && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[11px] font-extrabold">
                <span>🔄</span>
                <span>
                  {isEn
                    ? 'Pillar 3 (5-25-120 Recall Loop) — Say it right now!'
                    : 'Filar 3 (Pętla 5-25-120) — Powtórka utrwalająca po 25 sekundach!'}
                </span>
              </div>
            )}
            {challengeMode === 'pl_to_en' && (
              <>
                <div className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  {isEn
                    ? 'Say this in English before time runs out!'
                    : 'Powiedz to po angielsku zanim minie czas!'}
                </div>
                <h2 className="fb-phrase-pl text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white leading-snug">
                  „{currentPhrase.translation}”
                </h2>
                <p className="fb-phrase-example text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                  {isEn ? 'Context:' : 'Kontekst:'} {currentPhrase.context}
                </p>
              </>
            )}

            {challengeMode === 'en_speed' && (
              <>
                <div className="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                  {isEn
                    ? 'Speak this English phrase clearly & fast!'
                    : 'Wypowiedz błyskawicznie po angielsku!'}
                </div>
                <h2 className="fb-phrase-en text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white leading-snug">
                  "{currentPhrase.phrase}"
                </h2>
                <p className="fb-phrase-pl text-sm font-medium text-slate-500 dark:text-slate-400">
                  {currentPhrase.translation}
                </p>
              </>
            )}

            {challengeMode === 'cloze' && (
              <>
                <div className="text-xs font-bold uppercase tracking-wider text-teal-600 dark:text-teal-400">
                  {isEn
                    ? 'Complete & speak the English phrase from first-letter hints!'
                    : 'Odgadnij z pierwszych liter i powiedz po angielsku!'}
                </div>
                <h2 className="fb-phrase-pl text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  „{currentPhrase.translation}”
                </h2>
                <div className="fb-phrase-en text-lg sm:text-2xl font-mono font-extrabold text-indigo-600 dark:text-indigo-400 tracking-wide">
                  {maskPhraseForCloze(currentPhrase.phrase)}
                </div>
              </>
            )}
          </div>

          {/* Live Always-On Microphone Recognition Box */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-xs font-bold">
                {micActive ? (
                  <span className="inline-flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-ping" />
                    <Mic className="w-4 h-4" />
                    <span>
                      {isEn
                        ? 'Always-On Microphone listening live (Hands-Free)...'
                        : 'Mikrofon włączony na stałe — nasłuchuje ciągle (bez klikania)...'}
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                    <Mic className="w-4 h-4 animate-pulse" />
                    <span>
                      {isEn
                        ? 'Auto-reconnecting microphone...'
                        : 'Automatyczne wznawianie mikrofonu...'}
                    </span>
                  </span>
                )}

                {/* Live 5-Bar Equalizer */}
                <div className="flex items-end gap-0.5 h-3.5" aria-hidden="true">
                  {[0.4, 0.75, 1.0, 0.8, 0.5].map((weight, idx) => {
                    const barHeight = Math.max(
                      3,
                      Math.min(14, Math.round((micLevel / 100) * 14 * weight) + (micActive ? 4 : 3))
                    );
                    return (
                      <span
                        key={idx}
                        style={{ height: `${barHeight}px` }}
                        className={`w-1 rounded-full transition-[height] duration-75 ${
                          micActive ? 'bg-emerald-500' : 'bg-slate-400'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  toggleAlwaysOnMic(true);
                  startContinuousRecognition(false);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                  alwaysOnMic && micActive
                    ? 'bg-emerald-600 text-white'
                    : 'bg-indigo-600 text-white'
                }`}
              >
                <Mic className="w-3 h-3" />
                <span>
                  {alwaysOnMic && micActive
                    ? isEn
                      ? 'Always-On: ACTIVE'
                      : 'Mikrofon na stałe: AKTYWNY'
                    : isEn
                    ? 'Lock Mic Always-On'
                    : 'Włącz mikrofon na stałe'}
                </span>
              </button>
            </div>

            <div className="min-h-[36px] flex items-center justify-center gap-2 text-center">
              <button
                type="button"
                onClick={clearCardTranscript}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-500 hover:text-rose-600 hover:border-rose-300 cursor-pointer shrink-0"
                title={isEn ? CLEAR_COMMAND_HINT_EN : CLEAR_COMMAND_HINT_PL}
              >
                {isEn ? 'Clear' : 'Wyczyść'} (Esc)
              </button>
              {liveSpoken ? (
                <div className="fb-phrase-en text-base font-bold text-indigo-600 dark:text-indigo-300">
                  "{liveSpoken}"
                </div>
              ) : (
                <div className="text-xs text-slate-400 italic">
                  {isEn
                    ? 'Just speak in English — microphone is permanently open...'
                    : 'Po prostu mów po angielsku — mikrofon jest cały czas włączony...'}
                </div>
              )}
            </div>

            {/* Optional quick keyboard input fallback */}
            <input
              type="text"
              value={manualInput}
              onChange={e => {
                setManualInput(e.target.value);
                manualInputRef.current = e.target.value;
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  recordCurrentAndAdvance();
                }
              }}
              placeholder={
                isEn
                  ? 'Or type your English answer rapidly and press Enter...'
                  : 'Lub wpisz błyskawicznie odpowiedź z klawiatury i naciśnij Enter...'
              }
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 outline-none focus:border-indigo-500"
            />
          </div>

          {/* Bottom Controls: Skip / Got It Next / Finish Early */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => finishRound(attempts)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
            >
              {isEn ? 'End & Generate Report Now' : 'Zakończ i generuj raport'}
            </button>

            <button
              type="button"
              onClick={() => recordCurrentAndAdvance()}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <span>{isEn ? 'Next Phrase Now' : 'Gotowe / Następny zwrot'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* PHASE 4: DETAILED AI & REFLEX FINAL REPORT */}
      {phase === 'report' && (
        <div className="space-y-6">
          {/* Hero Score & Reflex Summary Banner */}
          <div className="bg-gradient-to-br from-indigo-950 via-slate-900 to-indigo-950 rounded-3xl p-6 sm:p-8 text-white shadow-xl space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/30 text-amber-300 text-xs font-bold">
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {isEn
                      ? `Fast-Talk Report (${attempts.length} phrases · ${timerSec}s limit)`
                      : `Raport Końcowy Fast-Talk (${attempts.length} zwrotów · limit ${timerSec}s)`}
                  </span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold">
                  {isEn ? 'Your Speaking Reflex Score' : 'Twój Wynik Refleksu Językowego'}
                </h2>
                {isEvaluatingAi ? (
                  <div className="flex items-center gap-2 text-xs text-teal-300 font-semibold">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {isEn
                        ? 'AI Coach is analyzing your synonyms, grammar, and reaction speed...'
                        : 'Trener AI analizuje Twoje odpowiedzi, synonimy i czas reakcji...'}
                    </span>
                  </div>
                ) : (
                  <p className="text-xs sm:text-sm text-indigo-100/90 max-w-2xl leading-relaxed">
                    {aiReport?.coachSummary ||
                      (isEn
                        ? `You answered ${reportStats.passedCount} out of ${attempts.length} phrases with an average reflex time of ${reportStats.avgReactionSec}s.`
                        : `Zaliczono ${reportStats.passedCount} z ${attempts.length} zwrotów przy średnim czasie reakcji ${reportStats.avgReactionSec}s na zwrot.`)}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-3 self-start sm:self-center shrink-0">
                <div className="bg-white/10 border border-white/15 rounded-2xl px-5 py-3.5 text-center">
                  <div className="text-[11px] text-indigo-200 font-semibold">
                    {isEn ? 'Accuracy' : 'Skuteczność'}
                  </div>
                  <div className="text-3xl font-black text-teal-400 tabular-nums">
                    {reportStats.finalScore}%
                  </div>
                </div>
                <div className="bg-amber-500/20 border border-amber-400/40 rounded-2xl px-5 py-3.5 text-center">
                  <div className="text-[11px] text-amber-200 font-semibold">
                    {isEn ? 'Reflex Grade' : 'Klasa Refleksu'}
                  </div>
                  <div className="text-3xl font-black text-amber-300 tabular-nums">
                    {reportStats.grade}
                  </div>
                </div>
              </div>
            </div>

            {/* 4 Reflex KPI Tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-white/10">
              <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
                <div className="text-[11px] text-indigo-200">
                  {isEn ? 'Passed Phrases' : 'Zaliczone zwroty'}
                </div>
                <div className="text-lg font-extrabold text-white tabular-nums">
                  {reportStats.passedCount} / {attempts.length}
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
                <div className="text-[11px] text-indigo-200">
                  {isEn ? 'Avg Reaction Time' : 'Średni czas reakcji'}
                </div>
                <div className="text-lg font-extrabold text-teal-300 tabular-nums">
                  {reportStats.avgReactionSec}s / {timerSec}s
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
                <div className="text-[11px] text-indigo-200">
                  {isEn ? 'Best Streak' : 'Najlepsza seria z rzędu'}
                </div>
                <div className="text-lg font-extrabold text-amber-300 flex items-center gap-1 tabular-nums">
                  <Flame className="w-4 h-4" />
                  <span>{reportStats.maxStreak}x</span>
                </div>
              </div>
              <div className="p-3 rounded-2xl bg-white/5 border border-white/10">
                <div className="text-[11px] text-indigo-200">
                  {isEn ? 'AI Engine' : 'Silnik Oceny AI'}
                </div>
                <div className="text-xs font-bold text-indigo-200 truncate pt-1">
                  {aiReport?.usedModel || (isEvaluatingAi ? 'Analyzing...' : 'Hybrid AI + STT')}
                </div>
              </div>
            </div>

            {/* AI Strengths & Focus Areas */}
            {aiReport && (aiReport.strengths.length > 0 || aiReport.focusAreas.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                {aiReport.strengths.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-400/30 space-y-1.5">
                    <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isEn ? 'Reflex Strengths' : 'Mocne strony w tej serii'}</span>
                    </div>
                    <ul className="text-xs text-emerald-100/90 space-y-1">
                      {aiReport.strengths.map((s, i) => (
                        <li key={i}>• {s}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {aiReport.focusAreas.length > 0 && (
                  <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-400/30 space-y-1.5">
                    <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{isEn ? 'What to Practice Next' : 'Na co zwrócić uwagę'}</span>
                    </div>
                    <ul className="text-xs text-amber-100/90 space-y-1">
                      {aiReport.focusAreas.map((f, i) => (
                        <li key={i}>• {f}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {/* Action Buttons: Retry Missed vs New Round vs Back to Setup */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setPhase('setup')}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isEn ? 'Change Settings (5/10/15/20 · 3s/5s/10s)' : 'Zmień ustawienia (5/10/15/20 · 3s/5s/10s)'}</span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {reportStats.missedPhrases.length > 0 && (
                  <button
                    type="button"
                    onClick={() => startNewFastTalkRound(reportStats.missedPhrases)}
                    className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {isEn
                        ? `Retry Missed Phrases Only (${reportStats.missedPhrases.length})`
                        : `Powtórz tylko pominięte / błędne (${reportStats.missedPhrases.length})`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => startNewFastTalkRound()}
                  className="px-5 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{isEn ? 'New Random Fast-Talk' : 'Nowa losowa seria Fast-Talk'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Phrase-by-Phrase Breakdown List */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 sm:p-8 border border-slate-200/80 dark:border-slate-800 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {isEn
                ? 'Phrase-by-Phrase AI Verification & Breakdown'
                : 'Szczegółowa analiza każdego zwrotu przez AI'}
            </h3>

            <div className="space-y-3">
              {attempts.map((att, idx) => {
                const effScore = att.aiScore ?? att.localScorePercent;
                const effStatus = att.aiStatus ?? att.localStatus;
                const isGood = effScore >= 75 || effStatus === 'perfect' || effStatus === 'synonym';
                const isPartial = !isGood && effScore >= 40;

                return (
                  <div
                    key={`${att.phraseItem.id}-${idx}`}
                    className={`p-4 rounded-2xl border transition-colors space-y-2.5 ${
                      isGood
                        ? 'bg-emerald-50/50 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-800/60'
                        : isPartial
                        ? 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-800/60'
                        : 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-200/80 dark:border-rose-800/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-extrabold text-slate-400 tabular-nums">
                            #{idx + 1}
                          </span>
                          <span className="fb-phrase-en font-bold text-slate-900 dark:text-white">
                            "{att.phraseItem.phrase}"
                          </span>
                          <span
                            className={`text-[11px] font-bold px-2 py-0.5 rounded-lg inline-flex items-center gap-1 ${
                              isGood
                                ? 'bg-emerald-600 text-white'
                                : isPartial
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-rose-600 text-white'
                            }`}
                          >
                            {isGood ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : isPartial ? (
                              <AlertTriangle className="w-3 h-3" />
                            ) : (
                              <XCircle className="w-3 h-3" />
                            )}
                            <span>
                              {effStatus === 'synonym'
                                ? isEn
                                  ? `Synonym Accepted (${effScore}%)`
                                  : `Synonim zaliczony (${effScore}%)`
                                : `${effScore}%`}
                            </span>
                          </span>
                          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                            ⏱ {att.reactionTimeSec}s
                          </span>
                        </div>

                        <div className="fb-phrase-pl text-xs text-slate-600 dark:text-slate-300">
                          PL: {att.phraseItem.translation}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            speakText(
                              att.phraseItem.phrase,
                              preferences.accent,
                              preferences.speechRate || 0.95,
                              preferences.selectedVoiceURI,
                              preferences.speechPitch
                            )
                          }
                          className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 cursor-pointer"
                          title={isEn ? 'Listen' : 'Posłuchaj wzorca'}
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePhraseStatus(
                              att.phraseItem.id,
                              att.phraseItem.status === 'Mastered' ? 'Learning' : 'Mastered'
                            )
                          }
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 border cursor-pointer ${
                            att.phraseItem.status === 'Mastered'
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <Check className="w-3 h-3" />
                          <span>{isEn ? 'Mastered' : 'Już umiem'}</span>
                        </button>
                      </div>
                    </div>

                    {/* What the user said */}
                    <div className="text-xs flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="font-semibold text-slate-500">
                        {isEn ? 'Your answer:' : 'Twoja wypowiedź:'}
                      </span>
                      {att.userSpoken ? (
                        <span className="font-bold text-slate-900 dark:text-white">
                          "{att.userSpoken}"
                        </span>
                      ) : (
                        <span className="italic text-rose-600 dark:text-rose-400">
                          {isEn
                            ? '(Time expired — no speech detected)'
                            : '(Upłynął czas — brak wypowiedzi)'}
                        </span>
                      )}
                    </div>

                    {/* AI Coach Feedback per Phrase */}
                    {att.aiFeedback && (
                      <div className="p-2.5 rounded-xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <div>{att.aiFeedback}</div>
                          {att.aiNaturalAlternative && (
                            <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">
                              {isEn ? 'Natural alternative:' : 'Alternatywa:'} "
                              {att.aiNaturalAlternative}"
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
