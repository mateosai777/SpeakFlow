import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import fs from "node:fs";
import path from "node:path";

import { buildBuddyPrompt } from "./buddy.prompt";
import {
  buildLanguagePolicyDirective,
  detectUserLanguageIntent
} from "./buddy.language";
import {
  detectGentleWordRecovery,
  detectPolishWordsWithAI,
  mergeRecoveredWords
} from "./buddy.word-recovery";
import {
  DEFAULT_PRIMARY_MODEL,
  DEFAULT_FALLBACK_MODEL,
  normalizeGeminiModel,
  createGeminiClient,
  withTimeout,
  isRateLimitError,
  markModelCooldown,
  selectAvailableModels
} from "./model-quota";
import {
  resolveGroqApiKey,
  generateGroqChatCompletion,
  streamGroqChatCompletion
} from "./groq.service";

import type {
  BuddyChatRequest,
  BuddyChatResponse,
  BuddyMessage
} from "./buddy.types";

const ROLLING_HISTORY_LIMIT = 10;
const MODEL_ATTEMPT_TIMEOUT_MS = 14000;
const STREAM_FIRST_CHUNK_TIMEOUT_MS = 12000;
const STREAM_CHUNK_STALL_TIMEOUT_MS = 10000;

const basePrompt = fs.readFileSync(
  path.join(
    process.cwd(),
    "server/prompts/buddy.system.txt"
  ),
  "utf8"
);

/**
 * Builds low-latency, model-compatible config for real-time voice chat.
 * Disables heavy thinking overhead that causes 10-25s stalls after 2-3 turns.
 */
function buildVoiceModelConfig(
  model: string,
  systemInstruction: string,
  temperature: number = 0.8
) {
  if (model.startsWith("gemini-4-")) {
    return {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
    };
  }

  if (model.startsWith("gemini-3")) {
    return {
      systemInstruction,
      temperature,
      thinkingConfig: {
        thinkingLevel: model.includes("lite")
          ? ThinkingLevel.MINIMAL
          : ThinkingLevel.LOW
      }
    };
  }

  if (model.startsWith("gemini-2.5-flash")) {
    return {
      systemInstruction,
      temperature,
      maxOutputTokens: 360,
      thinkingConfig: { thinkingBudget: 0 }
    };
  }

  return {
    systemInstruction,
    temperature
  };
}

/**
 * Sanitizes and compacts conversation history into strictly alternating user/model turns,
 * filtering out error banners and capping to a rolling window (last 10 messages = 5 turns).
 */
function buildNormalizedContents(history: BuddyMessage[], currentMessage: string) {
  const cleaned = (history || [])
    .filter(item => {
      if (!item || typeof item.text !== "string") return false;
      const t = item.text.trim();
      if (!t) return false;
      if (item.role === "model" && (t.startsWith("Error:") || t.startsWith("Błąd:"))) {
        return false;
      }
      return item.role === "user" || item.role === "model";
    })
    .slice(-ROLLING_HISTORY_LIMIT);

  const turns: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> = [];

  for (const item of cleaned) {
    const text = item.text.trim();
    const last = turns[turns.length - 1];
    if (last && last.role === item.role) {
      last.parts[0].text = `${last.parts[0].text}\n${text}`;
    } else {
      turns.push({ role: item.role, parts: [{ text }] });
    }
  }

  while (turns.length > 0 && turns[0].role === "model") {
    turns.shift();
  }

  const cleanCurrent = currentMessage.trim();
  const lastTurn = turns[turns.length - 1];
  if (lastTurn && lastTurn.role === "user") {
    lastTurn.parts[0].text = `${lastTurn.parts[0].text}\n${cleanCurrent}`;
  } else {
    turns.push({ role: "user", parts: [{ text: cleanCurrent }] });
  }

  return turns;
}

function buildGroqMessages(
  turns: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>
): Array<{ role: "user" | "assistant"; content: string }> {
  return turns.map(t => ({
    role: t.role === "model" ? "assistant" : "user",
    content: t.parts.map(p => p.text).join("\n")
  }));
}

function buildModelChain(apiKey: string, primaryModel?: string, fallbackModel?: string): string[] {
  const candidates = [
    normalizeGeminiModel(primaryModel, DEFAULT_PRIMARY_MODEL),
    normalizeGeminiModel(fallbackModel, DEFAULT_FALLBACK_MODEL),
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.5-flash-lite",
    "gemini-4-hydrogen"
  ].filter((m): m is string => typeof m === "string" && m.trim().length > 0);

  return selectAvailableModels(apiKey, candidates);
}

function isFatalAuthError(err: any): boolean {
  const msg = String(err?.message || "");
  return (
    msg.includes("API_KEY_INVALID") ||
    msg.includes("API key not valid") ||
    msg.includes("PERMISSION_DENIED") ||
    err?.status === 401 ||
    err?.status === 403
  );
}

function isTransientServerError(err: any): boolean {
  if (isRateLimitError(err)) return false;
  const msg = String(err?.message || "").toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("econnreset") ||
    msg.includes("fetch failed")
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function prepareBuddyContext(request: BuddyChatRequest) {
  const effectiveApiKey = (request.apiKey || process.env.GEMINI_API_KEY || "").trim();
  const effectiveGroqKey = resolveGroqApiKey(request.groqApiKey);
  const aiProvider = request.aiProvider || "auto";

  if (!effectiveApiKey && !effectiveGroqKey) {
    throw new Error(
      "Brak klucza API (Gemini lub Groq). Wpisz swój klucz API w zakładce Ustawienia."
    );
  }

  const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;

  const languageDirective = buildLanguagePolicyDirective(
    detectUserLanguageIntent(request.message)
  );

  const baseSystemInstruction = buildBuddyPrompt(
    basePrompt,
    request.settings,
    request.memory,
    {
      personality: request.personality,
      customPrompt: request.customPrompt,
      useCustomPrompt: request.useCustomPrompt,
      scenarioContext: request.scenarioContext,
      promptOverrides: request.promptOverrides
    }
  );

  const systemInstruction = languageDirective
    ? `${baseSystemInstruction}\n\n${languageDirective}`
    : baseSystemInstruction;

  const contents = buildNormalizedContents(request.history || [], request.message);
  const groqMessages = buildGroqMessages(contents);
  const modelChain = effectiveApiKey
    ? buildModelChain(effectiveApiKey, request.primaryModel, request.fallbackModel)
    : [];

  return {
    ai,
    effectiveApiKey,
    effectiveGroqKey,
    aiProvider,
    systemInstruction,
    contents,
    groqMessages,
    modelChain
  };
}

export async function generateBuddyReply(
  request: BuddyChatRequest
): Promise<BuddyChatResponse> {
  const {
    ai,
    effectiveApiKey,
    effectiveGroqKey,
    aiProvider,
    systemInstruction,
    contents,
    groqMessages,
    modelChain
  } = prepareBuddyContext(request);

  const aiWordRecoveryPromise = request.settings.wordRecoveryEnabled
    ? detectPolishWordsWithAI(ai, request.message, effectiveApiKey, effectiveGroqKey).catch(() => [])
    : Promise.resolve([]);

  let lastError: any = null;
  let finalReply = "";
  let usedModel = "";

  const preferGroqFirst =
    (aiProvider === "groq" || aiProvider === "auto") && Boolean(effectiveGroqKey);

  // 1. Try Groq LPU first when preferred
  if (preferGroqFirst) {
    try {
      const groqRes = await generateGroqChatCompletion({
        apiKey: effectiveGroqKey,
        primaryModel: request.groqModel,
        systemPrompt: systemInstruction,
        messages: groqMessages,
        temperature: 0.75,
        maxTokens: 360
      });
      finalReply = groqRes.text;
      usedModel = groqRes.usedModel;
    } catch (groqErr: any) {
      lastError = groqErr;
      console.log("[BuddyService] Groq LPU failed, falling back to Gemini:", groqErr?.message || groqErr);
    }
  }

  // 2. Try Gemini if not yet answered
  if (!finalReply && ai && modelChain.length > 0) {
    for (let i = 0; i < modelChain.length; i++) {
      const modelName = modelChain[i];
      const maxAttempts = i === 0 ? 2 : 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const result = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents,
              config: buildVoiceModelConfig(modelName, systemInstruction, 0.8)
            }),
            MODEL_ATTEMPT_TIMEOUT_MS,
            modelName
          );

          const text = (result.text || "").trim();
          if (!text) {
            throw new Error(`Empty response from ${modelName}`);
          }

          finalReply = text;
          usedModel = modelName;
          break;
        } catch (err: any) {
          lastError = err;
          markModelCooldown(effectiveApiKey, modelName, err);

          if (isFatalAuthError(err)) {
            break;
          }

          if (isRateLimitError(err)) {
            console.log(`[BuddyService] ${modelName} hit quota limit (429), switching to fallback model.`);
            break;
          }

          if (attempt < maxAttempts && isTransientServerError(err)) {
            await sleep(900);
            continue;
          }
          console.log(`[BuddyService] ${modelName} unavailable, trying next fallback model.`);
          break;
        }
      }

      if (finalReply) break;
    }
  }

  // 3. Cross-provider fallback: if Gemini was preferred first and failed (e.g. 429), try Groq LPU!
  if (!finalReply && !preferGroqFirst && effectiveGroqKey) {
    try {
      const groqRes = await generateGroqChatCompletion({
        apiKey: effectiveGroqKey,
        primaryModel: request.groqModel,
        systemPrompt: systemInstruction,
        messages: groqMessages,
        temperature: 0.75,
        maxTokens: 360
      });
      finalReply = groqRes.text;
      usedModel = groqRes.usedModel;
    } catch (groqErr: any) {
      lastError = groqErr;
    }
  }

  if (!finalReply) {
    throw lastError || new Error("Buddy nie mógł wygenerować odpowiedzi. Spróbuj ponownie.");
  }

  let recoveredWords: BuddyChatResponse["recoveredWords"] = [];
  if (request.settings.wordRecoveryEnabled) {
    const aiRecovered = await Promise.race([
      aiWordRecoveryPromise,
      sleep(3500).then(() => [] as Awaited<typeof aiWordRecoveryPromise>)
    ]);
    const localRecovered = detectGentleWordRecovery(request.message, finalReply);
    recoveredWords = mergeRecoveredWords(aiRecovered, localRecovered);
  }

  return {
    assistant: "Buddy",
    reply: finalReply,
    usedModel,
    recoveredWords
  };
}

export async function streamBuddyReply(
  request: BuddyChatRequest,
  callbacks: {
    onChunk: (delta: string) => void;
    signal?: AbortSignal;
  }
): Promise<BuddyChatResponse> {
  const {
    ai,
    effectiveApiKey,
    effectiveGroqKey,
    aiProvider,
    systemInstruction,
    contents,
    groqMessages,
    modelChain
  } = prepareBuddyContext(request);

  const aiWordRecoveryPromise = request.settings.wordRecoveryEnabled
    ? detectPolishWordsWithAI(ai, request.message, effectiveApiKey, effectiveGroqKey).catch(() => [])
    : Promise.resolve([]);

  const finalizeReply = async (cleanReply: string, usedModel: string, maxWaitMs = 3500): Promise<BuddyChatResponse> => {
    let recoveredWords: BuddyChatResponse["recoveredWords"] = [];
    if (request.settings.wordRecoveryEnabled) {
      const aiRecovered = await Promise.race([
        aiWordRecoveryPromise,
        sleep(maxWaitMs).then(() => [] as Awaited<typeof aiWordRecoveryPromise>)
      ]);
      const localRecovered = detectGentleWordRecovery(request.message, cleanReply);
      recoveredWords = mergeRecoveredWords(aiRecovered, localRecovered);
    }
    return {
      assistant: "Buddy",
      reply: cleanReply,
      usedModel,
      recoveredWords
    };
  };

  let lastError: any = null;
  const preferGroqFirst =
    (aiProvider === "groq" || aiProvider === "auto") && Boolean(effectiveGroqKey);

  // 1. Try Groq LPU stream first when preferred (auto or groq)
  if (preferGroqFirst) {
    try {
      const groqStreamRes = await streamGroqChatCompletion({
        apiKey: effectiveGroqKey,
        primaryModel: request.groqModel,
        systemPrompt: systemInstruction,
        messages: groqMessages,
        temperature: 0.75,
        maxTokens: 360,
        signal: callbacks.signal,
        onChunk: callbacks.onChunk
      });
      return await finalizeReply(groqStreamRes.text, groqStreamRes.usedModel);
    } catch (groqErr: any) {
      lastError = groqErr;
      if (callbacks.signal?.aborted) throw groqErr;
      console.log("[BuddyStream] Groq LPU stream failed, falling back to Gemini:", groqErr?.message || groqErr);
    }
  }

  // 2. Try Gemini stream
  if (ai && modelChain.length > 0) {
    for (let i = 0; i < modelChain.length; i++) {
      const modelName = modelChain[i];
      const maxAttempts = i === 0 ? 2 : 1;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (callbacks.signal?.aborted) {
          throw new Error("Request aborted");
        }

        let emittedAnyChunk = false;
        let accumulated = "";

        try {
          const stream = await withTimeout(
            ai.models.generateContentStream({
              model: modelName,
              contents,
              config: buildVoiceModelConfig(modelName, systemInstruction, 0.8)
            }),
            STREAM_FIRST_CHUNK_TIMEOUT_MS,
            `${modelName} stream open`
          );

          const iterator = stream[Symbol.asyncIterator]();

          while (true) {
            if (callbacks.signal?.aborted) {
              throw new Error("Request aborted");
            }

            const stepTimeout = emittedAnyChunk
              ? STREAM_CHUNK_STALL_TIMEOUT_MS
              : STREAM_FIRST_CHUNK_TIMEOUT_MS;

            const { value, done } = await withTimeout(
              iterator.next(),
              stepTimeout,
              `${modelName} chunk`
            );

            if (done) break;

            const delta = value?.text || "";
            if (delta) {
              emittedAnyChunk = true;
              accumulated += delta;
              callbacks.onChunk(delta);
            }
          }

          const cleanReply = accumulated.trim();
          if (!cleanReply) {
            throw new Error(`Empty streamed response from ${modelName}`);
          }

          return await finalizeReply(cleanReply, modelName);
        } catch (err: any) {
          lastError = err;

          if (callbacks.signal?.aborted) {
            throw err;
          }

          markModelCooldown(effectiveApiKey, modelName, err);

          if (emittedAnyChunk && accumulated.trim().length >= 8) {
            return await finalizeReply(accumulated.trim(), modelName, 1200);
          }

          if (isFatalAuthError(err)) {
            break;
          }

          if (isRateLimitError(err)) {
            console.log(`[BuddyStream] ${modelName} hit quota limit (429), switching to fallback model.`);
            break;
          }

          if (!emittedAnyChunk && attempt < maxAttempts && isTransientServerError(err)) {
            await sleep(900);
            continue;
          }
          console.log(`[BuddyStream] ${modelName} unavailable, trying next fallback model.`);
          break;
        }
      }
    }
  }

  // 3. Cross-provider fallback: if Gemini was preferred first and failed (e.g. 429), fail over to Groq LPU!
  if (!preferGroqFirst && effectiveGroqKey) {
    try {
      const groqStreamRes = await streamGroqChatCompletion({
        apiKey: effectiveGroqKey,
        primaryModel: request.groqModel,
        systemPrompt: systemInstruction,
        messages: groqMessages,
        temperature: 0.75,
        maxTokens: 360,
        signal: callbacks.signal,
        onChunk: callbacks.onChunk
      });
      return await finalizeReply(groqStreamRes.text, groqStreamRes.usedModel);
    } catch (groqErr: any) {
      lastError = groqErr;
    }
  }

  throw lastError || new Error("Buddy nie mógł wygenerować odpowiedzi. Spróbuj ponownie.");
}
