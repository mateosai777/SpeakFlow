/**
 * Cloud (Gemini) voice playback.
 *
 * Latency matters more than perfection here: every millisecond before the first
 * syllable is dead air. Three mechanisms keep it short:
 *  - audio cache (LRU 40) keyed by voice+text, so repeated UI phrases are instant,
 *  - prefetch: the next fragment is requested while the current one plays,
 *  - fast model (Flash-Lite) by default, quality can be raised per call.
 */

import { isStandaloneAndroidApk } from '../utils/androidBridge';

let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;

export interface CloudSpeakOptions {
  apiKey?: string;
  rate?: number;
  quality?: 'fast' | 'best';
  onStart?: () => void;
  onEnd?: () => void;
}

export function stopCloudSpeech(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {}
    currentAudio = null;
  }
  if (currentObjectUrl) {
    try {
      URL.revokeObjectURL(currentObjectUrl);
    } catch {}
    currentObjectUrl = null;
  }
}

const CACHE_LIMIT = 40;
const audioCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

function cacheKey(text: string, voice: string, quality: string): string {
  return `${quality}|${voice}|${text}`;
}

function remember(key: string, url: string): void {
  if (audioCache.size >= CACHE_LIMIT) {
    const oldest = audioCache.keys().next().value;
    if (oldest) {
      const stale = audioCache.get(oldest);
      if (stale) {
        try {
          URL.revokeObjectURL(stale);
        } catch {}
      }
      audioCache.delete(oldest);
    }
  }
  audioCache.set(key, url);
}

function base64ToObjectUrl(base64: string, mime: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime || 'audio/wav' }));
}

function pcmToWavBase64(pcmBase64: string): string {
  const binary = atob(pcmBase64);
  const pcm = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) pcm[i] = binary.charCodeAt(i);
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 24000, true);
  view.setUint32(28, 48000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, pcm.length, true);
  const bytes = new Uint8Array(44 + pcm.length);
  bytes.set(new Uint8Array(header), 0);
  bytes.set(pcm, 44);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
}

async function fetchDirectGeminiAudio(
  text: string,
  voice: string,
  apiKey: string,
  quality: 'fast' | 'best'
): Promise<string | null> {
  const models =
    quality === 'best'
      ? ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview']
      : ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'];

  for (const model of models) {
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          model,
          input: [{ type: 'user_input', content: [{ type: 'text', text }] }],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice }] }
        })
      });
      if (!response.ok) continue;
      const data = await response.json();
      const steps = Array.isArray(data?.steps) ? data.steps : [];
      let base64: string | null = null;
      for (const step of steps) {
        for (const part of step?.content || []) {
          if (typeof part?.data === 'string' && part.data.length > 200) {
            base64 = part.data;
            break;
          }
        }
        if (base64) break;
      }
      if (!base64 && typeof data?.output_audio?.data === 'string') base64 = data.output_audio.data;
      if (!base64) continue;

      const head = atob(base64.slice(0, 8));
      return head.startsWith('RIFF') ? base64 : pcmToWavBase64(base64);
    } catch {
      continue;
    }
  }
  return null;
}

/** Fetches audio once and returns a playable object URL (shared by prefetch). */
export function prefetchCloud(
  text: string,
  voiceId: string,
  options: { apiKey?: string; quality?: 'fast' | 'best' } = {}
): Promise<string | null> {
  const clean = String(text || '').trim().slice(0, 600);
  if (!clean) return Promise.resolve(null);

  const quality = options.quality || 'fast';
  const key = cacheKey(clean, voiceId, quality);
  const cached = audioCache.get(key);
  if (cached) return Promise.resolve(cached);

  const running = inFlight.get(key);
  if (running) return running;

  const apiKey = options.apiKey || localStorage.getItem('fluent_buddy_api_key') || '';

  const task = (async (): Promise<string | null> => {
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clean, voice: voiceId, apiKey, quality })
      });
      if (!response.ok) throw new Error(`tts ${response.status}`);
      const data = await response.json();
      if (!data?.audioBase64) return null;
      const url = base64ToObjectUrl(data.audioBase64, data.mimeType || 'audio/wav');
      remember(key, url);
      return url;
    } catch {
      if (!isStandaloneAndroidApk() || !apiKey) return null;
      const wav = await fetchDirectGeminiAudio(clean, voiceId, apiKey, quality);
      if (!wav) return null;
      const url = base64ToObjectUrl(wav, 'audio/wav');
      remember(key, url);
      return url;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, task);
  return task;
}

/** Plays one cloud fragment. Returns false when the caller should use the local voice. */
export async function speakCloud(
  text: string,
  voiceId: string,
  options: CloudSpeakOptions = {}
): Promise<boolean> {
  const clean = String(text || '').trim();
  if (!clean) return false;

  stopCloudSpeech();
  const url = await prefetchCloud(clean, voiceId, options);
  if (!url) return false;

  const audio = new Audio(url);
  audio.preload = 'auto';
  audio.playbackRate = Math.min(1.25, Math.max(0.75, options.rate || 1));
  currentAudio = audio;
  currentObjectUrl = url;

  return await new Promise<boolean>(resolve => {
    audio.onplay = () => options.onStart?.();
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      options.onEnd?.();
      resolve(true);
    };
    audio.onerror = () => {
      if (currentAudio === audio) currentAudio = null;
      resolve(false);
    };
    audio.play().catch(() => resolve(false));
  });
}

export function clearCloudCache(): void {
  for (const url of audioCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  audioCache.clear();
  inFlight.clear();
}
