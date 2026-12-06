/**
 * Cloud TTS via Gemini (prebuilt voices).
 *
 * Gemini 3.x TTS is served by the Interactions API (`POST /v1beta/interactions`),
 * not `models.generateContent` — the old payload was rejected with
 * `Unknown name "speechConfig" at 'generation_config'`. Unary interactions return
 * a complete WAV file, so no PCM header has to be assembled here.
 */

function pickVoice(voice: string): string {
  return CLOUD_VOICES.some(v => v.id === voice) ? voice : 'Kore';
}

/** Collects base64 audio from an interactions response. */
function extractAudio(payload: any): string | null {
  const steps = Array.isArray(payload?.steps) ? payload.steps : [];
  for (const step of steps) {
    const contents = Array.isArray(step?.content) ? step.content : [];
    for (const part of contents) {
      if (part?.type === 'audio' && typeof part?.data === 'string') return part.data;
      if (typeof part?.data === 'string' && part.data.length > 200) return part.data;
    }
  }
  const direct = payload?.output_audio?.data;
  return typeof direct === 'string' ? direct : null;
}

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
  /** 'fast' favours Flash-Lite (lowest latency), 'best' starts at Flash TTS. */
  quality?: 'fast' | 'best';
}): Promise<{ audioBase64: string; mimeType: string; voice: string; ms: number; model: string }> {
  const startedAt = Date.now();
  const text = String(params.text || '').trim().slice(0, 600);
  if (!text) throw new Error('EMPTY_TEXT');

  const voice = pickVoice(params.voice);
  const apiKey = String(params.apiKey || '').trim();
  if (!apiKey) throw new Error('BRAK_KLUCZA');

  let lastError: unknown = null;

  const chain =
    params.quality === 'best'
      ? ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview']
      : ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'];

  for (const model of chain) {
    try {
      const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify({
          model,
          input: [
            {
              type: 'user_input',
              content: [{ type: 'text', text }]
            }
          ],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ voice }] }
        })
      });

      const payload: any = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = String(
          payload?.error?.message || payload?.message || JSON.stringify(payload).slice(0, 300)
        );
        lastError = new Error(`HTTP_${response.status}: ${message}`);
        // Wrong model → try the next one; bad key/quota → stop immediately.
        if (/API key|API_KEY|PERMISSION|quota|RESOURCE_EXHAUSTED|BILLING/i.test(message)) break;
        continue;
      }

      const base64 = extractAudio(payload);
      if (!base64) {
        lastError = new Error('NO_AUDIO');
        continue;
      }

      const buffer = Buffer.from(base64, 'base64');
      const isWav = buffer.subarray(0, 4).toString('ascii') === 'RIFF';
      return {
        audioBase64: isWav ? base64 : pcmToWav(buffer).toString('base64'),
        mimeType: 'audio/wav',
        voice,
        ms: Date.now() - startedAt,
        model
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('TTS_FAILED');
}
