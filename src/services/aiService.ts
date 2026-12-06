import {
  resolveVoiceForSpeech,
  resolvePolishVoice,
  isPolishSpeechText,
  isPolishPresetId
} from './voiceCatalog';
import { getVoicePreference } from '../utils/voicePrefs';
import { speakCloud, stopCloudSpeech, prefetchCloud } from './cloudTts';
import { segmentByLanguage, type LanguageSegment, type SegmentLang } from '../utils/languageSegments';
import { isStandaloneAndroidApk } from '../utils/androidBridge';
import { verifyGeminiKeyStandalone, verifyGroqKeyStandalone } from './standaloneAiFallback';

export const DEFAULT_MODEL_LIST = [
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview'
];

export const DEFAULT_GROQ_MODEL_LIST = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
  'allam-2-7b'
];

export interface VerifyKeyResult {
  valid: boolean;
  error?: string;
  warning?: string;
  models?: string[];
}

export async function verifyApiKeyServer(
  apiKey: string,
  primaryModel?: string
): Promise<VerifyKeyResult> {
  if (isStandaloneAndroidApk()) {
    return verifyGeminiKeyStandalone(apiKey);
  }
  try {
    const res = await fetch('/api/verify-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: apiKey.trim(), primaryModel })
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        valid: false,
        error: `Serwer API zwrócił nieprawidłową odpowiedź (HTTP ${res.status}). Odśwież stronę lub uruchom ponownie serwer.`
      };
    }
    const data = await res.json();
    if (res.ok && data.success) {
      return {
        valid: true,
        warning: data.warning,
        models: Array.isArray(data.models) ? data.models : undefined
      };
    }
    return {
      valid: false,
      error: data.error || 'Nieprawidłowy klucz API lub brak dostępu do wybranego modelu Gemini.'
    };
  } catch (e: any) {
    return {
      valid: false,
      error: e?.message || 'Błąd połączenia z serwerem weryfikacji.'
    };
  }
}

export async function fetchAvailableModels(apiKey?: string): Promise<string[]> {
  try {
    const effectiveApiKey = apiKey || localStorage.getItem('fluent_buddy_api_key') || '';
    const res = await fetch('/api/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: effectiveApiKey })
    });
    const data = await res.json();
    if (Array.isArray(data.models) && data.models.length > 0) {
      return data.models;
    }
    return DEFAULT_MODEL_LIST;
  } catch (e) {
    return DEFAULT_MODEL_LIST;
  }
}

export async function verifyGroqKeyServer(
  groqApiKey: string,
  groqModel?: string
): Promise<VerifyKeyResult> {
  if (isStandaloneAndroidApk()) {
    return verifyGroqKeyStandalone(groqApiKey);
  }
  try {
    const res = await fetch('/api/verify-groq-key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groqApiKey: groqApiKey.trim(), groqModel })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      return {
        valid: true,
        warning: data.warning,
        models: Array.isArray(data.models) ? data.models : DEFAULT_GROQ_MODEL_LIST
      };
    }
    return {
      valid: false,
      error: data.error || 'Nieprawidłowy klucz Groq API.'
    };
  } catch (e: any) {
    return {
      valid: false,
      error: e?.message || 'Błąd połączenia podczas weryfikacji klucza Groq.'
    };
  }
}

export async function fetchAvailableGroqModels(groqApiKey?: string): Promise<string[]> {
  try {
    const effectiveGroqKey =
      groqApiKey || localStorage.getItem('fluent_buddy_groq_api_key') || '';
    const res = await fetch('/api/groq/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groqApiKey: effectiveGroqKey })
    });
    const data = await res.json().catch(() => ({}));
    if (Array.isArray(data.models) && data.models.length > 0) {
      return data.models;
    }
    return DEFAULT_GROQ_MODEL_LIST;
  } catch {
    return DEFAULT_GROQ_MODEL_LIST;
  }
}

function getStoredSpeechPitch(): number | undefined {
  try {
    const raw = localStorage.getItem('fluent_buddy_preferences');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    return typeof parsed?.speechPitch === 'number' ? parsed.speechPitch : undefined;
  } catch {
    return undefined;
  }
}

export interface SpeakCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}

let activeSpeakGeneration = 0;
let activeSafetyTimer: ReturnType<typeof setTimeout> | null = null;
let activeEndPollTimer: ReturnType<typeof setTimeout> | null = null;
// Strong module-level reference prevents Chrome/Chromium from garbage-collecting active utterances mid-sentence
let activeUtterance: SpeechSynthesisUtterance | null = null;

function clearActiveTimers() {
  if (activeSafetyTimer) {
    clearTimeout(activeSafetyTimer);
    activeSafetyTimer = null;
  }
  if (activeEndPollTimer) {
    clearTimeout(activeEndPollTimer);
    activeEndPollTimer = null;
  }
}

/** Voice list is stable per page load; calling getVoices() per utterance costs ~50-100 ms on Android. */
let cachedVoices: SpeechSynthesisVoice[] = [];
export function primeVoicesCache(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const refresh = () => {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length > 0) cachedVoices = list;
  };
  refresh();
  window.speechSynthesis.addEventListener?.('voiceschanged', refresh);
}

export function resetVoiceCache(): void {
  cachedVoices = [];
}

function getVoicesCached(): SpeechSynthesisVoice[] {
  if (cachedVoices.length > 0) return cachedVoices;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const list = window.speechSynthesis.getVoices();
  if (list && list.length > 0) cachedVoices = list;
  return list || [];
}

export function stopSpeaking() {
  activeSpeakGeneration++;
  stopCloudSpeech();
  clearActiveTimers();
  activeUtterance = null;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }
  }
}

/**
 * Removes punctuation that Polish/English TTS engines read out loud
 * (e.g. a lone "." becomes "kropka", "..." becomes "wielokropek").
 * Returns text that is safe to hand to SpeechSynthesis.
 */
export function sanitizeForSpeech(raw: string, options?: { polish?: boolean }): string {
  let text = String(raw || '')
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/[„”"“«»]/g, '')
    .replace(/\.{2,}|…/g, ', ')
    .replace(/(^|[\s(])[.](?=[\s)]|$)/g, '$1 ')
    .replace(/([.!?])[.!?]+/g, '$1')
    .replace(/([?!,;:])\1+/g, '$1')
    .replace(/\s+([?!,;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (options?.polish) {
    text = text
      .replace(/\s*\/\s*/g, ' lub ')
      .replace(/\s*&\s*/g, ' i ')
      .replace(/\s*\+\s*/g, ' plus ');
  }

  return text;
}

/** Drops trailing punctuation so callers can append their own terminator. */
export function stripTrailingPunctuation(raw: string): string {
  return String(raw || '')
    .replace(/[\s.?!,;:…]+$/g, '')
    .trim();
}

function buildUtterance(
  text: string,
  accent: 'american' | 'british' = 'american',
  rate: number = 0.95,
  voiceURI: string = '',
  pitch?: number,
  forceLang?: SegmentLang
): SpeechSynthesisUtterance {
  const polish = forceLang ? forceLang === 'pl' : isPolishSpeechText(text);
  const utterance = new SpeechSynthesisUtterance(sanitizeForSpeech(text, { polish }));
  const safeVoiceURI = voiceURI.startsWith('gemini:') ? '' : voiceURI;
  const voices = getVoicesCached();

  // Per-language preference wins; a Polish picker entry must never drive English
  // speech (and vice versa), so cross-language values are dropped.
  const storedPl = getVoicePreference('pl');
  const storedEn = getVoicePreference('en');
  const englishSafeURI = isPolishPresetId(safeVoiceURI) ? '' : safeVoiceURI;
  const resolved = polish
    ? resolvePolishVoice(voices, storedPl || safeVoiceURI)
    : resolveVoiceForSpeech(voices, storedEn || englishSafeURI, accent);
  const { voice: selectedVoice, preset, lang } = resolved;

  const storedPitch = getStoredSpeechPitch();
  const effectivePitch =
    typeof pitch === 'number'
      ? pitch
      : typeof storedPitch === 'number'
      ? storedPitch
      : preset?.defaultPitch ?? 1.0;

  const rawRate = rate || preset?.defaultRate || 0.95;
  // Polish neural voices become metallic when sped up; keep them in the human band.
  utterance.rate = polish
    ? Math.min(1.1, Math.max(0.8, rawRate))
    : Math.min(2, Math.max(0.5, rawRate));
  // Flatten pitch for Polish — Chrome's pl-PL voice over-modulates above ~1.05.
  utterance.pitch = polish
    ? Math.min(1.06, Math.max(0.94, effectivePitch))
    : Math.min(2, Math.max(0.5, effectivePitch));
  utterance.lang = polish ? (selectedVoice?.lang || 'pl-PL') : selectedVoice?.lang || lang;

  if (selectedVoice) {
    const voiceLang = String(selectedVoice.lang || '').toLowerCase();
    const matchesLanguage = polish ? voiceLang.startsWith('pl') : voiceLang.startsWith('en');
    try {
      // An explicit EN/PL picker must never read the other language.
      if (matchesLanguage) utterance.voice = selectedVoice;
    } catch {
      // A voice object from another realm (WebView/iframe) cannot be assigned;
      // the lang hint below still lets the engine pick the right speaker.
    }
  }

  return utterance;
}

/** Sentence-level chunks so Polish gets real pauses instead of one long robot run. */
function splitPolishProsody(text: string): string[] {
  const clean = text.trim();
  if (!clean) return [];

  const sentences = clean.match(/[^.!?…]+[.!?…]*/g) || [clean];
  const parts: string[] = [];

  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    if (trimmed.length <= 180) {
      parts.push(trimmed);
      continue;
    }
    parts.push(...splitLongChunk(trimmed));
  }

  return parts.length > 0 ? parts : [clean];
}

/**
 * Splits overly long text (> 180 chars without .!?) at natural pauses so Chromium never hits its ~15s TTS cutoff.
 */
function splitLongChunk(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length <= 180) return trimmed ? [trimmed] : [];
  const parts: string[] = [];
  let remaining = trimmed;
  while (remaining.length > 180) {
    let splitIdx = -1;
    const windowStr = remaining.slice(0, 180);
    for (const sep of ['. ', '! ', '? ', '; ', ', ', ' ']) {
      const idx = windowStr.lastIndexOf(sep);
      if (idx >= 60) {
        splitIdx = idx + sep.length;
        break;
      }
    }
    if (splitIdx === -1) splitIdx = 180;
    const head = remaining.slice(0, splitIdx).trim();
    if (head) parts.push(head);
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) parts.push(remaining);
  return parts;
}

/**
 * Pure planning step: which chunks, in which language. Exported so the voice
 * routing can be tested without a browser.
 */
export function buildSpeechParts(text: string): Array<{ text: string; lang: SegmentLang }> {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const segments = segmentByLanguage(clean);
  const parts: Array<{ text: string; lang: SegmentLang }> = [];
  for (const segment of segments.length > 0
    ? segments
    : [{ text: clean, lang: (isPolishSpeechText(clean) ? 'pl' : 'en') as SegmentLang }]) {
    if (segment.lang === 'pl') {
      splitPolishProsody(segment.text).forEach(piece => parts.push({ text: piece, lang: 'pl' }));
    } else {
      parts.push({ text: segment.text, lang: 'en' });
    }
  }
  return parts;
}

export interface SpeechPart {
  text: string;
  lang: SegmentLang;
  mode: 'local' | 'cloud';
  voiceId: string;
}

/**
 * Chooses the engine per fragment. Local is preferred; cloud is used when the
 * user picked a `gemini:` voice, or when the device simply has no voice for that
 * language — otherwise English text falls back to the Polish default voice and
 * becomes unintelligible.
 */
export function buildSpeechPlan(
  text: string,
  accent: 'american' | 'british',
  rate: number,
  voiceURI: string,
  pitch: number | undefined,
  allowCloud = true
): SpeechPart[] {
  const parts = buildSpeechParts(text);
  const voices = getVoicesCached();
  const apiKey = typeof localStorage !== 'undefined' ? localStorage.getItem('fluent_buddy_api_key') || '' : '';
  const hasVoice = (lang: SegmentLang) =>
    voices.some(v => String(v.lang || '').toLowerCase().replace('_', '-').startsWith(lang));

  return parts.map(part => {
    const pref = getVoicePreference(part.lang);
    const cloudPref = pref.startsWith('gemini:') ? pref.slice('gemini:'.length) : '';
    const localMissing = !hasVoice(part.lang);
    const useCloud = allowCloud && (Boolean(cloudPref) || (localMissing && Boolean(apiKey)));
    return {
      ...part,
      mode: useCloud ? ('cloud' as const) : ('local' as const),
      voiceId: cloudPref || (part.lang === 'pl' ? 'Kore' : 'Kore')
    };
  });
}

export function speakText(
  text: string,
  accent: 'american' | 'british' = 'american',
  rate: number = 0.95,
  voiceURI: string = '',
  pitch?: number,
  callbacks?: SpeakCallbacks,
  allowCloud = true
) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    callbacks?.onEnd?.();
    return;
  }

  const cleanText = text.trim();
  if (!cleanText) {
    callbacks?.onEnd?.();
    return;
  }

  stopSpeaking();
  const myGen = activeSpeakGeneration;
  const plan = buildSpeechPlan(cleanText, accent, rate, voiceURI, pitch, allowCloud);

  if (plan.length === 0) {
    callbacks?.onEnd?.();
    return;
  }

  // Debug/testing hook: shows which engine + voice each fragment would use.
  (window as any).__speakFlowLastPlan = plan.map(p => ({ text: p.text, lang: p.lang, mode: p.mode, voiceId: p.voiceId }));

  let finished = false;
  let started = false;

  const finishOnce = (isErr = false) => {
    if (finished || myGen !== activeSpeakGeneration) return;
    finished = true;
    clearActiveTimers();
    activeUtterance = null;
    if (isErr) callbacks?.onError?.();
    callbacks?.onEnd?.();
  };

  const markStarted = () => {
    if (started) return;
    started = true;
    callbacks?.onStart?.();
  };

  const speakLocal = (part: SpeechPart) =>
    new Promise<boolean>(resolve => {
      const utterance = buildUtterance(part.text, accent, rate, voiceURI, pitch, part.lang);
      if (!utterance) return resolve(false);
      activeUtterance = utterance;
      utterance.onstart = () => {
        if (myGen !== activeSpeakGeneration) return;
        markStarted();
      };
      utterance.onend = () => resolve(true);
      utterance.onerror = () => resolve(false);
      try {
        window.speechSynthesis.speak(utterance);
      } catch {
        resolve(false);
      }
    });

  // Watchdog: a stuck engine must not freeze the UI forever.
  activeSafetyTimer = setTimeout(() => {
    if (!finished && myGen === activeSpeakGeneration && !started) finishOnce(false);
  }, 12000);

  // Warm the next fragments immediately: the API answers in ~1-3 s, so a serial
  // request-per-fragment design leaves a long silence between languages.
  const prefetchFrom = (from: number) => {
    for (let j = from; j < Math.min(plan.length, from + 2); j++) {
      if (plan[j].mode === 'cloud') {
        void prefetchCloud(plan[j].text, plan[j].voiceId, { quality: 'fast' });
      }
    }
  };
  prefetchFrom(0);

  void (async () => {
    for (let i = 0; i < plan.length; i++) {
      if (finished || myGen !== activeSpeakGeneration) return;
      const part = plan[i];
      let ok = false;

      if (part.mode === 'cloud') {
        prefetchFrom(i + 1);
        ok = await speakCloud(part.text, part.voiceId, {
          rate,
          quality: 'fast',
          apiKey: typeof localStorage !== 'undefined' ? localStorage.getItem('fluent_buddy_api_key') || '' : '',
          onStart: markStarted
        });
      }
      // Cloud failed (no key, quota, offline) or not planned → local engine.
      if (!ok) {
        ok = await speakLocal(part);
        if (ok) markStarted();
      }
      if (!ok) continue;

      const next = plan[i + 1];
      if (next) {
        const gap = next.lang !== part.lang ? 160 : part.lang === 'pl' ? 120 : 0;
        await new Promise(r => setTimeout(r, gap));
      }
    }
    finishOnce(false);
  })();
}

// Debug hook: lets tests (and the browser console) verify which voice is used
// for each fragment without shipping a separate API.
if (typeof window !== 'undefined') {
  (window as any).__speakFlowSpeakText = speakText;
  (window as any).__speakFlowResetVoices = resetVoiceCache;
  (window as any).__speakFlowVoiceLangs = () => getVoicesCached().map(v => String(v.lang));
  // Chrome fires this when the user installs a language pack at runtime.
  window.speechSynthesis?.addEventListener?.('voiceschanged', resetVoiceCache);
}

export interface StreamingSpeaker {
  pushDelta: (delta: string) => void;
  finish: () => void;
  cancel: () => void;
}

/**
 * Queues and speaks complete sentences immediately as text streams in from SSE,
 * notifying onStart synchronously on first queued sentence and waiting until
 * browser speechSynthesis is truly idle before invoking onAllEnd for Hands-Free.
 */
export function createStreamingSpeaker(options: {
  accent: 'american' | 'british';
  rate: number;
  voiceURI: string;
  pitch?: number;
  onStart?: () => void;
  onAllEnd?: () => void;
}): StreamingSpeaker {
  stopSpeaking();
  const myGen = activeSpeakGeneration;

  let textBuffer = '';
  const sentenceQueue: string[] = [];
  let isSpeakingQueue = false;
  let streamFinished = false;
  let startedNotified = false;
  let allEndedNotified = false;
  let canceled = false;

  const notifyStartOnce = () => {
    if (startedNotified || canceled || myGen !== activeSpeakGeneration) return;
    startedNotified = true;
    options.onStart?.();
  };

  const notifyAllEndWhenTrulySilent = (pollsLeft = 25) => {
    if (allEndedNotified || canceled || myGen !== activeSpeakGeneration) return;
    if (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      (window.speechSynthesis.speaking || window.speechSynthesis.pending) &&
      pollsLeft > 0
    ) {
      activeEndPollTimer = setTimeout(() => notifyAllEndWhenTrulySilent(pollsLeft - 1), 160);
      return;
    }
    allEndedNotified = true;
    clearActiveTimers();
    activeUtterance = null;
    options.onAllEnd?.();
  };

  const speakNext = () => {
    if (canceled || myGen !== activeSpeakGeneration) return;
    if (isSpeakingQueue) return;

    const nextSentence = sentenceQueue.shift();
    if (!nextSentence) {
      if (streamFinished) {
        notifyAllEndWhenTrulySilent();
      }
      return;
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      sentenceQueue.length = 0;
      if (streamFinished) notifyAllEndWhenTrulySilent(0);
      return;
    }

    // Mark speaking synchronously BEFORE speechSynthesis.speak() so Hands-Free never opens the mic during TTS init
    notifyStartOnce();
    isSpeakingQueue = true;

    const utterance = buildUtterance(
      nextSentence,
      options.accent,
      options.rate,
      options.voiceURI,
      options.pitch
    );
    activeUtterance = utterance;

    let doneThis = false;
    const onDone = () => {
      if (doneThis || canceled || myGen !== activeSpeakGeneration) return;
      doneThis = true;
      clearActiveTimers();
      if (activeUtterance === utterance) {
        activeUtterance = null;
      }
      isSpeakingQueue = false;
      speakNext();
    };

    const words = nextSentence.split(/\s+/).filter(Boolean).length;
    const armSpeakingWatchdog = () => {
      clearActiveTimers();
      const watchdogMs = Math.max(
        7000,
        Math.round((words * 1050) / Math.max(0.6, utterance.rate)) + 5000
      );
      activeSafetyTimer = setTimeout(() => {
        if (doneThis || canceled || myGen !== activeSpeakGeneration) return;
        if (window.speechSynthesis.speaking) {
          // Do not cut off if the voice engine is genuinely still speaking this sentence
          activeSafetyTimer = setTimeout(onDone, 3000);
        } else {
          onDone();
        }
      }, watchdogMs);
    };

    utterance.onstart = () => {
      if (!canceled && myGen === activeSpeakGeneration) {
        notifyStartOnce();
        armSpeakingWatchdog();
      }
    };
    utterance.onend = onDone;
    utterance.onerror = (ev: SpeechSynthesisErrorEvent) => {
      // 'interrupted' / 'canceled' happen only when stopSpeaking was called externally
      if (ev?.error === 'canceled' || ev?.error === 'interrupted') {
        if (canceled || myGen !== activeSpeakGeneration) return;
      }
      onDone();
    };

    // Startup watchdog in case browser drops onstart entirely
    clearActiveTimers();
    activeSafetyTimer = setTimeout(() => {
      if (doneThis || canceled || myGen !== activeSpeakGeneration) return;
      if (window.speechSynthesis.speaking) {
        armSpeakingWatchdog();
      } else {
        onDone();
      }
    }, 8000);

    window.speechSynthesis.speak(utterance);
  };

  const enqueueClean = (raw: string) => {
    const cleaned = raw.replace(/[*_`#]+/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const chunks = splitLongChunk(cleaned);
    if (chunks.length === 0) return;
    notifyStartOnce();
    sentenceQueue.push(...chunks);
    speakNext();
  };

  return {
    pushDelta(delta: string) {
      if (canceled || myGen !== activeSpeakGeneration || !delta) return;
      textBuffer += delta;

      // Flush complete sentences (. ! ? followed by whitespace or newline)
      while (true) {
        const match = textBuffer.match(/^([\s\S]*?[.!?])(?:\s+|\n+)([\s\S]*)$/);
        if (!match) break;
        const completeSentence = match[1].trim();
        textBuffer = match[2];
        if (completeSentence.length >= 2) {
          enqueueClean(completeSentence);
        }
      }
    },
    finish() {
      if (canceled || myGen !== activeSpeakGeneration) return;
      streamFinished = true;
      if (textBuffer.trim()) {
        const rest = textBuffer;
        textBuffer = '';
        enqueueClean(rest);
      } else if (!isSpeakingQueue && sentenceQueue.length === 0) {
        notifyAllEndWhenTrulySilent();
      }
    },
    cancel() {
      canceled = true;
      textBuffer = '';
      sentenceQueue.length = 0;
      isSpeakingQueue = false;
      stopSpeaking();
    }
  };
}
