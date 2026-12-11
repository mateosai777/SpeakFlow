/**
 * Unified 16 kHz mono WAV recording engine for every SpeakFlow surface
 * (AI Buddy, Fast-Talk, Zwroty → "Ćwicz wymowę").
 *
 * Why a single engine:
 *  - Android WebView exposes exactly one microphone owner; mixing
 *    `SpeechRecognition` + `MediaRecorder` + `Web Audio` gave silent frames,
 *    `audio-capture` errors and dropped utterances.
 *  - `VoiceCaptureSession` already produces normalized 16 kHz WAV (VAD inside),
 *    which is exactly what Whisper/Gemini transcription wants.
 *  - All sessions share one registry, so starting a recording in one view
 *    releases the mic held by another view instead of fighting for it.
 */

import { VoiceCaptureSession, type CapturedUtterance } from './voiceCapture';
import { transcribeBilingualAudio } from './buddyApi';
import { isStandaloneAndroidApk } from '../utils/androidBridge';

export interface RecorderOptions {
  silenceTimeoutMs?: number;
  /** Pre-calibrated ambient noise floor (RMS) measured by the caller. */
  noiseFloor?: number;
  onLevel?: (level: number) => void;
  onPhase?: (phase: 'listening' | 'speaking') => void;
  onError?: (message: string) => void;
  onUtterance?: (utterance: CapturedUtterance) => void;
}

export class UtteranceRecorder {
  private session: VoiceCaptureSession | null = null;
  private lastUtterance: CapturedUtterance | null = null;

  get isActive(): boolean {
    return this.session !== null;
  }

  async start(options: RecorderOptions = {}): Promise<boolean> {
    this.cancel();

    const session = new VoiceCaptureSession({
      getSilenceTimeoutMs: () => options.silenceTimeoutMs ?? 1800,
      noiseFloor: options.noiseFloor,
      onLevel: options.onLevel,
      onPhaseChange: phase => {
        if (phase === 'idle') return;
        options.onPhase?.(phase);
      },
      onUtteranceReady: utterance => {
        this.lastUtterance = utterance;
        this.session = null;
        session.destroy();
        options.onLevel?.(0);
        options.onUtterance?.(utterance);
      },
      onError: (_code, message) => {
        this.session = null;
        session.destroy();
        options.onError?.(message);
      }
    });

    this.session = session;
    const started = await session.start();
    if (!started) {
      this.session = null;
      session.destroy();
    }
    return started;
  }

  /** Finishes immediately (button click) and emits whatever was captured. */
  stop(): boolean {
    const session = this.session;
    this.session = null;
    if (!session) return false;
    const flushed = session.flushCurrentUtterance();
    session.destroy();
    return flushed;
  }

  cancel(): void {
    if (!this.session) return;
    this.session.destroy();
    this.session = null;
  }

  takeLastUtterance(): CapturedUtterance | null {
    const u = this.lastUtterance;
    this.lastUtterance = null;
    return u;
  }
}

/** Converts a base64 WAV payload into an object URL usable by `<audio>` / `new Audio()`. */
export function wavBase64ToObjectUrl(base64: string): string | null {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  } catch {
    return null;
  }
}

export interface TranscriptionResult {
  transcript: string;
  error?: string;
  source: 'android-native' | 'server';
}

/**
 * Transcribes a captured 16 kHz WAV.
 *
 * In the APK we first try the native bridge (`AndroidAudioTranscribe`), which
 * performs the HTTP POST from Java — WebView `fetch` with multi-hundred-KB
 * base64 bodies is the usual cause of "nothing happens" on mobile. Browsers and
 * PWAs go straight to `/api/buddy/transcribe-bilingual` (Groq Whisper → Gemini).
 */
export async function transcribeUtterance(
  utterance: CapturedUtterance,
  credentials: { apiKey?: string; groqApiKey?: string; timeoutMs?: number } = {}
): Promise<TranscriptionResult> {
  if (isStandaloneAndroidApk() && window.AndroidAudioTranscribe) {
    const native = await new Promise<string | null>(resolve => {
      const timer = setTimeout(() => resolve(null), credentials.timeoutMs ?? 25000);
      window.__onAndroidAudioTranscribeResult = (transcript: string, error?: string) => {
        clearTimeout(timer);
        window.__onAndroidAudioTranscribeResult = undefined;
        resolve(error ? null : transcript);
      };
      try {
        window.AndroidAudioTranscribe!.transcribe(
          utterance.wavBase64,
          utterance.mimeType,
          credentials.apiKey || '',
          credentials.groqApiKey || ''
        );
      } catch {
        clearTimeout(timer);
        resolve(null);
      }
    });

    if (native && native.trim()) {
      return { transcript: native.trim(), source: 'android-native' };
    }

    if (isStandaloneAndroidApk() && !(credentials.apiKey || '').trim()) {
      return {
        transcript: '',
        error:
          'APK nie ma serwera — wpisz klucz Gemini w Ustawieniach, aby transkrypcja działała na telefonie.',
        source: 'android-native'
      };
    }
  }

  const res = await transcribeBilingualAudio({
    audioBase64: utterance.wavBase64,
    mimeType: utterance.mimeType,
    apiKey: credentials.apiKey,
    groqApiKey: credentials.groqApiKey,
    timeoutMs: credentials.timeoutMs
  });

  return {
    transcript: (res.transcript || '').trim(),
    error: res.error,
    source: 'server'
  };
}
