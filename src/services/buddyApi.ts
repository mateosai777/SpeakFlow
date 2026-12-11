import type {
  BuddySettings,
  BuddyMemory,
  BuddyAnalystReport,
  ActiveScenarioContext,
  BuddyHintItem
} from "../types/buddy";
import type { AIProvider } from "../types";
import { isStandaloneAndroidApk } from "../utils/androidBridge";
import { callStandaloneAiDirect, safeJsonParseStandalone } from "./standaloneAiFallback";
import { getPromptOverrides, normalizeWordList } from "../utils/promptOverrides";

export interface BuddyMessage {
  role: "user" | "model";
  text: string;
}

export interface BuddyChatRequest {
  message: string;
  history: BuddyMessage[];
  settings: BuddySettings;
  memory?: Partial<BuddyMemory>;
  scenarioContext?: ActiveScenarioContext;
  personality?: string;
  customPrompt?: string;
  useCustomPrompt?: boolean;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}

export interface BuddyChatResponse {
  assistant: "Buddy";
  reply: string;
  usedModel?: string;
  recoveredWords?: Array<{
    polishWord: string;
    englishWord: string;
    contextSentence?: string;
  }>;
}

function getStoredProviderConfig(overrides?: {
  apiKey?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}) {
  let storedPrefs: any = {};
  try {
    const raw = localStorage.getItem("fluent_buddy_preferences");
    if (raw) storedPrefs = JSON.parse(raw);
  } catch {
    // Ignore parse error
  }

  const effectiveApiKey =
    overrides?.apiKey ||
    storedPrefs?.apiKey ||
    localStorage.getItem("fluent_buddy_api_key") ||
    "";
  const effectiveGroqKey =
    overrides?.groqApiKey ||
    storedPrefs?.groqApiKey ||
    localStorage.getItem("fluent_buddy_groq_api_key") ||
    "";
  const aiProvider: AIProvider =
    overrides?.aiProvider || storedPrefs?.aiProvider || "auto";
  const groqModel: string =
    overrides?.groqModel || storedPrefs?.groqModel || "openai/gpt-oss-120b";

  return {
    apiKey: effectiveApiKey,
    groqApiKey: effectiveGroqKey,
    aiProvider,
    groqModel
  };
}

/** Reads local prompt edits and shapes them for the server prompt builder. */
function buildPromptOverrides(personality?: string, level?: string, correction?: string) {
  const overrides = getPromptOverrides();
  const pick = <T extends string>(map: Partial<Record<T, string>>, key?: string) =>
    key ? (map as Record<string, string>)[key]?.trim() || undefined : undefined;

  return {
    personality: pick(overrides.personality as Record<string, string>, personality),
    correction: pick(overrides.correction as Record<string, string>, correction === 'soft' ? 'gentle' : correction),
    cefrNote: pick(overrides.cefr as Record<string, string>, level),
    cefrWords: normalizeWordList(
      (overrides.cefrWords as Record<string, string>)[level || ''] || ''
    ) || undefined
  };
}

export async function streamMessageToBuddy(
  params: BuddyChatRequest,
  options: {
    onChunk: (delta: string, fullText: string) => void;
    signal?: AbortSignal;
    timeoutMs?: number;
  }
): Promise<BuddyChatResponse> {
  const providerCfg = getStoredProviderConfig(params);

  if (isStandaloneAndroidApk()) {
    const systemInstruction = [
      `You are SpeakFlow, a warm, encouraging English speaking coach for a Polish learner at CEFR level ${params.settings?.cefrLevel || 'B1'}.`,
      params.scenarioContext
        ? `Active scenario: ${params.scenarioContext.title} (${params.scenarioContext.goal}). Target phrases: ${(params.scenarioContext.keyPhrases || []).join(', ')}.`
        : '',
      'Reply naturally in 2-4 concise spoken sentences in English and always end with an engaging follow-up question.',
      'If the user mixes a Polish word, gently weave the natural English equivalent into your reply.'
    ]
      .filter(Boolean)
      .join('\n');

    const { text, usedModel } = await callStandaloneAiDirect({
      prompt: params.message,
      systemInstruction,
      history: params.history,
      ...providerCfg,
      primaryModel: params.primaryModel,
      temperature: 0.7,
      maxTokens: 500
    });
    options.onChunk(text, text);
    return {
      assistant: 'Buddy',
      reply: text,
      usedModel,
      recoveredWords: []
    };
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 20000;
  let timedOut = false;

  const resetTimer = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  resetTimer();

  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch("/api/buddy/chat/stream", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream"
      },
      body: JSON.stringify({
        ...params,
        promptOverrides: buildPromptOverrides(
          params.personality,
          params.settings?.cefrLevel,
          params.settings?.correctionMode
        ),
        ...providerCfg
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(errBody.error || `Buddy stream error: ${response.status}`);
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream") || !response.body) {
      const json: BuddyChatResponse = await response.json();
      if (json.reply) options.onChunk(json.reply, json.reply);
      return json;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let sseBuffer = "";
    let fullText = "";
    let finalResult: BuddyChatResponse | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      resetTimer();
      sseBuffer += decoder.decode(value, { stream: true });

      const events = sseBuffer.split("\n\n");
      sseBuffer = events.pop() || "";

      for (const rawEvent of events) {
        const lines = rawEvent.split("\n");
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;

          let parsed: any;
          try {
            parsed = JSON.parse(payloadStr);
          } catch {
            continue;
          }

          if (parsed.type === "chunk" && typeof parsed.text === "string") {
            fullText += parsed.text;
            options.onChunk(parsed.text, fullText);
          } else if (parsed.type === "done") {
            finalResult = {
              assistant: "Buddy",
              reply: String(parsed.reply || fullText).trim(),
              usedModel: parsed.usedModel,
              recoveredWords: Array.isArray(parsed.recoveredWords)
                ? parsed.recoveredWords
                : []
            };
          } else if (parsed.type === "error") {
            throw new Error(parsed.error || "Buddy could not respond");
          }
        }
      }
    }

    if (finalResult) {
      return finalResult;
    }

    if (fullText.trim()) {
      return {
        assistant: "Buddy",
        reply: fullText.trim(),
        recoveredWords: []
      };
    }

    throw new Error("Brak odpowiedzi z serwera AI. Spróbuj ponownie.");
  } catch (err: any) {
    if (timedOut) {
      throw new Error("Przekroczono czas oczekiwania na odpowiedź modelu (timeout). Spróbuj ponownie.");
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", onExternalAbort);
  }
}

export async function fetchBuddyHints(params: {
  history: BuddyMessage[];
  cefrLevel: string;
  scenarioContext?: ActiveScenarioContext | null;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<BuddyHintItem[]> {
  try {
    const providerCfg = getStoredProviderConfig(params);

    if (isStandaloneAndroidApk()) {
      const { text } = await callStandaloneAiDirect({
        prompt: `Give 2 natural CEFR ${params.cefrLevel || 'B1'} English replies with Polish translations for this conversation. Return ONLY JSON: {"hints":[{"english":"...","polish":"..."},{"english":"...","polish":"..."}]}`,
        history: params.history.slice(-4),
        ...providerCfg,
        primaryModel: params.primaryModel,
        jsonMode: true,
        maxTokens: 320
      });
      const parsed = safeJsonParseStandalone<{ hints?: BuddyHintItem[] }>(text, { hints: [] });
      return Array.isArray(parsed.hints) ? parsed.hints.slice(0, 2) : [];
    }

    const response = await fetch("/api/buddy/hints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...params,
        ...providerCfg
      })
    });

    if (!response.ok) return [];
    const data = await response.json();
    return Array.isArray(data.hints) ? data.hints : [];
  } catch {
    return [];
  }
}

export async function transcribeBilingualAudio(params: {
  audioBase64: string;
  mimeType: string;
  apiKey?: string;
  groqApiKey?: string;
  aiProvider?: AIProvider;
  timeoutMs?: number;
}): Promise<{ transcript: string; usedModel?: string; error?: string }> {
  const providerCfg = getStoredProviderConfig(params);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 22000);

  try {
    const response = await fetch("/api/buddy/transcribe-bilingual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        ...providerCfg
      }),
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        transcript: "",
        error: data?.error || `Błąd transkrypcji (${response.status})`
      };
    }

    const transcript = typeof data?.transcript === "string" ? data.transcript.trim() : "";
    return {
      transcript,
      usedModel: typeof data?.usedModel === "string" ? data.usedModel : undefined
    };
  } catch (err: any) {
    return {
      transcript: "",
      error:
        err?.name === "AbortError"
          ? "Przekroczono czas rozpoznawania mowy. Spróbuj ponownie."
          : "Błąd połączenia podczas rozpoznawania mowy."
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function translateAndExtractPhrase(params: {
  selectedText?: string;
  fullMessage: string;
  cefrLevel: string;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<{ phrase: string; translation: string; example: string }> {
  const providerCfg = getStoredProviderConfig(params);

  const response = await fetch("/api/buddy/translate-phrase", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      ...providerCfg
    })
  });

  const data = await response.json();
  return {
    phrase: String(data.phrase || params.selectedText || params.fullMessage),
    translation: String(data.translation || "Przydatny zwrot z rozmowy z Buddy"),
    example: String(data.example || params.fullMessage)
  };
}

export async function translateMessageToPolish(params: {
  text: string;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<string> {
  const providerCfg = getStoredProviderConfig(params);

  if (isStandaloneAndroidApk()) {
    const { text } = await callStandaloneAiDirect({
      prompt: `Translate this English message into natural Polish. Return ONLY the Polish translation:\n${params.text}`,
      ...providerCfg,
      primaryModel: params.primaryModel,
      temperature: 0.2,
      maxTokens: 300
    });
    return text.trim();
  }

  const response = await fetch("/api/buddy/translate-message", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      ...providerCfg
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.translation) {
    throw new Error(data.error || "Nie udało się przetłumaczyć wypowiedzi.");
  }
  return String(data.translation).trim();
}

export async function analyzeBuddySessionWithAI(params: {
  messages: BuddyMessage[];
  settings: BuddySettings;
  examinerLevel?: string;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<BuddyAnalystReport | null> {
  try {
    const providerCfg = getStoredProviderConfig(params);

    const response = await fetch("/api/buddy/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        ...params,
        ...providerCfg
      })
    });

    if (!response.ok) return null;
    const report: BuddyAnalystReport = await response.json();
    return report;
  } catch (err) {
    console.warn("Buddy session analyst fallback:", err);
    return null;
  }
}

export interface GeneratedTopicModule {
  topic: string;
  description: string;
  phrases: string[];
  phraseTranslations: Record<string, string>;
  questions: string[];
  level: string;
  usedModel?: string;
}

export async function generateCustomTopicWithAI(params: {
  topic: string;
  description?: string;
  cefrLevel: string;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<GeneratedTopicModule> {
  const providerCfg = getStoredProviderConfig(params);

  const response = await fetch("/api/topics/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...params,
      ...providerCfg
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Failed to generate topic (${response.status})`);
  }

  return data as GeneratedTopicModule;
}

export interface FastTalkItemInput {
  targetEnglish: string;
  polishTranslation: string;
  userSpoken: string;
  reactionTimeSec: number;
  localScorePercent: number;
}

export interface FastTalkAiItemEvaluation {
  index: number;
  score: number;
  status: 'perfect' | 'synonym' | 'partial' | 'missed';
  feedback: string;
  naturalAlternative?: string;
}

export interface FastTalkAiReport {
  overallAiScore: number | null;
  reflexGrade: string | null;
  coachSummary: string;
  strengths: string[];
  focusAreas: string[];
  evaluations: FastTalkAiItemEvaluation[];
  usedModel?: string;
}

export async function evaluateFastTalkWithAI(params: {
  items: FastTalkItemInput[];
  challengeMode: 'pl_to_en' | 'en_speed' | 'cloze';
  secondsPerPhrase: 3 | 5 | 10;
  cefrLevel: string;
  uiLanguage: 'pl' | 'en';
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<FastTalkAiReport | null> {
  try {
    const providerCfg = getStoredProviderConfig(params);

    if (isStandaloneAndroidApk()) {
      const langLabel = params.uiLanguage === 'en' ? 'English' : 'Polish';
      const { text, usedModel } = await callStandaloneAiDirect({
        prompt: `Evaluate this Fast-Talk speaking reflex drill (${params.secondsPerPhrase}s/phrase, CEFR ${params.cefrLevel}). Return ONLY valid JSON: {"overallAiScore":85,"reflexGrade":"A","coachSummary":"2 sentences in ${langLabel}","strengths":["..."],"focusAreas":["..."],"evaluations":[{"index":0,"score":90,"status":"perfect","feedback":"...","naturalAlternative":""}]}\nItems:\n${JSON.stringify(params.items)}`,
        ...providerCfg,
        primaryModel: params.primaryModel,
        jsonMode: true,
        temperature: 0.3,
        maxTokens: 1200
      });
      const parsed = safeJsonParseStandalone<FastTalkAiReport | null>(text, null);
      return parsed ? { ...parsed, usedModel } : null;
    }

    const response = await fetch('/api/buddy/fast-talk-evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        ...providerCfg
      })
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data as FastTalkAiReport;
  } catch (err) {
    console.warn('Fast-Talk AI evaluation fallback to local scoring:', err);
    return null;
  }
}

export interface AiPhraseMemoryKitResponse {
  mentalImagePl: string;
  polishTrapWrong: string;
  polishTrapExplanationPl: string;
  corePatternEn: string;
  variants: Array<{
    english: string;
    polish: string;
    slotHighlight: string;
  }>;
  usedModel?: string;
}

export async function generateAiMemoryHookAndPatterns(params: {
  phrase: string;
  translation: string;
  context?: string;
  cefrLevel: string;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: AIProvider;
  groqApiKey?: string;
  groqModel?: string;
}): Promise<AiPhraseMemoryKitResponse | null> {
  try {
    const providerCfg = getStoredProviderConfig(params);

    if (isStandaloneAndroidApk()) {
      const { text, usedModel } = await callStandaloneAiDirect({
        prompt: `Generate a cognitive memory kit in Polish for English phrase "${params.phrase}" (${params.translation}, CEFR ${params.cefrLevel}). Return ONLY JSON: {"mentalImagePl":"...","polishTrapWrong":"❌ ...","polishTrapExplanationPl":"...","corePatternEn":"...","variants":[{"english":"...","polish":"...","slotHighlight":"..."}]}`,
        ...providerCfg,
        primaryModel: params.primaryModel,
        jsonMode: true,
        temperature: 0.4,
        maxTokens: 700
      });
      const parsed = safeJsonParseStandalone<AiPhraseMemoryKitResponse | null>(text, null);
      return parsed ? { ...parsed, usedModel } : null;
    }

    const response = await fetch('/api/buddy/phrase-memory-hook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...params,
        ...providerCfg
      })
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data as AiPhraseMemoryKitResponse;
  } catch (err) {
    console.warn('Phrase memory hook AI error:', err);
    return null;
  }
}



/** One short corrected sentence + one-line reason, used by the post-turn card. */
export async function correctSentence(params: {
  text: string;
  apiKey?: string;
  groqApiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
}): Promise<{ corrected: string; why: string; error?: string }> {
  const providerCfg = getStoredProviderConfig(params);
  try {
    const res = await fetch('/api/buddy/correct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: params.text, ...providerCfg })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { corrected: '', why: '', error: data?.error || 'Correction failed' };
    return { corrected: String(data.corrected || ''), why: String(data.why || '') };
  } catch {
    return { corrected: '', why: '', error: 'Network error' };
  }
}
