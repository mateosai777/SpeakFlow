import { UtteranceRecorder, transcribeUtterance } from '../services/recordingEngine';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Headphones,
  Play,
  Pause,
  Square,
  SkipForward,
  Mic,
  MicOff,
  Volume2,
  CheckCircle2,
  RotateCcw,
  X,
  Sparkles
} from 'lucide-react';
import { PhraseItem, UserPreferences } from '../types';
import { matchesActivePhraseLevel } from '../data';
import { speakText, sanitizeForSpeech } from '../services/aiService';
import { buildCoachPrompt } from '../utils/coachPrompts';
import { getResolvedAppearance } from '../utils/appearance';
import { isPhraseDueToday } from '../utils/storage';
import { useLanguage } from '../i18n/LanguageContext';

interface HandsFreeAudioCoachModalProps {
  isOpen: boolean;
  onClose: () => void;
  phrases: PhraseItem[];
  preferences: UserPreferences;
  onPracticePhraseSuccess?: (phraseId: string, englishPhrase: string) => void;
  onFinishAudioSession?: (durationMinutes: number) => void;
}

type AudioStepStage = 'idle' | 'speaking_pl' | 'user_turn' | 'speaking_en' | 'echo_turn' | 'completed';

function speakPolishPrompt(textPl: string, rate: number = 1.0): Promise<void> {
  return new Promise(resolve => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTimeout(resolve, 1400);
      return;
    }
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const wordCount = textPl.trim().split(/\s+/).filter(Boolean).length;
    const safety = setTimeout(finish, Math.max(5500, wordCount * 420));
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(sanitizeForSpeech(textPl, { polish: true }));
      utterance.lang = 'pl-PL';
      utterance.rate = Math.max(0.8, Math.min(1.2, rate));
      const voices = window.speechSynthesis.getVoices();
      const plVoice = voices.find(v => v.lang.toLowerCase().startsWith('pl'));
      if (plVoice) utterance.voice = plVoice;
      utterance.onend = () => {
        clearTimeout(safety);
        setTimeout(finish, 180);
      };
      utterance.onerror = () => {
        clearTimeout(safety);
        finish();
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      clearTimeout(safety);
      finish();
    }
  });
}

function speakEnglishModel(
  textEn: string,
  preferences: UserPreferences
): Promise<void> {
  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const safety = setTimeout(finish, 6000);
    speakText(
      textEn,
      preferences.accent,
      preferences.speechRate || 0.95,
      preferences.selectedVoiceURI,
      preferences.speechPitch,
      {
        onEnd: () => {
          clearTimeout(safety);
          setTimeout(finish, 220);
        }
      }
    );
  });
}

function playAudioCoachChime(kind: 'prompt' | 'ding' | 'next') {
  try {
    const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    if (kind === 'ding') {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(783.99, now + 0.08);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.22);
    } else if (kind === 'prompt') {
      osc.frequency.setValueAtTime(440, now);
      gain.gain.setValueAtTime(0.035, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.start(now);
      osc.stop(now + 0.1);
    } else {
      osc.frequency.setValueAtTime(349.23, now);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.start(now);
      osc.stop(now + 0.08);
    }
    setTimeout(() => {
      try {
        ctx.close();
      } catch {}
    }, 280);
  } catch {}
}

export const HandsFreeAudioCoachModal: React.FC<HandsFreeAudioCoachModalProps> = ({
  isOpen,
  onClose,
  phrases,
  preferences,
  onPracticePhraseSuccess,
  onFinishAudioSession
}) => {
  const { lang } = useLanguage();
  const isEn = lang === 'en';
  const appearance = getResolvedAppearance(preferences.appearance);

  const [sessionSize, setSessionSize] = useState<5 | 10 | 15 | 25>(10);
  const [pauseSeconds, setPauseSeconds] = useState<3 | 4 | 6>(4);
  const [readExampleToo, setReadExampleToo] = useState<boolean>(false);
  const [listenWithMic, setListenWithMic] = useState<boolean>(true);

  const [queue, setQueue] = useState<Array<{ item: PhraseItem; isRecallRetry?: boolean }>>([]);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [stage, setStage] = useState<AudioStepStage>('idle');
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [countdownSec, setCountdownSec] = useState<number>(0);
  const [spokenTranscript, setSpokenTranscript] = useState<string>('');
  const [matchedCurrent, setMatchedCurrent] = useState<boolean>(false);
  const [completedCount, setCompletedCount] = useState<number>(0);

  const isRunningRef = useRef<boolean>(false);
  const isPausedRef = useRef<boolean>(false);
  const currentPhraseForLoopRef = useRef<string>('');
  isPausedRef.current = isPaused;
  const recognitionRef = useRef<any>(null);
  const coachRecorderRef = useRef<UtteranceRecorder | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const recallCountMapRef = useRef<Record<string, number>>({});
  const matchedCurrentRef = useRef<boolean>(false);
  const lastPromptTemplateRef = useRef<number>(-1);

  const stopMic = useCallback(() => {
    coachRecorderRef.current?.cancel();
    coachRecorderRef.current = null;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
    }
  }, []);

  const stopAllAudio = useCallback(() => {
    isRunningRef.current = false;
    stopMic();
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }, [stopMic]);

  useEffect(() => {
    if (!isOpen) {
      stopAllAudio();
      setStage('idle');
    }
    return () => {
      stopAllAudio();
    };
  }, [isOpen, stopAllAudio]);

  const startBackgroundMicForTarget = useCallback(
    (targetPhrase: string, phraseId: string) => {
      if (!listenWithMic) return;
      stopMic();

      const targetWords = targetPhrase
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);

      const listenOnce = async () => {
        const recorder = new UtteranceRecorder();
        coachRecorderRef.current = recorder;

        const started = await recorder.start({
          silenceTimeoutMs: 1500,
          onUtterance: async utterance => {
            coachRecorderRef.current = null;
            try {
              const res = await transcribeUtterance(utterance, {
                apiKey: preferences.apiKey,
                groqApiKey: preferences.groqApiKey
              });
              const clean = (res.transcript || '').trim();
              if (clean) {
                setSpokenTranscript(clean);
                const spokenWords = new Set(
                  clean
                    .toLowerCase()
                    .replace(/[^a-z0-9\s]/g, ' ')
                    .split(/\s+/)
                    .filter(Boolean)
                );
                const hits = targetWords.filter(w => spokenWords.has(w)).length;
                const ratio = targetWords.length > 0 ? hits / targetWords.length : 0;
                if (ratio >= 0.7 && !matchedCurrentRef.current) {
                  matchedCurrentRef.current = true;
                  setMatchedCurrent(true);
                  playAudioCoachChime('ding');
                  onPracticePhraseSuccess?.(phraseId, targetPhrase);
                }
              }
            } catch {
              // transcription failure must not kill the coach loop
            }
            if (isRunningRef.current) {
              setTimeout(() => {
                if (isRunningRef.current) void listenOnce();
              }, 150);
            }
          },
          onError: () => {
            coachRecorderRef.current = null;
          }
        });

        if (!started) coachRecorderRef.current = null;
      };

      void listenOnce();
    },
    [
      listenWithMic,
      preferences.apiKey,
      preferences.groqApiKey,
      stopMic,
      onPracticePhraseSuccess
    ]
  );

  const waitSecondsWithPauseSupport = async (seconds: number) => {
    let remainingHalfSteps = seconds * 2;
    setCountdownSec(seconds);
    while (remainingHalfSteps > 0 && isRunningRef.current) {
      await new Promise(r => setTimeout(r, 500));
      if (!isRunningRef.current) return;
      if (isPausedRef.current) continue;
      remainingHalfSteps -= 1;
      setCountdownSec(Math.ceil(remainingHalfSteps / 2));
    }
  };

  /** Waits for the learner: stops early as soon as the target phrase matches. */
  const waitForAttempt = useCallback(async (maxMs: number) => {
    let remaining = maxMs;
    const step = 250;
    setCountdownSec(Math.ceil(remaining / 1000));
    while (remaining > 0 && isRunningRef.current && !matchedCurrentRef.current) {
      await new Promise(r => setTimeout(r, step));
      if (!isRunningRef.current) break;
      if (isPausedRef.current) continue;
      remaining -= step;
      setCountdownSec(Math.max(0, Math.ceil(remaining / 1000)));
    }
    return matchedCurrentRef.current;
  }, []);

  /** Narrator asks the learner to repeat: instruction in app language, model in English. */
  const requestRepeat = useCallback(
    async (attempt: 1 | 2) => {
      setStage('speaking_en');
      stopMic();
      if (lang === 'en') {
        await speakEnglishModel(attempt === 1 ? 'Listen and repeat.' : 'One more time. Listen and repeat.', preferences);
      } else {
        await speakPolishPrompt(attempt === 1 ? 'Posłuchaj i powtórz.' : 'Jeszcze raz. Posłuchaj i powtórz.', 1.02);
      }
      if (!isRunningRef.current) return;
      await speakEnglishModel(currentPhraseForLoopRef.current || '', preferences);
      if (!isRunningRef.current) return;
    },
    [lang, preferences, stopMic]
  );

  const quoteAttempt = useCallback(async () => {
    if (lang === 'en') {
      await speakEnglishModel('Great, that was correct!', preferences);
    } else {
      await speakPolishPrompt('Świetnie! Poprawnie.', 1.02);
    }
  }, [lang, preferences]);

  const markMissed = useCallback(async () => {
    if (lang === 'en') {
      await speakEnglishModel('Remember this phrase:', preferences);
    } else {
      await speakPolishPrompt('Zapamiętaj to zdanie:', 1.02);
    }
    if (!isRunningRef.current) return;
    await speakEnglishModel(currentPhraseForLoopRef.current || '', preferences);
  }, [lang, preferences]);

  const buildInitialQueue = () => {
    const levelPool = phrases.filter(p => matchesActivePhraseLevel(p, preferences.level));
    const duePool = levelPool.filter(p => isPhraseDueToday(p) && p.status !== 'Mastered');
    const unmasteredPool = levelPool.filter(p => p.status !== 'Mastered');
    const basePool =
      duePool.length >= sessionSize
        ? duePool
        : unmasteredPool.length >= sessionSize
        ? unmasteredPool
        : levelPool.length > 0
        ? levelPool
        : phrases;

    const shuffled = [...basePool];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled.slice(0, sessionSize).map(item => ({ item, isRecallRetry: false }));
  };

  const runLoopFromIndex = useCallback(
    async (
      currentQueue: Array<{ item: PhraseItem; isRecallRetry?: boolean }>,
      startIdx: number
    ) => {
      let workingQueue = [...currentQueue];
      let idx = startIdx;

      while (idx < workingQueue.length && isRunningRef.current) {
        if (isPausedRef.current) {
          await new Promise(r => setTimeout(r, 350));
          continue;
        }

        const entry = workingQueue[idx];
        const phraseItem = entry.item;
        setCurrentIndex(idx);
        setSpokenTranscript('');
        setMatchedCurrent(false);
        matchedCurrentRef.current = false;

        // STEP 1: Polish prompt (TTS pl-PL) — randomized phrasing, punctuation stripped
        setStage('speaking_pl');
        stopMic();
        const promptLang: 'pl' | 'en' = lang === 'en' ? 'en' : 'pl';
        const prompt = buildCoachPrompt({
          lang: promptLang,
          translation: phraseItem.translation,
          isRetry: Boolean(entry.isRecallRetry),
          avoidIndex: lastPromptTemplateRef.current,
        });
        lastPromptTemplateRef.current = prompt.templateIndex;
        if (promptLang === 'en') {
          await speakEnglishModel(prompt.text, preferences);
        } else {
          await speakPolishPrompt(prompt.text, 1.02);
        }
        if (!isRunningRef.current) return;

        // STEP 2: ask and wait for the answer
        currentPhraseForLoopRef.current = phraseItem.phrase;
        setStage('user_turn');
        playAudioCoachChime('prompt');
        startBackgroundMicForTarget(phraseItem.phrase, phraseItem.id);
        const firstAttemptOk = await waitForAttempt(Math.max(6000, pauseSeconds * 1000));
        if (!isRunningRef.current) return;

        let finalOk = firstAttemptOk;
        let repeatsUsed = 0;

        // Up to two repeat requests; never a third.
        while (!finalOk && repeatsUsed < 2 && isRunningRef.current) {
          repeatsUsed += 1;
          stopMic();
          await requestRepeat(repeatsUsed as 1 | 2);
          if (!isRunningRef.current) return;
          setStage('user_turn');
          startBackgroundMicForTarget(phraseItem.phrase, phraseItem.id);
          finalOk = await waitForAttempt(6000);
          if (!isRunningRef.current) return;
        }

        if (finalOk) {
          stopMic();
          await quoteAttempt();
          if (!isRunningRef.current) return;
        } else {
          // Pillar 3 (5-25-120 Intra-Session Recall): re-insert +3 cards later once.
          const retriesSoFar = recallCountMapRef.current[phraseItem.id] || 0;
          if (
            appearance.enablePillar3IntraSessionRecall &&
            listenWithMic &&
            retriesSoFar < 1
          ) {
            recallCountMapRef.current[phraseItem.id] = retriesSoFar + 1;
            const insertPos = Math.min(workingQueue.length, idx + 3);
            workingQueue = [
              ...workingQueue.slice(0, insertPos),
              { item: phraseItem, isRecallRetry: true },
              ...workingQueue.slice(insertPos)
            ];
            setQueue(workingQueue);
          }
          await markMissed();
          if (!isRunningRef.current) return;
        }

        // STEP 3: show the phrase once more with the example, then move on
        setStage('speaking_en');
        stopMic();
        if (readExampleToo && phraseItem.example) {
          await speakEnglishModel(phraseItem.example, preferences);
          if (!isRunningRef.current) return;
        }
        await waitSecondsWithPauseSupport(1);
        stopMic();
        if (!isRunningRef.current) return;

        setCompletedCount(c => c + 1);
        idx += 1;
      }

      if (isRunningRef.current) {
        isRunningRef.current = false;
        setStage('completed');
        const elapsedMin = Math.max(1, Math.round((Date.now() - startTimeRef.current) / 60000));
        onFinishAudioSession?.(elapsedMin);
      }
    },
    [
      pauseSeconds,
      readExampleToo,
      listenWithMic,
      preferences,
      appearance.enablePillar3IntraSessionRecall,
      startBackgroundMicForTarget,
      stopMic,
      onFinishAudioSession
    ]
  );

  const handleStartAudioCoach = () => {
    stopAllAudio();
    const initialQ = buildInitialQueue();
    recallCountMapRef.current = {};
    setQueue(initialQ);
    setCurrentIndex(0);
    setCompletedCount(0);
    setIsPaused(false);
    isPausedRef.current = false;
    startTimeRef.current = Date.now();
    isRunningRef.current = true;
    void runLoopFromIndex(initialQ, 0);
  };

  const handleSkipNext = () => {
    if (!isRunningRef.current || currentIndex + 1 >= queue.length) return;
    stopAllAudio();
    isRunningRef.current = true;
    void runLoopFromIndex(queue, currentIndex + 1);
  };

  if (!isOpen) return null;

  const activeEntry = queue[currentIndex];
  const activePhrase = activeEntry?.item;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-xl w-full p-6 sm:p-7 shadow-2xl space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-teal-500 text-white flex items-center justify-center shadow-md shrink-0">
              <Headphones className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {isEn
                    ? '🎧 Pocket Audio Coach (Pimsleur Mode)'
                    : '🎧 Słuchawki w Kieszeni (Audio Coach — Styl Pimsleur)'}
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isEn
                  ? 'Put your phone in your pocket: Polish prompt → pause for your answer → English native model → repeat echo.'
                  : 'Schowaj telefon do kieszeni: Pytanie PL → Pauza na Twoją odpowiedź → Wzorzec EN → Echo powtórzeniowe.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopAllAudio();
              onClose();
            }}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Setup screen */}
        {stage === 'idle' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {isEn ? '1. Number of Phrases' : '1. Liczba zwrotów w pętli audio'}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {([5, 10, 15, 25] as const).map(n => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setSessionSize(n)}
                      className={`py-2 rounded-xl text-xs font-extrabold border cursor-pointer ${
                        sessionSize === n
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 space-y-2">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  {isEn ? '2. Time for Your Answer' : '2. Czas na Twoją odpowiedź (pauza)'}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([3, 4, 6] as const).map(sec => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setPauseSeconds(sec)}
                      className={`py-2 rounded-xl text-xs font-extrabold border cursor-pointer ${
                        pauseSeconds === sec
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Mic className="w-4 h-4 text-emerald-500" />
                  <span>
                    {isEn
                      ? 'Always-On Background Mic + Ding on Match'
                      : 'Ciągły mikrofon w tle + dźwięk Ding! po trafieniu'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setListenWithMic(v => !v)}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${
                    listenWithMic
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {listenWithMic ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-indigo-500" />
                  <span>
                    {isEn
                      ? 'Also read full example sentence'
                      : 'Czytaj także pełne zdanie przykładowe po angielsku'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setReadExampleToo(v => !v)}
                  className={`px-3 py-1 rounded-lg text-xs font-extrabold cursor-pointer ${
                    readExampleToo
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {readExampleToo ? 'ON' : 'OFF'}
                </button>
              </div>

              {appearance.enablePillar3IntraSessionRecall && (
                <div className="text-[11px] text-teal-700 dark:text-teal-300 font-semibold flex items-center gap-1.5 pt-1">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isEn
                      ? 'Pillar 3 Active (5-25-120 Loop): Missed phrases automatically return 2 cards later!'
                      : 'Filar 3 Aktywny (Pętla 5-25-120): Pominięty zwrot automatycznie wróci po 2 kartach!'}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleStartAudioCoach}
              className="w-full py-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-teal-500 hover:opacity-95 text-white font-extrabold text-sm flex items-center justify-center gap-2.5 shadow-lg cursor-pointer"
            >
              <Play className="w-5 h-5" />
              <span>
                {isEn
                  ? 'Start Hands-Free Audio Coach (Zero Screen Needed)'
                  : 'Uruchom Audio Coach (Zero klikania i patrzenia w ekran)'}
              </span>
            </button>
          </div>
        )}

        {/* Active Audio Loop Screen */}
        {stage !== 'idle' && stage !== 'completed' && activePhrase && (
          <div className="space-y-5">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
              <span>
                {isEn ? 'Phrase' : 'Zwrot'} {currentIndex + 1} / {queue.length}
              </span>
              {activeEntry?.isRecallRetry && (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[11px] font-extrabold">
                  🔄 {isEn ? '5-25-120 Recall Loop' : 'Powtórka 5-25-120'}
                </span>
              )}
              <span>
                {isEn ? 'Level' : 'Poziom'} {activePhrase.level || preferences.level}
              </span>
            </div>

            {/* Stage Indicator */}
            <div className="p-6 rounded-3xl bg-slate-950 text-white text-center space-y-4 border border-slate-800">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-extrabold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                {stage === 'speaking_pl' && (
                  <>
                    <Volume2 className="w-4 h-4 animate-pulse" />
                    <span>{isEn ? 'Narrator asks — listen…' : 'Lektor pyta — słuchaj…'}</span>
                  </>
                )}
                {stage === 'user_turn' && (
                  <>
                    <Mic className="w-4 h-4 text-emerald-400 animate-ping" />
                    <span>
                      {isEn
                        ? `YOUR TURN! Speak in English (${countdownSec}s)`
                        : `TWOJA KOLEJ! Powiedz po angielsku (${countdownSec}s)`}
                    </span>
                  </>
                )}
                {stage === 'speaking_en' && (
                  <>
                    <Volume2 className="w-4 h-4 text-teal-400 animate-pulse" />
                    <span>
                      {isEn ? 'Narrator repeats the model — listen and repeat…' : 'Lektor powtarza wzorzec — posłuchaj i powtórz…'}
                    </span>
                  </>
                )}
                {stage === 'echo_turn' && (
                  <>
                    <Headphones className="w-4 h-4 text-amber-400 animate-bounce" />
                    <span>
                      {isEn
                        ? `4/4 ECHO: Repeat after the speaker (${countdownSec}s)`
                        : `4/4 ECHO: Powtórz na głos za lektorem (${countdownSec}s)`}
                    </span>
                  </>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-lg sm:text-xl font-bold text-amber-300">
                  "{activePhrase.translation}"
                </div>
                {(stage === 'speaking_en' || stage === 'echo_turn' || matchedCurrent) && (
                  <div className="text-xl sm:text-2xl font-extrabold text-emerald-400 pt-1">
                    "{activePhrase.phrase}"
                  </div>
                )}
              </div>

              {listenWithMic && (
                <div className="pt-2 text-xs text-slate-300 flex items-center justify-center gap-2">
                  {matchedCurrent ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                      <CheckCircle2 className="w-4 h-4" />
                      {isEn ? 'Matched! Great pronunciation' : 'Zaliczone głosem! Świetnie'}
                    </span>
                  ) : (
                    <span className="text-slate-400">
                      {spokenTranscript
                        ? `🎙️ "${spokenTranscript}"`
                        : isEn
                        ? '🎙️ Microphone listening hands-free...'
                        : '🎙️ Mikrofon słucha w tle bez klikania...'}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Hands-Free Controls */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setIsPaused(p => !p)}
                className="flex-1 py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                {isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                <span>{isPaused ? (isEn ? 'Resume' : 'Wznów') : isEn ? 'Pause' : 'Pauza'}</span>
              </button>
              <button
                type="button"
                onClick={handleSkipNext}
                className="flex-1 py-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
              >
                <SkipForward className="w-4 h-4" />
                <span>{isEn ? 'Next Phrase' : 'Następny zwrot'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopAllAudio();
                  setStage('idle');
                }}
                className="py-3 px-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Square className="w-4 h-4" />
                <span>Stop</span>
              </button>
            </div>
          </div>
        )}

        {/* Completed Screen */}
        {stage === 'completed' && (
          <div className="text-center space-y-4 py-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h4 className="text-xl font-extrabold text-slate-900 dark:text-white">
              {isEn ? 'Audio Coach Session Complete!' : 'Sesja Audio Coach Ukończona!'}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {isEn
                ? `You practiced ${completedCount} spoken phrases hands-free using the Pimsleur recall method.`
                : `Przećwiczono ${completedCount} zwrotów głosem bez użycia rąk metodą słuchawkową Pimsleur.`}
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleStartAudioCoach}
                className="px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{isEn ? 'Start Another Loop' : 'Kolejna pętla audio'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                {isEn ? 'Close' : 'Zamknij'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
