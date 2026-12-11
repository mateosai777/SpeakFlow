import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import fs from "node:fs";
import path from "node:path";
import type {
  BuddyAnalystReport,
  BuddyMessage,
  BuddySettings
} from "./buddy.types";
import { detectGentleWordRecovery } from "./buddy.word-recovery";
import {
  withTimeout,
  createGeminiClient,
  normalizeGeminiModel,
  markModelCooldown,
  selectAvailableModels
} from "./model-quota";
import {
  resolveGroqApiKey,
  generateGroqChatCompletion
} from "./groq.service";

const analystSystemPrompt = fs.readFileSync(
  path.join(process.cwd(), "server/prompts/buddy.analyst.txt"),
  "utf8"
);

const ANALYST_TIMEOUT_MS = 20000;

function buildAnalystConfig(modelName: string) {
  if (modelName.startsWith("gemini-4-")) {
    return {
      systemInstruction: analystSystemPrompt,
      responseMimeType: "application/json",
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }
    };
  }
  if (modelName.startsWith("gemini-3")) {
    return {
      systemInstruction: analystSystemPrompt,
      responseMimeType: "application/json",
      temperature: 0.2,
      thinkingConfig: {
        thinkingLevel: modelName.includes("lite")
          ? ThinkingLevel.MINIMAL
          : ThinkingLevel.LOW
      }
    };
  }
  if (modelName.startsWith("gemini-2.5-flash")) {
    return {
      systemInstruction: analystSystemPrompt,
      responseMimeType: "application/json",
      temperature: 0.2,
      thinkingConfig: { thinkingBudget: 0 }
    };
  }
  return {
    systemInstruction: analystSystemPrompt,
    responseMimeType: "application/json",
    temperature: 0.2
  };
}

function safeParseJsonObject(raw: string): Record<string, any> {
  if (!raw || typeof raw !== "string") return {};
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    const direct = JSON.parse(stripped);
    if (direct && typeof direct === "object" && !Array.isArray(direct)) {
      return direct;
    }
  } catch {
    // Fall through to substring extraction
  }

  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      const sliced = JSON.parse(stripped.slice(start, end + 1));
      if (sliced && typeof sliced === "object" && !Array.isArray(sliced)) {
        return sliced;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export async function analyzeBuddyConversation(params: {
  messages: BuddyMessage[];
  settings: BuddySettings;
  examinerLevel?: string;
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  aiProvider?: "auto" | "groq" | "gemini";
  groqApiKey?: string;
  groqModel?: string;
}): Promise<BuddyAnalystReport> {
  const effectiveApiKey = (params.apiKey || "").trim();
  const effectiveGroqKey = resolveGroqApiKey(params.groqApiKey);
  const aiProvider = params.aiProvider || "auto";

  const cleanMessages = (params.messages || []).filter(
    m => m && typeof m.text === "string" && m.text.trim() && !m.text.startsWith("Error:")
  );
  const userMessages = cleanMessages.filter(m => m.role === "user");

  // Local deterministic Gentle Word Recovery across the whole transcript
  const localReplacements: Array<{
    polishWord: string;
    englishWord: string;
    contextSentence?: string;
  }> = [];
  const seenPl = new Set<string>();

  if (params.settings.wordRecoveryEnabled) {
    for (let i = 0; i < cleanMessages.length; i++) {
      const msg = cleanMessages[i];
      if (msg.role === "user") {
        const nextReply =
          cleanMessages[i + 1]?.role === "model" ? cleanMessages[i + 1].text : "";
        const pairs = detectGentleWordRecovery(msg.text, nextReply);
        for (const p of pairs) {
          if (!seenPl.has(p.polishWord)) {
            seenPl.add(p.polishWord);
            localReplacements.push(p);
          }
        }
      }
    }
  }

  const buildLocalFallbackReport = (): BuddyAnalystReport => ({
    summary: "Sesja rozmowy z Buddy zakończona pomyślnie.",
    positive_observations: [
      "Aktywne utrzymywanie konwersacji w języku angielskim bez przerywania wątku."
    ],
    recurring_mistakes: [],
    polish_word_replacements: localReplacements,
    useful_expressions: [],
    suggested_cefr_adjustments: `Kontynuuj rozmowy na poziomie ${params.settings.cefrLevel}.`,
    extracted_interests: []
  });

  if ((!effectiveApiKey && !effectiveGroqKey) || userMessages.length === 0) {
    return buildLocalFallbackReport();
  }

  const transcriptText = cleanMessages
    .slice(-40)
    .map(m => `${m.role === "user" ? "Learner" : "Buddy"}: ${m.text}`)
    .join("\n");

  const prompt = `
Learner configured CEFR Level: ${params.settings.cefrLevel}
Examiner Strictness Level: ${(params.examinerLevel || "medium").toUpperCase()}
Correction Mode during chat: ${params.settings.correctionMode.toUpperCase()}

Conversation Transcript:
${transcriptText}

Analyze the learner's English and return the JSON report.
IMPORTANT: In "recurring_mistakes", every "original" field MUST be an exact substring copied verbatim from the Learner's lines.
  `.trim();

  let rawJson = "";
  const preferGroqFirst =
    (aiProvider === "groq" || aiProvider === "auto") && Boolean(effectiveGroqKey);

  // 1. Try Groq first if preferred
  if (preferGroqFirst) {
    try {
      const groqRes = await generateGroqChatCompletion({
        apiKey: effectiveGroqKey,
        primaryModel: params.groqModel,
        systemPrompt: analystSystemPrompt,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
        maxTokens: 1200,
        jsonMode: true,
        timeoutMs: ANALYST_TIMEOUT_MS
      });
      if (groqRes.text) {
        rawJson = groqRes.text;
      }
    } catch (groqErr: any) {
      console.log("[BuddyAnalyst] Groq failed, falling back to Gemini:", groqErr?.message || groqErr);
    }
  }

  // 2. Try Gemini if not answered yet
  if (!rawJson && effectiveApiKey) {
    const ai = createGeminiClient(effectiveApiKey);
    const modelChain = selectAvailableModels(effectiveApiKey, [
      normalizeGeminiModel(params.primaryModel, "gemini-3.1-flash-lite"),
      normalizeGeminiModel(params.fallbackModel, "gemini-3.8-flash"),
      "gemini-3.1-flash-lite",
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "gemini-4-hydrogen"
    ]);

    for (const modelName of modelChain) {
      try {
        const res = await withTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: buildAnalystConfig(modelName)
          }),
          ANALYST_TIMEOUT_MS,
          modelName
        );
        if (res?.text && res.text.trim()) {
          rawJson = res.text;
          break;
        }
      } catch (err: any) {
        markModelCooldown(effectiveApiKey, modelName, err);
        const msg = String(err?.message || "");
        console.log(`[BuddyAnalyst] ${modelName} skipped, trying fallback.`);
        if (msg.includes("API_KEY_INVALID") || msg.includes("API key not valid")) {
          break;
        }
      }
    }
  }

  // 3. Cross-provider fallback to Groq if Gemini failed
  if (!rawJson && !preferGroqFirst && effectiveGroqKey) {
    try {
      const groqRes = await generateGroqChatCompletion({
        apiKey: effectiveGroqKey,
        primaryModel: params.groqModel,
        systemPrompt: analystSystemPrompt,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
        maxTokens: 1200,
        jsonMode: true,
        timeoutMs: ANALYST_TIMEOUT_MS
      });
      if (groqRes.text) {
        rawJson = groqRes.text;
      }
    } catch {
      // Fallback report below
    }
  }

  if (!rawJson) {
    return buildLocalFallbackReport();
  }

  const parsed = safeParseJsonObject(rawJson);

  // Merge AI polish_word_replacements with deterministic local replacements only if wordRecoveryEnabled is true
  const aiReplacements =
    params.settings.wordRecoveryEnabled && Array.isArray(parsed.polish_word_replacements)
      ? parsed.polish_word_replacements
      : [];

  for (const r of aiReplacements) {
    const pl = String(r.polishWord || "").toLowerCase().trim();
    const en = String(r.englishWord || "").trim();
    if (pl && en && !seenPl.has(pl)) {
      seenPl.add(pl);
      localReplacements.push({
        polishWord: pl,
        englishWord: en,
        contextSentence: r.contextSentence ? String(r.contextSentence) : undefined
      });
    }
  }

  return {
    summary:
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary
        : "Dobra, naturalna rozmowa z Buddy!",
    positive_observations: Array.isArray(parsed.positive_observations) && parsed.positive_observations.length > 0
      ? parsed.positive_observations.map(String)
      : ["Swobodna komunikacja i zaangażowanie w rozmowę."],
    recurring_mistakes: Array.isArray(parsed.recurring_mistakes)
      ? parsed.recurring_mistakes.map((m: any) => ({
          original: String(m.original || ""),
          correction: String(m.correction || ""),
          category: ["grammar", "vocabulary", "collocation", "style"].includes(m.category)
            ? m.category
            : "grammar",
          explanation: String(m.explanation || "")
        }))
      : [],
    polish_word_replacements: localReplacements,
    useful_expressions: Array.isArray(parsed.useful_expressions)
      ? parsed.useful_expressions.map((u: any) => ({
          phrase: String(u.phrase || ""),
          translation: String(u.translation || ""),
          example: String(u.example || "")
        }))
      : [],
    suggested_cefr_adjustments:
      typeof parsed.suggested_cefr_adjustments === "string" && parsed.suggested_cefr_adjustments.trim()
        ? parsed.suggested_cefr_adjustments
        : `Poziom ${params.settings.cefrLevel} jest dobrze dopasowany.`,
    extracted_interests: Array.isArray(parsed.extracted_interests)
      ? parsed.extracted_interests.map(String)
      : []
  };
}
