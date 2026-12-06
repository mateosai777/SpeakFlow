const debugLog = (...args: unknown[]) => {
  if (process.env.DEBUG_BUDDY) debugLog(...args);
};

import {
  withTimeout,
  markModelCooldown,
  selectAvailableModels,
  isRateLimitError
} from "./model-quota";

export const GROQ_API_BASE = "https://api.groq.com/openai/v1";

export const DEFAULT_GROQ_CHAT_MODEL = "openai/gpt-oss-120b";
export const DEFAULT_GROQ_FAST_MODEL = "qwen/qwen3.8-27b";
export const DEFAULT_GROQ_STT_MODEL = "whisper-large-v3-turbo";

export const DEFAULT_GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "allam-2-7b"
];

/**
 * Reasoning models (gpt-oss) spend output tokens on hidden reasoning.
 * Keep that overhead minimal and out of the user-visible answer.
 */
function groqReasoningParams(modelName: string): Record<string, unknown> {
  return /gpt-oss/i.test(modelName)
    ? { reasoning_effort: "low", reasoning_format: "hidden" }
    : {};
}

export function resolveGroqApiKey(clientKey?: string): string {
  const clean = (clientKey || process.env.GROQ_API_KEY || "")
    .trim()
    .replace(/^["']|["']$/g, "");
  return clean;
}

export function isSupportedGroqChatModel(modelId: string): boolean {
  const id = (modelId || "").trim().toLowerCase();
  if (!id) return false;
  if (
    id.includes("whisper") ||
    id.includes("tts") ||
    id.includes("playai") ||
    id.includes("guard") ||
    id.includes("safeguard") ||
    id.includes("embed") ||
    id.includes("vision-preview")
  ) {
    return false;
  }
  return true;
}

export function buildGroqModelChain(
  apiKey: string,
  primaryModel?: string,
  fallbackModel?: string
): string[] {
  const candidates = [
    (primaryModel || "").trim() || DEFAULT_GROQ_CHAT_MODEL,
    (fallbackModel || "").trim() || DEFAULT_GROQ_FAST_MODEL,
    DEFAULT_GROQ_CHAT_MODEL,
    DEFAULT_GROQ_FAST_MODEL,
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b"
  ].filter(Boolean);

  return selectAvailableModels(`groq:${apiKey}`, candidates);
}

export async function fetchGroqChatModels(apiKey: string): Promise<string[]> {
  const cleanKey = resolveGroqApiKey(apiKey);
  if (!cleanKey) return DEFAULT_GROQ_MODELS;

  const response = await withTimeout(
    fetch(`${GROQ_API_BASE}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${cleanKey}`,
        "Content-Type": "application/json"
      }
    }),
    8000,
    "Groq models.list"
  );

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(
      `Groq API error (${response.status}): ${errText.slice(0, 180) || response.statusText}`
    );
  }

  const data: any = await response.json();
  const list: string[] = Array.isArray(data?.data)
    ? data.data
        .map((m: any) => String(m?.id || "").trim())
        .filter((id: string) => isSupportedGroqChatModel(id))
    : [];

  return Array.from(new Set([...DEFAULT_GROQ_MODELS, ...list]));
}

export async function verifyGroqApiKey(
  apiKey: string,
  preferredModel?: string
): Promise<{
  success: boolean;
  models: string[];
  usedModel?: string;
  warning?: string;
  error?: string;
}> {
  const cleanKey = resolveGroqApiKey(apiKey);
  if (!cleanKey) {
    return {
      success: false,
      models: DEFAULT_GROQ_MODELS,
      error: "Klucz Groq API jest wymagany."
    };
  }

  try {
    const models = await fetchGroqChatModels(cleanKey);
    return {
      success: true,
      models,
      usedModel: preferredModel || DEFAULT_GROQ_CHAT_MODEL
    };
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("401") || msg.toLowerCase().includes("invalid api key")) {
      return {
        success: false,
        models: DEFAULT_GROQ_MODELS,
        error:
          "Klucz Groq API jest nieprawidłowy (401). Upewnij się, że zaczyna się od gsk_ i został skopiowany z console.groq.com."
      };
    }
    if (msg.includes("429")) {
      return {
        success: true,
        models: DEFAULT_GROQ_MODELS,
        warning: "Klucz Groq API jest poprawny, ale chwilowo osiągnięto limit zapytań (429)."
      };
    }
    return {
      success: false,
      models: DEFAULT_GROQ_MODELS,
      error: msg || "Nie udało się zweryfikować klucza Groq API."
    };
  }
}

const WHISPER_HALLUCINATION_PATTERNS = [
  /^__silence__$/i,
  /^\[?(?:silence|noise|inaudible|background noise|music|blank_audio|no speech|cisza|szum)\]?\.?$/i,
  /^thank you(?:\s+very much)?\.?$/i,
  /^thanks for watching!?\.?$/i,
  /^subtitles by/i,
  /^napisy stworzone przez/i,
  /^amara\.org/i,
  /^\.+$/
];

export async function transcribeAudioWithGroq(params: {
  audioBase64: string;
  mimeType?: string;
  apiKey: string;
  prompt?: string;
}): Promise<{ transcript: string; usedModel: string }> {
  const cleanKey = resolveGroqApiKey(params.apiKey);
  if (!cleanKey) {
    throw new Error("Brak klucza Groq API do transkrypcji Whisper.");
  }

  const audioBuffer = Buffer.from(params.audioBase64, "base64");
  const cleanMime = (params.mimeType || "audio/wav").split(";")[0].trim() || "audio/wav";
  const ext = cleanMime.includes("webm")
    ? "webm"
    : cleanMime.includes("mp4") || cleanMime.includes("m4a")
    ? "m4a"
    : "wav";

  const sttModels = selectAvailableModels(`groq:${cleanKey}`, [
    DEFAULT_GROQ_STT_MODEL,
    "whisper-large-v3"
  ]);

  let lastErr: any = null;

  for (const sttModel of sttModels) {
    try {
      const form = new FormData();
      const blob = new Blob([audioBuffer], { type: cleanMime });
      form.append("file", blob, `utterance.${ext}`);
      form.append("model", sttModel);
      form.append("temperature", "0");
      form.append("response_format", "verbose_json");
      form.append(
        "prompt",
        params.prompt ||
          "Bilingual English and Polish speaker practicing English conversation. Keep English words in English and Polish words in Polish (np. sklep, samochód, praca, zmęczony)."
      );

      const response = await withTimeout(
        fetch(`${GROQ_API_BASE}/audio/transcriptions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cleanKey}`
          },
          body: form
        }),
        9500,
        `Groq STT ${sttModel}`
      );

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        const errorObj: any = new Error(
          `Groq STT ${sttModel} error (${response.status}): ${errText.slice(0, 160)}`
        );
        errorObj.status = response.status;
        throw errorObj;
      }

      const data: any = await response.json();

      // Check Whisper no_speech_prob if segments are present in verbose_json
      if (Array.isArray(data?.segments) && data.segments.length > 0) {
        const avgNoSpeech =
          data.segments.reduce(
            (acc: number, seg: any) => acc + (Number(seg?.no_speech_prob) || 0),
            0
          ) / data.segments.length;
        if (avgNoSpeech > 0.86) {
          return { transcript: "", usedModel: `groq:${sttModel}` };
        }
      }

      const rawText = String(data?.text || "")
        .trim()
        .replace(/^["'„”]+|["'„”]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();

      if (
        !rawText ||
        WHISPER_HALLUCINATION_PATTERNS.some(regex => regex.test(rawText))
      ) {
        return { transcript: "", usedModel: `groq:${sttModel}` };
      }

      return {
        transcript: rawText,
        usedModel: `groq:${sttModel}`
      };
    } catch (err: any) {
      lastErr = err;
      markModelCooldown(`groq:${cleanKey}`, sttModel, err);
      debugLog(`[GroqSTT] ${sttModel} failed, trying fallback:`, err?.message || err);
    }
  }

  throw lastErr || new Error("Transkrypcja Groq Whisper nie powiodła się.");
}

export async function generateGroqChatCompletion(params: {
  apiKey: string;
  primaryModel?: string;
  fallbackModel?: string;
  systemPrompt?: string;
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
}): Promise<{ text: string; usedModel: string }> {
  const cleanKey = resolveGroqApiKey(params.apiKey);
  if (!cleanKey) {
    throw new Error("Brak klucza Groq API.");
  }

  const modelChain = buildGroqModelChain(
    cleanKey,
    params.primaryModel,
    params.fallbackModel
  );

  const fullMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [];
  if (params.systemPrompt) {
    fullMessages.push({ role: "system", content: params.systemPrompt });
  }
  for (const m of params.messages) {
    fullMessages.push(m);
  }

  let lastErr: any = null;

  for (const modelName of modelChain) {
    try {
      const payload: Record<string, any> = {
        model: modelName,
        messages: fullMessages,
        temperature: params.temperature ?? 0.7,
        max_tokens: params.maxTokens ?? 450,
        ...groqReasoningParams(modelName)
      };
      if (params.jsonMode) {
        payload.response_format = { type: "json_object" };
      }

      const response = await withTimeout(
        fetch(`${GROQ_API_BASE}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        }),
        params.timeoutMs ?? 12000,
        `Groq ${modelName}`
      );

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        const errObj: any = new Error(
          `Groq ${modelName} (${response.status}): ${errText.slice(0, 180)}`
        );
        errObj.status = response.status;
        throw errObj;
      }

      const data: any = await response.json();
      const text = String(data?.choices?.[0]?.message?.content || "").trim();
      if (!text) {
        throw new Error(`Empty response from Groq ${modelName}`);
      }

      return {
        text,
        usedModel: `groq:${modelName}`
      };
    } catch (err: any) {
      lastErr = err;
      markModelCooldown(`groq:${cleanKey}`, modelName, err);
      if (err?.status === 401) {
        throw err;
      }
      debugLog(`[GroqChat] ${modelName} unavailable, trying next Groq model.`);
    }
  }

  throw lastErr || new Error("Wszystkie modele Groq LPU są chwilowo niedostępne.");
}

export async function streamGroqChatCompletion(params: {
  apiKey: string;
  primaryModel?: string;
  fallbackModel?: string;
  systemPrompt?: string;
  messages: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  onChunk: (delta: string) => void;
}): Promise<{ text: string; usedModel: string }> {
  const cleanKey = resolveGroqApiKey(params.apiKey);
  if (!cleanKey) {
    throw new Error("Brak klucza Groq API.");
  }

  const modelChain = buildGroqModelChain(
    cleanKey,
    params.primaryModel,
    params.fallbackModel
  );

  const fullMessages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [];
  if (params.systemPrompt) {
    fullMessages.push({ role: "system", content: params.systemPrompt });
  }
  for (const m of params.messages) {
    fullMessages.push(m);
  }

  let lastErr: any = null;

  for (const modelName of modelChain) {
    if (params.signal?.aborted) {
      throw new Error("Request aborted");
    }

    let emittedAnyChunk = false;
    let accumulated = "";

    try {
      const response = await withTimeout(
        fetch(`${GROQ_API_BASE}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cleanKey}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream"
          },
          body: JSON.stringify({
            model: modelName,
            messages: fullMessages,
            temperature: params.temperature ?? 0.75,
            max_tokens: params.maxTokens ?? 360,
            stream: true,
            ...groqReasoningParams(modelName)
          }),
          signal: params.signal
        }),
        9000,
        `Groq stream open (${modelName})`
      );

      if (!response.ok || !response.body) {
        const errText = await response.text().catch(() => "");
        const errObj: any = new Error(
          `Groq stream ${modelName} (${response.status}): ${errText.slice(0, 180)}`
        );
        errObj.status = response.status;
        throw errObj;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        if (params.signal?.aborted) {
          throw new Error("Request aborted");
        }

        const { value, done } = await withTimeout(
          reader.read(),
          8000,
          `Groq chunk (${modelName})`
        );
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr || payloadStr === "[DONE]") continue;

          try {
            const parsed = JSON.parse(payloadStr);
            const delta = parsed?.choices?.[0]?.delta?.content || "";
            if (delta) {
              emittedAnyChunk = true;
              accumulated += delta;
              params.onChunk(delta);
            }
          } catch {
            // Ignore partial JSON lines
          }
        }
      }

      const cleanReply = accumulated.trim();
      if (!cleanReply) {
        throw new Error(`Empty streamed response from Groq ${modelName}`);
      }

      return {
        text: cleanReply,
        usedModel: `groq:${modelName}`
      };
    } catch (err: any) {
      lastErr = err;
      if (params.signal?.aborted) throw err;

      markModelCooldown(`groq:${cleanKey}`, modelName, err);

      if (emittedAnyChunk && accumulated.trim().length >= 8) {
        return {
          text: accumulated.trim(),
          usedModel: `groq:${modelName}`
        };
      }

      if (err?.status === 401) {
        throw err;
      }

      if (isRateLimitError(err)) {
        debugLog(`[GroqStream] ${modelName} hit rate limit (429), switching to next Groq model.`);
        continue;
      }
      debugLog(`[GroqStream] ${modelName} failed, trying next model:`, err?.message || err);
    }
  }

  throw lastErr || new Error("Groq LPU stream failed.");
}
