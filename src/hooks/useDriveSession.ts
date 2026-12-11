/** React binding for DriveSession: real TTS, real recorder, persisted history. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { speakText, stopSpeaking } from '../services/aiService';
import { UtteranceRecorder, transcribeUtterance } from '../services/recordingEngine';
import { DriveSession, driveSummaryText } from '../services/driveSession';
import { buildDriveItems, appendDriveHistory, loadDriveConfig, saveDriveConfig } from '../services/driveStorage';
import {
  playDriveEarcon,
  acquireWakeLock,
  releaseWakeLock,
  setMediaSession,
  registerMediaHandlers,
  startDriveForeground,
  stopDriveForeground,
  initDriveAndroidBridge
} from '../services/driveAudio';
import {
  DEFAULT_DRIVE_CONFIG,
  type DriveConfig,
  type DriveMode,
  type DrivePublicState,
  type DriveSessionResult
} from '../types/drive';
import type { PhraseItem, UserPreferences } from '../types';

const IDLE: DrivePublicState = {
  phase: 'idle',
  index: 0,
  total: 0,
  attempt: 0,
  promptPl: '',
  english: '',
  heard: '',
  micLevel: 0,
  deadlineAt: 0
};

interface Options {
  preferences: UserPreferences;
  phrases: PhraseItem[];
  onPracticePhraseSuccess?: (phraseId: string, englishPhrase: string) => void;
}

/** Median RMS of 2 s of silence, clamped to a sane VAD floor. */
async function measureNoiseFloor(): Promise<number | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) {
      stream.getTracks().forEach(track => track.stop());
      return null;
    }
    const ctx = new Ctx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    const samples: number[] = [];
    const started = Date.now();
    while (Date.now() - started < 2000) {
      analyser.getFloatTimeDomainData(buffer);
      let sum = 0;
      for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
      samples.push(Math.sqrt(sum / buffer.length));
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    stream.getTracks().forEach(track => track.stop());
    void ctx.close();
    if (samples.length === 0) return null;
    samples.sort((a, b) => a - b);
    const median = samples[Math.floor(samples.length / 2)];
    return Math.min(0.03, Math.max(0.0045, median * 2.2));
  } catch {
    return null;
  }
}

export function useDriveSession({ preferences, phrases, onPracticePhraseSuccess }: Options) {
  const [state, setState] = useState<DrivePublicState>(IDLE);
  const [configState, setConfigState] = useState<DriveConfig>(() => loadDriveConfig());
  const [history, setHistory] = useState<DriveSessionResult[]>([]);

  const stateRef = useRef<DrivePublicState>(IDLE);
  const configRef = useRef<DriveConfig>(configState);
  const sessionRef = useRef<DriveSession | null>(null);
  const recorderRef = useRef<UtteranceRecorder | null>(null);
  const pendingSpeakResolve = useRef<(() => void) | null>(null);
  const pendingListenResolve = useRef<((value: { transcript: string } | null) => void) | null>(null);
  const noiseFloorRef = useRef<number | null>(null);

  const accent = preferences.accent === 'british' ? 'british' : 'american';

  const settleSpeech = () => {
    const resolve = pendingSpeakResolve.current;
    pendingSpeakResolve.current = null;
    resolve?.();
  };

  const speak = useCallback(
    (text: string, rate: number) =>
      new Promise<void>(resolve => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          pendingSpeakResolve.current = null;
          resolve();
        };
        pendingSpeakResolve.current = done;
        const timer = setTimeout(done, 15000);
        speakText(text, accent, rate, '', undefined, {
          onEnd: () => {
            clearTimeout(timer);
            done();
          },
          onError: () => {
            clearTimeout(timer);
            done();
          }
        });
      }),
    [accent]
  );

  const stopListening = useCallback(() => {
    const resolve = pendingListenResolve.current;
    pendingListenResolve.current = null;
    resolve?.(null);
    recorderRef.current?.cancel();
    recorderRef.current = null;
  }, []);

  const listen = useCallback(
    ({ maxMs, onLevel }: { maxMs: number; onLevel?: (level: number) => void }) =>
      new Promise<{ transcript: string } | null>(resolve => {
        stopListening();
        let settled = false;
        const finish = (value: { transcript: string } | null) => {
          if (settled) return;
          settled = true;
          pendingListenResolve.current = null;
          clearTimeout(timer);
          recorderRef.current?.cancel();
          recorderRef.current = null;
          onLevel?.(0);
          resolve(value);
        };
        pendingListenResolve.current = finish;

        const recorder = new UtteranceRecorder();
        recorderRef.current = recorder;
        const timer = setTimeout(() => finish(null), maxMs + 3000);

        void recorder
          .start({
            silenceTimeoutMs: 1400,
            noiseFloor: noiseFloorRef.current ?? undefined,
            onLevel,
            onUtterance: async utterance => {
              if (settled) return;
              try {
                const result = await transcribeUtterance(utterance, {
                  apiKey: preferences.apiKey,
                  groqApiKey: preferences.groqApiKey,
                  timeoutMs: 15000
                });
                finish({ transcript: String(result?.transcript || '').trim() });
              } catch {
                finish(null);
              }
            },
            onError: () => finish(null)
          })
          .then(started => {
            if (!started) finish(null);
          });
      }),
    [preferences.apiKey, preferences.groqApiKey, stopListening]
  );

  const start = useCallback(
    async (mode?: DriveMode, limit?: number) => {
      stopSpeaking();
      settleSpeech();
      const activeMode = mode || configRef.current.mode;
      const items = buildDriveItems(phrases, activeMode, preferences.level || 'A2', limit || 10);
      if (items.length === 0) return;

      if (configRef.current.noiseCalibration) {
        noiseFloorRef.current = await measureNoiseFloor();
      } else {
        noiseFloorRef.current = null;
      }

      startDriveForeground();
      const session = new DriveSession({
        speakPl: (text, rate) => speak(text, rate),
        speakEn: (text, rate) => speak(text, rate),
        listen,
        stopListening,
        cancelSpeech: () => {
          settleSpeech();
          stopSpeaking();
        },
        chime: playDriveEarcon,
        now: () => Date.now(),
        onState: next => {
          stateRef.current = next;
          setState(next);
          if (next.phase === 'answer' || next.phase === 'prompt' || next.phase === 'correct') {
            void acquireWakeLock();
          } else {
            releaseWakeLock();
          }
          setMediaSession({
            title: `SpeakFlow — ${Math.min(next.index + 1, Math.max(next.total, 1))}/${next.total || 1}`,
            artist: next.phase === 'answer' ? 'Twoja kolej' : 'Tryb Samochodowy'
          });
        },
        onFinish: result => {
          setHistory(appendDriveHistory(result));
          stopDriveForeground();
          releaseWakeLock();
          result.items.forEach(item => {
            if (item.result !== 'missed') {
              const phrase = items.find(candidate => candidate.phraseId === item.phraseId);
              if (phrase) onPracticePhraseSuccess?.(item.phraseId, phrase.english);
            }
          });
          void speak(driveSummaryText(result), 0.95);
        }
      });

      sessionRef.current = session;
      await session.start(items, { ...configRef.current, mode: activeMode });
    },
    [listen, onPracticePhraseSuccess, phrases, preferences.level, speak, stopListening]
  );

  const stop = useCallback(() => {
    sessionRef.current?.stop();
    stopListening();
    stopSpeaking();
    stopDriveForeground();
    releaseWakeLock();
  }, [stopListening]);

  /** Leaves the summary screen (does not touch a finished session). */
  const dismiss = useCallback(() => {
    sessionRef.current = null;
    stateRef.current = IDLE;
    setState(IDLE);
  }, []);

  const pause = useCallback((reason: 'call' | 'noisy' | 'manual' | 'hidden') => {
    sessionRef.current?.pause(reason);
  }, []);

  const resume = useCallback(() => {
    sessionRef.current?.resume();
  }, []);

  const skip = useCallback(() => sessionRef.current?.skip(), []);
  const repeatPrompt = useCallback(() => sessionRef.current?.repeatPrompt(), []);

  const updateConfig = useCallback((patch: Partial<DriveConfig>) => {
    setConfigState(prev => {
      const next = { ...prev, ...patch };
      configRef.current = next;
      saveDriveConfig(next);
      sessionRef.current?.updateConfig(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const cleanupMedia = registerMediaHandlers({
      next: () => sessionRef.current?.skip(),
      previous: () => sessionRef.current?.repeatPrompt(),
      pause: () => sessionRef.current?.pause('manual'),
      play: () => sessionRef.current?.resume()
    });
    const cleanupBridge = initDriveAndroidBridge({
      onPause: reason => {
        if (configRef.current.autoPauseOnCall) sessionRef.current?.pause(reason);
      },
      onResume: () => sessionRef.current?.resume()
    });
    return () => {
      cleanupMedia();
      cleanupBridge();
      // Leaving the tab must not leave a ghost session talking in the car.
      sessionRef.current?.stop();
      sessionRef.current = null;
      pendingListenResolve.current?.(null);
      settleSpeech();
      stopListening();
      stopSpeaking();
      releaseWakeLock();
      stopDriveForeground();
    };
  }, [settleSpeech, stopListening]);

  return {
    state,
    config: configState,
    history,
    micLevel: state.micLevel,
    start,
    stop,
    dismiss,
    pause,
    resume,
    skip,
    repeatPrompt,
    updateConfig
  };
}

export default useDriveSession;
