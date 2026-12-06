/**
 * Cloud TTS via Gemini (prebuilt voices).
 *
 * System voices are free but vary wildly per device; Gemini prebuilt voices are
 * natural and identical everywhere. They need a Gemini API key (the app already
 * uses one for chat), so this is opt-in per language in Settings.
 */

import { createGeminiClient } from './model-quota';

/** 30 prebuilt Gemini voices (all multilingual). */
export const CLOUD_VOICES = [
  { id: 'Zephyr', label: 'Zephyr — jasny, kobiecy' },
  { id: 'Puck', label: 'Puck — energiczny, męski' },
  { id: 'Charon', label: 'Charon — informacyjny, męski' },
  { id: 'Kore', label: 'Kore — stanowczy, kobiecy' },
  { id: 'Fenrir', label: 'Fenrir — ekspresyjny, męski' },
  { id: 'Leda', label: 'Leda — młodzieńczy, kobiecy' },
  { id: 'Orus', label: 'Orus — rzeczowy, męski' },
  { id: 'Aoede', label: 'Aoede — lekki, kobiecy' },
  { id: 'Callirrhoe', label: 'Callirrhoe — swobodny, kobiecy' },
  { id: 'Autonoe', label: 'Autonoe — jasny, kobiecy' },
  { id: 'Enceladus', label: 'Enceladus — szept, męski' },
  { id: 'Iapetus', label: 'Iapetus — czysty, męski' },
  { id: 'Umbriel', label: 'Umbriel — swobodny, męski' },
  { id: 'Algieba', label: 'Algieba — gładki, męski' },
  { id: 'Despina', label: 'Despina — gładki, kobiecy' },
  { id: 'Erinome', label: 'Erinome — czysty, kobiecy' },
  { id: 'Algenib', label: 'Algenib — chropowaty, męski' },
  { id: 'Rasalgethi', label: 'Rasalgethi — informacyjny, męski' },
  { id: 'Laomedeia', label: 'Laomedeia — energiczny, kobiecy' },
  { id: 'Achernar', label: 'Achernar — miękki, kobiecy' },
  { id: 'Alnilam', label: 'Alnilam — stanowczy, męski' },
  { id: 'Schedar', label: 'Schedar — równy, męski' },
  { id: 'Gacrux', label: 'Gacrux — dojrzały, kobiecy' },
  { id: 'Pulcherrima', label: 'Pulcherrima — przodujący, kobiecy' },
  { id: 'Achird', label: 'Achird — przyjazny, męski' },
  { id: 'Zubenelgenubi', label: 'Zubenelgenubi — swobodny, męski' },
  { id: 'Vindemiatrix', label: 'Vindemiatrix — delikatny, kobiecy' },
  { id: 'Sadachbia', label: 'Sadachbia — żywiołowy, męski' },
  { id: 'Sadaltager', label: 'Sadaltager — wiedzący, męski' },
  { id: 'Sulafat', label: 'Sulafat — ciepły, kobiecy' }
] as const;

export type CloudVoiceId = (typeof CLOUD_VOICES)[number]['id'];

const PCM_SAMPLE_RATE = 24000;
const PCM_CHANNELS = 1;
const PCM_BITS = 16;

/** Wraps raw 16-bit mono PCM into a WAV container the browser can play. */
function pcmToWav(pcm: Buffer): Buffer {
  const blockAlign = (PCM_CHANNELS * PCM_BITS) / 8;
  const byteRate = PCM_SAMPLE_RATE * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(PCM_CHANNELS, 22);
  header.writeUInt32LE(PCM_SAMPLE_RATE, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(PCM_BITS, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function synthesizeSpeech(params: {
  text: string;
  voice: string;
  language?: 'en' | 'pl';
  apiKey: string;
}): Promise<{ audioBase64: string; mimeType: string; voice: string }> {
  const text = String(params.text || '').trim().slice(0, 600);
  if (!text) throw new Error('EMPTY_TEXT');

  const voice = CLOUD_VOICES.some(v => v.id === params.voice) ? params.voice : 'Kore';
  const ai = createGeminiClient(params.apiKey);

  // Model names move fast; fall back down the chain instead of failing speech.
  const models = ['gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
  let response: any = null;
  let lastError: any = null;

  for (const model of models) {
    try {
      response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text }] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } }
          }
        }
      });
      break;
    } catch (error) {
      lastError = error;
      const message = String((error as any)?.message || '');
      const retryable = /not found|404|INVALID_ARGUMENT|unsupported|not supported/i.test(message);
      if (!retryable) throw error;
    }
  }

  if (!response) throw lastError || new Error('TTS_FAILED');

  const parts = response.candidates?.[0]?.content?.parts || [];
  const inline = (parts as any[]).find((p: any) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) throw new Error('NO_AUDIO');

  const pcm = Buffer.from(inline.data, 'base64');
  const wav = pcmToWav(pcm);
  return { audioBase64: wav.toString('base64'), mimeType: 'audio/wav', voice };
}
