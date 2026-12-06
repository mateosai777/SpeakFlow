/**
 * Cloud (Gemini) voice playback.
 *
 * Used only when the user explicitly picks a `gemini:<Voice>` entry in Settings.
 * Falls back to the system voice if the request fails (no key, quota, offline),
 * so speech never dies silently.
 */

import { isStandaloneAndroidApk } from '../utils/androidBridge';

let currentAudio: HTMLAudioElement | null = null;

export interface CloudSpeakOptions {
  apiKey?: string;
  rate?: number;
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
}

/** Wraps 16-bit mono 24 kHz PCM into WAV (Gemini returns raw PCM). */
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

/** APK has no /api — call Gemini directly with the user's key. */
async function fetchDirectGeminiAudio(text: string, voice: string, apiKey: string): Promise<string | null> {
  const models = ['gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
  for (const model of models) {
    try {
      // Gemini 3.x TTS is an Interaction, not generateContent.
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
      if (!base64) {
        const direct = data?.output_audio?.data;
        if (typeof direct === 'string') base64 = direct;
      }
      if (!base64) continue;

      // Unary interactions return a finished WAV; raw PCM still needs a header.
      const head = atob(base64.slice(0, 8));
      return head.startsWith('RIFF') ? base64 : pcmToWavBase64(base64);
    } catch {
      continue;
    }
  }
  return null;
}

export async function speakCloud(
  text: string,
  voiceId: string,
  options: CloudSpeakOptions = {}
): Promise<boolean> {
  const clean = String(text || '').trim();
  if (!clean) return false;

  stopCloudSpeech();

  const apiKey = options.apiKey || localStorage.getItem('fluent_buddy_api_key') || '';

  try {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: clean.slice(0, 600),
        voice: voiceId,
        apiKey
      })
    });
    if (!response.ok) throw new Error(`tts ${response.status}`);

    const data = await response.json();
    if (!data?.audioBase64) return false;

    const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
    audio.playbackRate = Math.min(1.25, Math.max(0.75, options.rate || 1));
    currentAudio = audio;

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
  } catch {
    if (!isStandaloneAndroidApk() || !apiKey) return false;
    const wav = await fetchDirectGeminiAudio(clean.slice(0, 600), voiceId, apiKey);
    if (!wav) return false;
    const audio = new Audio(`data:audio/wav;base64,${wav}`);
    audio.playbackRate = Math.min(1.25, Math.max(0.75, options.rate || 1));
    currentAudio = audio;
    return await new Promise<boolean>(resolve => {
      audio.onplay = () => options.onStart?.();
      audio.onended = () => { if (currentAudio === audio) currentAudio = null; options.onEnd?.(); resolve(true); };
      audio.onerror = () => { if (currentAudio === audio) currentAudio = null; resolve(false); };
      audio.play().catch(() => resolve(false));
    });
  }
}
