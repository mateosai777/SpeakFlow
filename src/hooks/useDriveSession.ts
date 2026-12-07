/** React binding for DriveSession: real TTS, real recorder, persisted history. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { speakText, stopSpeaking } from '../services/aiService';
import { UtteranceRecorder, transcribeUtterance } from '../services/recordingEngine';
import { DriveSession } from '../services/driveSession';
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
import { DEFAULT_DRIVE_CONFIG, type DriveConfig, type DriveMode, type DrivePublicState, type DriveSessionResult } from '../types/drive';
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

export function useDriveSession({ preferences, phrases, onPracticePhraseSuccess }: Options) {
  const [state, setState] = useState<DrivePublicState>(IDLE);
  const [config, setConfigState] = useState<DriveConfig>(() => loadDriveConfig());
  const [history, setHistory] = useState<DriveSessionResult[]>([]);
  const sessionRef = useRef<DriveSession | null>(null);
  const recorderRef = useRef<UtteranceRecorder | null>(null);
  const speechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const accent = preferences.accent === 'british' ? 'british' : 'american';

  const cancelSpeechTimer = () => {
    if (speechTimerRef.current) {
      clearTimeout(speechTimerRef.current);
      speechTimerRef.current = null;
    }
  };

  const speak = useCallback(
    (text: string, rate: number) =>
      new Promise<void>(resolve => {
        cancelSpeechTimer();
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          cancelSpeechTimer();
          resolve();
        };
        speechTimerRef.current = setTimeout(done, 15000);
        speakText(text, accent, rate, '', undefined, { onEnd: done, onError: done });
      }),
    [accent]
  );

  const stopListening = useCallback(() => {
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
          clearTimeout(timer);
          stopListening();
          onLevel?.(0);
          resolve(value);
        };

        const recorder = new UtteranceRecorder();
        recorderRef.current = recorder;
        const timer = setTimeout(() => finish(null), maxMs + 4000);

        void recorder
          .start({
            silenceTimeoutMs: 1400,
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

  const buildDeps = useCallback(
    (onFinish: (result: DriveSessionResult) => void) => ({
      speakPl: (text: string, rate: number) => speak(text, rate),
      speakEn: (text: string, rate: number) => speak(text, rate),
      listen,
      stopListening,
      cancelSpeech: () => {
        cancelSpeechTimer();
        stopSpeaking();
      },
      chime: playDriveEarcon,
      now: () => Date.now(),
      onState: (next: DrivePublicState) => {
        setState(next);
        if (next.phase === 'answer' || next.phase === 'prompt' || next.phase === 'correct') void acquireWakeLock();
        else releaseWakeLock();
        setMediaSession({
          title: `SpeakFlow — ${Math.min(next.index + 1, Math.max(next.total, 1))}/${next.total || 1}`,
          artist: next.phase === 'answer' ? 'Twoja kolej' : 'Tryb Samochodowy'
        });
      },
      onFinish
    }),
    [listen, speak, stopListening]
  );

  const start = useCallback(
    async (mode?: DriveMode, limit?: number) => {
      stopSpeaking();
      const items = buildDriveItems(phrases, mode || config.mode, preferences.level || 'A2', limit || 10);
      if (items.length === 0) return;

      startDriveForeground();
      const session = new DriveSession(
        buildDeps(result => {
          setHistory(appendDriveHistory(result));
          stopDriveForeground();
          releaseWakeLock();
          result.items.forEach(item => {
            if (item.result !== 'missed') {
              const phrase = items.find(candidate => candidate.phraseId === item.phraseId);
              if (phrase) onPracticePhraseSuccess?.(item.phraseId, phrase.english);
            }
          });
          stopSpeaking();
        })
      );
      sessionRef.current = session;
      await session.start(items, { mode: mode || config.mode });
    },
    [buildDeps, config.mode, onPracticePhraseSuccess, phrases, preferences.level]
  );

  const stop = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    stopListening();
    stopSpeaking();
    stopDriveForeground();
    releaseWakeLock();
    setState(IDLE);
  }, [stopListening]);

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
      onPause: reason => sessionRef.current?.pause(reason),
      onResume: () => sessionRef.current?.resume()
    });
    return () => {
      cleanupMedia();
      cleanupBridge();
      stopListening();
      stopSpeaking();
      releaseWakeLock();
    };
  }, [stopListening]);

  return {
    state,
    config,
    history,
    micLevel: state.micLevel,
    start,
    stop,
    pause,
    resume,
    skip,
    repeatPrompt,
    updateConfig
  };
}

export default useDriveSession;
