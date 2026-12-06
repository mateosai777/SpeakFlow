/**
 * Cloud (Gemini) voice playback.
 *
 * Used only when the user explicitly picks a `gemini:<Voice>` entry in Settings.
 * Falls back to the system voice if the request fails (no key, quota, offline),
 * so speech never dies silently.
 */

let currentAudio: HTMLAudioElement | null = null;

export function stopCloudSpeech(): void {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = '';
    } catch {}
    currentAudio = null;
  }
}

export interface CloudSpeakOptions {
  apiKey?: string;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
}

/**
 * @returns true when cloud audio actually started playing (false → caller should
 * fall back to the local speech synthesis).
 */
export async function speakCloud(
  text: string,
  voiceId: string,
  options: CloudSpeakOptions = {}
): Promise<boolean> {
  const clean = String(text || '').trim();
  if (!clean) return false;

  stopCloudSpeech();

  try {
    const response = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: clean.slice(0, 600),
        voice: voiceId,
        apiKey: options.apiKey || localStorage.getItem('fluent_buddy_api_key') || ''
      })
    });
    if (!response.ok) return false;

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
    return false;
  }
}
