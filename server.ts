import express from 'express';
import compression from 'compression';
import http from 'http';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { GoogleGenAI, Type } from '@google/genai';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import { generateBuddyReply, streamBuddyReply } from './server/buddy/buddy.service';
import { validateBuddySettings } from './server/buddy/buddy.settings';
import { analyzeBuddyConversation } from './server/buddy/buddy.analyst';
import {
  DEFAULT_PRIMARY_MODEL,
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_GEMINI_MODELS,
  normalizeGeminiModel,
  isSupportedChatModel,
  createGeminiClient,
  sanitizeModelConfig,
  safeParseJson,
  markModelCooldown,
  selectAvailableModels
} from './server/buddy/model-quota';
import {
  DEFAULT_GROQ_MODELS,
  resolveGroqApiKey,
  verifyGroqApiKey,
  fetchGroqChatModels,
  transcribeAudioWithGroq,
  generateGroqChatCompletion
} from './server/buddy/groq.service';
import {
  readAppRelease,
  generateOtaManifest,
  getGitStatusSummary,
  performGitCommitAndPush,
  pullUpdatesFromGitHubAndCompare
} from './server/otaUpdate.service';

dotenv.config();

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  // Caddy proxies from 127.0.0.1; trust its X-Forwarded-For so rate limits are per client.
  app.set('trust proxy', 'loopback');
  // Baseline security headers. CSP stays permissive enough for Vite's inlined
  // modulepreload/style tags but blocks framing and MIME sniffing.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' https://generativelanguage.googleapis.com https://api.groq.com https://raw.githubusercontent.com; frame-ancestors 'none'"
    );
    next();
  });
  // gzip/brotli for HTML, JS, CSS, JSON and OTA manifests. The main bundle is
  // 852 kB raw vs 241 kB gzipped, so this is the biggest transfer win on LAN.
  app.use(compression({ threshold: 1024 }));
  app.use(express.json({ limit: '4mb' }));

  // Lightweight per-IP sliding-window rate limiter for /api/* (60 requests / minute)
  const apiRateWindowMs = 60_000;
  const apiRateMax = 60;
  const rateBuckets = new Map<string, number[]>();

  app.use('/api', (req, res, next) => {
    const ip = String(req.ip || req.socket?.remoteAddress || 'local');
    const now = Date.now();
    // Separate buckets per route class: an OTA pull must not exhaust chat quota.
    const routeClass = req.path.startsWith('/ota/file')
      ? 'ota'
      : req.path.startsWith('/tts') || req.path.startsWith('/buddy/transcribe')
      ? 'audio'
      : 'api';
    const bucketKey = `${ip}|${routeClass}`;
    const timestamps = (rateBuckets.get(bucketKey) || []).filter(ts => now - ts < apiRateWindowMs);
    const ceiling = routeClass === 'ota' ? 300 : routeClass === 'audio' ? 15 : apiRateMax;
    if (timestamps.length >= ceiling) {
      return res.status(429).json({
        error: 'Zbyt wiele zapytań w ciągu minuty. Odczekaj chwilę i spróbuj ponownie.'
      });
    }
    timestamps.push(now);
    rateBuckets.set(bucketKey, timestamps);
    if (rateBuckets.size > 500) {
      for (const [key, list] of rateBuckets.entries()) {
        if (list.every(ts => now - ts >= apiRateWindowMs)) {
          rateBuckets.delete(key);
        }
      }
    }
    next();
  });

  // Optional shared-token gate for every /api route (off by default so an
  // existing PWA keeps working). Enable with REQUIRE_API_TOKEN=*** server-side;
  // the client reuses the update token field and sends x-app-update-token.
  const REQUIRE_API_TOKEN = /^(1|true|yes)$/i.test(String(process.env.REQUIRE_API_TOKEN || ''));
  const API_TOKEN = String(process.env.APP_API_TOKEN || process.env.APP_UPDATE_TOKEN || '').trim();

  app.use('/api', (req, res, next) => {
    if (!REQUIRE_API_TOKEN || req.method === 'OPTIONS') return next();
    if (req.path.startsWith('/ota') || req.path.startsWith('/download')) return next();
    if (!API_TOKEN) {
      return res.status(503).json({ error: 'API token nie jest skonfigurowany na serwerze.' });
    }
    const provided = String(req.get('x-app-update-token') || req.get('authorization') || '')
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (provided !== API_TOKEN) {
      return res.status(401).json({ error: 'Brak lub nieprawidłowy token API.' });
    }
    return next();
  });

  const PORT = process.env.PORT || 3000;

  // Dedicated Buddy Conversation Engine endpoint (/api/buddy/chat)
  app.post('/api/buddy/chat', async (req, res) => {
    try {
      const {
        message,
        history,
        settings,
        memory,
        scenarioContext,
        personality,
        customPrompt,
        useCustomPrompt,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body || {};

      if (
        typeof message !== 'string' ||
        !message.trim() ||
        message.length > 10000
      ) {
        return res.status(400).json({
          error: 'Invalid message'
        });
      }

      const validatedSettings = validateBuddySettings(settings);

      if (!validatedSettings) {
        return res.status(400).json({
          error: 'Invalid Buddy settings'
        });
      }

      if (
        history !== undefined &&
        (
          !Array.isArray(history) ||
          history.length > 100 ||
          history.some(
            (item: any) =>
              !item ||
              !['user', 'model'].includes(item.role) ||
              typeof item.text !== 'string' ||
              item.text.length > 10000
          )
        )
      ) {
        return res.status(400).json({
          error: 'Invalid conversation history'
        });
      }

      const result = await generateBuddyReply({
        message: message.trim(),
        history: history ?? [],
        settings: validatedSettings,
        memory: validatedSettings.memoryEnabled ? memory : undefined,
        scenarioContext,
        personality,
        customPrompt,
        useCustomPrompt: !!useCustomPrompt,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      });

      return res.json(result);
    } catch (error: any) {
      console.error('Buddy chat error:', error);
      return res.status(500).json({
        error: error.message || 'Buddy could not respond'
      });
    }
  });

  // Streaming Buddy Conversation Engine endpoint (/api/buddy/chat/stream — Server-Sent Events)
  app.post('/api/buddy/chat/stream', async (req, res) => {
    const {
      message,
      history,
      settings,
      memory,
      scenarioContext,
      personality,
      customPrompt,
      useCustomPrompt,
      apiKey,
      primaryModel,
      fallbackModel,
      aiProvider,
      groqApiKey,
      groqModel
    } = req.body || {};

    if (typeof message !== 'string' || !message.trim() || message.length > 10000) {
      return res.status(400).json({ error: 'Invalid message' });
    }

    const validatedSettings = validateBuddySettings(settings);
    if (!validatedSettings) {
      return res.status(400).json({ error: 'Invalid Buddy settings' });
    }

    if (
      history !== undefined &&
      (
        !Array.isArray(history) ||
        history.length > 100 ||
        history.some(
          (item: any) =>
            !item ||
            !['user', 'model'].includes(item.role) ||
            typeof item.text !== 'string' ||
            item.text.length > 10000
        )
      )
    ) {
      return res.status(400).json({ error: 'Invalid conversation history' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const writeEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const result = await streamBuddyReply(
        {
          message: message.trim(),
          history: history ?? [],
          settings: validatedSettings,
          memory: validatedSettings.memoryEnabled ? memory : undefined,
          scenarioContext,
          personality,
          customPrompt,
          useCustomPrompt: !!useCustomPrompt,
          apiKey,
          primaryModel,
          fallbackModel,
          aiProvider,
          groqApiKey,
          groqModel
        },
        {
          signal: abortController.signal,
          onChunk: (delta: string) => {
            writeEvent({ type: 'chunk', text: delta });
          }
        }
      );

      writeEvent({
        type: 'done',
        assistant: result.assistant,
        reply: result.reply,
        usedModel: result.usedModel,
        recoveredWords: result.recoveredWords || []
      });
    } catch (error: any) {
      if (!abortController.signal.aborted) {
        console.error('Buddy stream error:', error?.message || error);
        writeEvent({
          type: 'error',
          error: error?.message || 'Buddy could not respond'
        });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Live Hint Generator endpoint (/api/buddy/hints) for "💡 Podpowiedź"
  app.post('/api/buddy/hints', async (req, res) => {
    try {
      const {
        history,
        cefrLevel,
        scenarioContext,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body || {};

      const safeHistory = Array.isArray(history) ? history.slice(-50) : [];
      if (safeHistory.some((m: any) => typeof m?.text === 'string' && m.text.length > 2000)) {
        return res.status(413).json({ error: 'Historia rozmowy jest zbyt długa.' });
      }

      const effectiveApiKey = (apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      const lastModelMsg = Array.isArray(history)
        ? [...safeHistory].reverse().find((m: any) => m.role === 'model')?.text || ''
        : '';

      const fallbackHints = scenarioContext?.keyPhrases?.length
        ? scenarioContext.keyPhrases.slice(0, 2).map((kp: string) => ({
            english: kp,
            polish: `Użyj zwrotu ze scenariusza: "${kp}"`
          }))
        : [
            {
              english: "That's an interesting point! Personally, I think...",
              polish: 'To ciekawa uwaga! Osobiście myślę, że...'
            },
            {
              english: 'Could you tell me a bit more about that? Recently I...',
              polish: 'Czy mógłbyś powiedzieć o tym coś więcej? Ostatnio ja...'
            }
          ];

      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.json({ hints: fallbackHints });
      }

      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;
      const prompt = `
You are helping a CEFR ${cefrLevel || 'A2'} English learner who is stuck during a conversation with Buddy.
${scenarioContext ? `Active Scenario: ${scenarioContext.title} (Goal: ${scenarioContext.goal}). Target phrases: ${scenarioContext.keyPhrases?.join(', ')}` : ''}
${lastModelMsg ? `Buddy's last message: "${lastModelMsg}"` : 'The learner wants to start the conversation naturally.'}

Provide exactly 2 natural, conversational English response suggestions at CEFR level ${cefrLevel || 'A2'} that the learner can say right now, along with their Polish translations.
Return ONLY valid JSON:
[
  {
    "english": "Natural English sentence at the learner's level",
    "polish": "Polskie tłumaczenie"
  },
  {
    "english": "Second natural English sentence option",
    "polish": "Polskie tłumaczenie drugiej opcji"
  }
]
      `.trim();

      const { response } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.6
          }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey, groqModel }
      );

      const parsed = safeParseJson<any>(response.text || '[]', []);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.hints)
        ? parsed.hints
        : [];
      if (Array.isArray(list) && list.length > 0) {
        return res.json({
          hints: list.slice(0, 2).map((h: any) => ({
            english: String(h.english || ''),
            polish: String(h.polish || '')
          }))
        });
      }

      return res.json({ hints: fallbackHints });
    } catch (error) {
      return res.json({
        hints: [
          {
            english: "To be honest, I haven't thought about it that way before.",
            polish: 'Szczerze mówiąc, nie myślałem o tym wcześniej w ten sposób.'
          },
          {
            english: "In my experience, it really depends on the situation. What do you think?",
            polish: 'Z mojego doświadczenia wynika, że to zależy od sytuacji. A Ty jak myślisz?'
          }
        ]
      });
    }
  });

  // Tap-to-Translate & Save Phrase endpoint (/api/buddy/translate-phrase)
  app.post('/api/buddy/translate-phrase', async (req, res) => {
    try {
      const {
        selectedText,
        fullMessage,
        cefrLevel,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body;

      const effectiveApiKey = (apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      if ((fullMessage || '').length > 2000 || (selectedText || '').length > 500) {
        return res.status(413).json({ error: 'Tekst jest zbyt długi.' });
      }
      const targetPhrase = (selectedText || '').trim() || (fullMessage || '').split(/(?<=[.!?])\s+/)[0] || '';

      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.json({
          phrase: targetPhrase,
          translation: 'Zwrot zapisany z rozmowy z AI Buddy',
          example: fullMessage || targetPhrase
        });
      }

      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;
      const prompt = selectedText
        ? `Translate the selected English phrase "${selectedText}" (from the context: "${fullMessage}") into natural Polish and provide a short example sentence at CEFR ${cefrLevel || 'A2'}.`
        : `Extract the single most useful conversational English expression or idiom from this message: "${fullMessage}", translate it into natural Polish, and provide a clean example sentence.`;

      const fullPrompt = `${prompt}
Return ONLY valid JSON:
{
  "phrase": "English expression or phrase",
  "translation": "Naturalne polskie tłumaczenie",
  "example": "Natural example sentence in English"
}`;

      const { response } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: fullPrompt,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.2
          }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey, groqModel }
      );

      const parsed = safeParseJson<Record<string, any>>(response.text || '{}', {});
      return res.json({
        phrase: String(parsed.phrase || targetPhrase),
        translation: String(parsed.translation || 'Przydatny zwrot z rozmowy z Buddy'),
        example: String(parsed.example || fullMessage || targetPhrase)
      });
    } catch (error) {
      const fallbackText = (req.body?.selectedText || req.body?.fullMessage || '').trim();
      return res.json({
        phrase: fallbackText,
        translation: 'Zwrot zapisany z rozmowy z AI Buddy',
        example: req.body?.fullMessage || fallbackText
      });
    }
  });

  // Translate full chat message to Polish (/api/buddy/translate-message)
  const ttsCache = new Map<string, { audioBase64: string; mimeType: string; voice: string; at: number }>();
  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voice, language, apiKey } = req.body || {};
      const effectiveKey = String(apiKey || '').trim();
      if (!effectiveKey) {
        return res.status(400).json({ error: 'BRAK_KLUCZA', message: 'Podaj klucz Gemini w Ustawieniach, aby użyć głosów chmurowych.' });
      }
      if (!String(text || '').trim()) {
        return res.status(400).json({ error: 'EMPTY_TEXT' });
      }
      const quality = req.body?.quality === 'best' ? 'best' : 'fast';
      const languageTag = language === 'pl' ? 'pl' : 'en';
      const normalizedVoice = String(voice || 'Kore').trim() || 'Kore';
      const cacheKey = `${quality}|${languageTag}|${normalizedVoice}|${String(text).trim().slice(0, 600)}`;
      const cached = ttsCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 3_600_000) {
        return res.json({
          audioBase64: cached.audioBase64,
          mimeType: cached.mimeType,
          voice: cached.voice,
          cached: true,
          ms: 1
        });
      }
      const { synthesizeSpeech } = await import('./server/buddy/buddy.tts');
      const audio = await synthesizeSpeech({
        text: String(text).slice(0, 600),
        voice: String(voice || 'Kore'),
        language: language === 'pl' ? 'pl' : 'en',
        quality,
        apiKey: effectiveKey
      });
      // Evict the oldest entry instead of flushing the whole cache.
      while (ttsCache.size >= 50) {
        const oldest = ttsCache.keys().next().value;
        if (!oldest) break;
        ttsCache.delete(oldest);
      }
      ttsCache.set(cacheKey, { ...audio, at: Date.now() });
      res.json(audio);
    } catch (error: any) {
      const code = String(error?.message || '');
      const status = code.includes('QUOTA') || code.includes('429') ? 429 : 502;
      res.status(status).json({ error: 'TTS_FAILED', message: code.slice(0, 300) });
    }
  });

  app.post('/api/buddy/translate-message', async (req, res) => {
    try {
      const { text, apiKey, primaryModel, fallbackModel, aiProvider, groqApiKey, groqModel } = req.body || {};
      const cleanText = typeof text === 'string' ? text.trim() : '';

      if (!cleanText || cleanText.length > 2000) {
        return res.status(400).json({ error: 'Brak tekstu do przetłumaczenia.' });
      }

      const effectiveApiKey = (apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.status(400).json({ error: 'Brak klucza API (Gemini lub Groq) do tłumaczenia.' });
      }

      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;
      const prompt = `Translate the following conversational message into natural, accurate Polish. Return ONLY the Polish translation text with no extra commentary, quotes, or prefixes.\n\nMessage:\n${cleanText}`;

      const { response } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: prompt,
          config: {
            temperature: 0.2,
            maxOutputTokens: 320
          }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey, groqModel }
      );

      const translation = (response.text || '').trim();
      if (!translation) {
        return res.status(502).json({ error: 'Nie udało się przetłumaczyć wypowiedzi.' });
      }

      return res.json({ translation });
    } catch (error: any) {
      const rawMsg = String(error?.message || '');
      const cleanMsg = rawMsg.startsWith('{')
        ? 'Błąd modelu AI podczas tłumaczenia. Spróbuj ponownie.'
        : rawMsg || 'Błąd tłumaczenia wypowiedzi.';
      return res.status(500).json({ error: cleanMsg });
    }
  });

  // Instant word translation for tapping words inside chat bubbles.
  // Local dictionary (src/data/wordDictionary.ts) covers the whole drill corpus;
  // this endpoint is the AI fallback for out-of-corpus words and is cached.
  const wordTranslationCache = new Map<string, string>();
  app.post('/api/buddy/translate-word', async (req, res) => {
    try {
      const { word, context, apiKey, groqApiKey, aiProvider, primaryModel, fallbackModel } =
        req.body || {};
      const cleanWord = typeof word === 'string' ? word.trim().toLowerCase().replace(/[^\p{L}'’-]/gu, '') : '';
      const cleanContext = typeof context === 'string' ? context.trim().slice(0, 240) : '';

      if (!cleanWord || cleanWord.length > 60) {
        return res.status(400).json({ error: 'Brak słowa do przetłumaczenia.' });
      }

      const cacheKey = cleanWord;
      if (wordTranslationCache.has(cacheKey)) {
        return res.json({ translation: wordTranslationCache.get(cacheKey), cached: true });
      }

      const effectiveApiKey = (apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.status(400).json({ error: 'Brak klucza API (Gemini lub Groq) do tłumaczenia.' });
      }

      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;
      const prompt = [
        'Podaj polskie znaczenie angielskiego słowa użytego w podanym zdaniu.',
        'Zwróć WYŁĄCZNIE krótkie tłumaczenie (1–3 słowa, bez kropki, bez cudzysłowów).',
        'Jeśli słowo jest formą czasownika, podaj bezokolicznik.',
        '',
        `Słowo: ${cleanWord}`,
        cleanContext ? `Zdanie: ${cleanContext}` : ''
      ]
        .filter(Boolean)
        .join('\n');

      const { response } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: prompt,
          config: { temperature: 0.1, maxOutputTokens: 40 }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey }
      );

      const translation = String(response.text || '')
        .trim()
        .replace(/^["'„”]|["'„”]$/g, '')
        .split('\n')[0]
        .slice(0, 120);
      if (!translation) {
        return res.status(502).json({ error: 'Nie udało się przetłumaczyć słowa.' });
      }

      wordTranslationCache.set(cacheKey, translation);
      return res.json({ translation });
    } catch (error: any) {
      const rawMsg = String(error?.message || '');
      return res.status(500).json({
        error: rawMsg.startsWith('{') ? 'Błąd modelu AI podczas tłumaczenia słowa.' : rawMsg
      });
    }
  });

  // Post-turn correction card: one short corrected sentence + one-line reason.
  const correctionCache = new Map<string, { corrected: string; why: string }>();
  app.post('/api/buddy/correct', async (req, res) => {
    try {
      const { text, apiKey, groqApiKey, aiProvider, primaryModel, fallbackModel } = req.body || {};
      const clean = typeof text === 'string' ? text.trim() : '';
      if (!clean || clean.length < 8 || clean.length > 600) {
        return res.status(400).json({ error: 'Brak zdania do sprawdzenia.' });
      }

      const cached = correctionCache.get(clean);
      if (cached) return res.json(cached);

      const effectiveApiKey = (apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.status(400).json({ error: 'Brak klucza API do korekty.' });
      }

      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;
      const prompt = [
        'Popraw zdanie ucznia angielskiego. Zachowaj jego sens i poziom.',
        'Odpowiedz w dokladnie dwoch liniach:',
        'POPRAWIONE: <zdanie po angielsku>',
        'DLACZEGO: <jedna krotka linia po polsku, max 12 slow, nazwij regule>',
        'Jesli zdanie jest juz poprawne, powtorz je w POPRAWIONE i w DLACZEGO napisz "OK".',
        '',
        `Zdanie: ${clean}`
      ].join('\n');

      const { response } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        { contents: prompt, config: { temperature: 0.1, maxOutputTokens: 140 } },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey }
      );

      const raw = String(response.text || '');
      const correctedMatch = raw.match(/POPRAWIONE:\s*(.+)/i);
      const whyMatch = raw.match(/DLACZEGO:\s*(.+)/i);
      const corrected = (correctedMatch?.[1] || '').trim().replace(/^["'„”]|["'„”]$/g, '');
      const why = (whyMatch?.[1] || '').trim();

      if (!corrected) {
        return res.status(502).json({ error: 'Nie udało się poprawić zdania.' });
      }

      const payload = { corrected, why: why || '' };
      correctionCache.set(clean, payload);
      return res.json(payload);
    } catch (error: any) {
      const msg = String(error?.message || '');
      return res.status(500).json({ error: msg.startsWith('{') ? 'Błąd modelu AI podczas korekty.' : msg });
    }
  });

  function isLikelySilentWav(base64: string): boolean {
    try {
      const buf = Buffer.from(base64, 'base64');
      if (buf.length < 44) return true;
      if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
        return false; // Not standard RIFF/WAVE; let Gemini inspect it
      }
      const dataOffset = 44;
      const sampleCount = Math.floor((buf.length - dataOffset) / 2);
      if (sampleCount < 800) return true; // < 50 ms at 16 kHz

      let peak = 0;
      let sumSq = 0;
      // Stride by 2 samples for speed
      let counted = 0;
      for (let i = 0; i < sampleCount; i += 2) {
        const s = buf.readInt16LE(dataOffset + i * 2) / 32768;
        const abs = Math.abs(s);
        if (abs > peak) peak = abs;
        sumSq += s * s;
        counted++;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, counted));
      return peak < 0.01 && rms < 0.0025;
    } catch {
      return false;
    }
  }

  // Bilingual EN + PL Audio Transcription endpoint (/api/buddy/transcribe-bilingual)
  // Receives clean 16 kHz WAV (or WebM/MP4) directly from the user's mic with ZERO English-only STT bias.
  // Supports Groq Whisper Large v3 Turbo (<300ms) + Gemini multi-model failover.
  app.post('/api/buddy/transcribe-bilingual', async (req, res) => {
    try {
      const { audioBase64, mimeType, apiKey, groqApiKey, aiProvider } = req.body || {};

      if (typeof audioBase64 !== 'string' || audioBase64.length < 300) {
        return res.json({ transcript: '', usedModel: 'empty-audio' });
      }

      if (audioBase64.length > 4_000_000) {
        return res.status(413).json({
          error: 'Nagranie jest zbyt długie (maks. 30 sekund).',
          transcript: ''
        });
      }

      const rawMime = typeof mimeType === 'string' && mimeType.trim() ? mimeType.trim() : 'audio/wav';
      const cleanMimeType = rawMime.split(';')[0].trim() || 'audio/wav';

      if (cleanMimeType === 'audio/wav' && isLikelySilentWav(audioBase64)) {
        return res.json({ transcript: '', usedModel: 'silence-gate' });
      }

      const effectiveApiKey =
        (typeof apiKey === 'string' && apiKey.trim()) || '';
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      const provider = aiProvider || 'auto';

      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.status(400).json({
          error: 'Brak klucza API (Gemini lub Groq). Skonfiguruj klucz w zakładce Ustawienia.',
          transcript: ''
        });
      }

      const attemptErrors: string[] = [];
      let lastErr: any = null;

      const preferGroqSttFirst =
        (provider === 'groq' || provider === 'auto') && Boolean(effectiveGroqKey);

      // 1. Try ultra-fast Groq Whisper Large v3 Turbo first when preferred
      if (preferGroqSttFirst) {
        try {
          const groqStt = await transcribeAudioWithGroq({
            audioBase64,
            mimeType: cleanMimeType,
            apiKey: effectiveGroqKey
          });
          return res.json({
            transcript: groqStt.transcript,
            usedModel: groqStt.usedModel
          });
        } catch (groqErr: any) {
          lastErr = groqErr;
          attemptErrors.push(`groq-whisper: ${String(groqErr?.message || groqErr).slice(0, 140)}`);
          console.log('[TranscribeBilingual] Groq Whisper failed, falling back to Gemini.');
        }
      }

      // 2. Try Gemini audio transcription
      if (effectiveApiKey) {
        const ai = createGeminiClient(effectiveApiKey);
        const audioPart = {
          inlineData: {
            mimeType: cleanMimeType,
            data: audioBase64
          }
        };

        const transcribePrompt = [
          'Transcribe the exact human speech in this audio clip verbatim.',
          'CRITICAL SILENCE RULE: If there is NO clear human speech (only silence, room hum, static, breathing, or background clicks), respond with ONLY: __SILENCE__ — NEVER guess, invent, or hallucinate any words.',
          'Language context: The speaker is a Polish native speaker practicing English. They may speak English, Polish, or mix Polish words inside an English sentence.',
          'Rules:',
          '- Transcribe spoken English words in English.',
          '- Transcribe spoken Polish words accurately in Polish with exact Polish spelling and diacritics (ą, ć, ę, ł, ń, ó, ś, ź, ż).',
          '- NEVER translate Polish words into English and NEVER distort Polish sounds into English words.',
          '- Output ONLY the verbatim transcript (or __SILENCE__) with no quotes, labels, or explanations.'
        ].join('\n');

        const activeAudioModels = selectAvailableModels(effectiveApiKey, [
          'gemini-3.1-flash-lite',
          'gemini-3.8-flash',
          'gemini-3.5-flash-lite',
          'gemini-4-hydrogen'
        ]);

        for (const modelName of activeAudioModels) {
          const timeoutMs = modelName.startsWith('gemini-4-') ? 10000 : 8500;
          try {
            const config = sanitizeModelConfig(modelName, { temperature: 0.0 });

            const response = await Promise.race([
              ai.models.generateContent({
                model: modelName,
                contents: { parts: [audioPart, { text: transcribePrompt }] },
                ...(config ? { config } : {})
              }),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error(`Timeout (${modelName})`)), timeoutMs)
              )
            ]);

            const rawText = (response.text || '')
              .trim()
              .replace(/^["'„”]+|["'„”]+$/g, '')
              .replace(/\s+/g, ' ')
              .trim();

            if (
              !rawText ||
              rawText === '__SILENCE__' ||
              /^\[?(?:silence|noise|inaudible|background noise|music|blank_audio|no speech|cisza|szum)\]?\.?$/i.test(rawText)
            ) {
              return res.json({
                transcript: '',
                usedModel: modelName
              });
            }

            return res.json({
              transcript: rawText,
              usedModel: modelName
            });
          } catch (err: any) {
            lastErr = err;
            markModelCooldown(effectiveApiKey, modelName, err);
            const msg = String(err?.message || err);
            attemptErrors.push(`${modelName}: ${msg.slice(0, 140)}`);
            console.log(`[TranscribeBilingual] ${modelName} unavailable, switching to fallback.`);

            if (
              msg.includes('API_KEY_INVALID') ||
              msg.includes('API key not valid') ||
              msg.includes('PERMISSION_DENIED')
            ) {
              break;
            }
          }
        }
      }

      // 3. Cross-provider fallback: if Gemini was tried first and failed, try Groq Whisper
      if (!preferGroqSttFirst && effectiveGroqKey) {
        try {
          const groqStt = await transcribeAudioWithGroq({
            audioBase64,
            mimeType: cleanMimeType,
            apiKey: effectiveGroqKey
          });
          return res.json({
            transcript: groqStt.transcript,
            usedModel: groqStt.usedModel
          });
        } catch (groqErr: any) {
          lastErr = groqErr;
          attemptErrors.push(`groq-whisper: ${String(groqErr?.message || groqErr).slice(0, 140)}`);
        }
      }

      return res.status(502).json({
        error: lastErr?.message || 'Nie udało się rozpoznać mowy. Spróbuj ponownie.',
        details: attemptErrors,
        transcript: ''
      });
    } catch (error: any) {
      console.error('Bilingual transcribe error:', error?.message || error);
      return res.status(500).json({
        error: error?.message || 'Błąd transkrypcji audio.',
        transcript: ''
      });
    }
  });

  // Dedicated Custom Topic AI Module Generator (/api/topics/generate)
  app.post('/api/topics/generate', async (req, res) => {
    try {
      const {
        topic,
        description,
        cefrLevel,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body || {};

      const cleanTopic = typeof topic === 'string' ? topic.trim() : '';
      const cleanDesc = typeof description === 'string' ? description.trim() : '';

      if (cleanDesc.length > 1500) {
        return res.status(413).json({ error: 'Opis tematu jest zbyt długi (maks. 1500 znaków).' });
      }
      if (!cleanTopic || cleanTopic.length > 200) {
        return res.status(400).json({ error: 'Podaj poprawny temat (maks. 200 znaków).' });
      }

      const effectiveApiKey = (typeof apiKey === 'string' && apiKey.trim()) || '';
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      if (!effectiveApiKey && !effectiveGroqKey) {
        return res.status(400).json({
          error: 'Brak skonfigurowanego klucza API (Gemini lub Groq). Dodaj klucz w Ustawieniach.'
        });
      }

      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;
      const level = typeof cefrLevel === 'string' && ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(cefrLevel)
        ? cefrLevel
        : 'B1';

      const prompt = `Create a practical English speaking practice module for a Polish learner at CEFR level ${level}.
Topic: "${cleanTopic}"
${cleanDesc ? `Learner goal / context: "${cleanDesc}"` : ''}

Requirements:
- Write a concise, engaging 1-sentence English description of the practice module.
- Provide exactly 4 natural, high-utility spoken English phrases/expressions suited to CEFR ${level} for this exact topic, each with an accurate, natural Polish translation.
- Provide exactly 3 engaging open-ended English conversation starter questions at CEFR ${level} for this topic.
Return ONLY valid JSON:
{
  "description": "Concise 1-sentence English description",
  "phrases": [
    { "phrase": "English expression 1", "translation": "Polskie tłumaczenie 1" },
    { "phrase": "English expression 2", "translation": "Polskie tłumaczenie 2" },
    { "phrase": "English expression 3", "translation": "Polskie tłumaczenie 3" },
    { "phrase": "English expression 4", "translation": "Polskie tłumaczenie 4" }
  ],
  "questions": [
    "Open question 1?",
    "Open question 2?",
    "Open question 3?"
  ]
}`;

      const { response, usedModel } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.6
          }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey, groqModel }
      );

      const parsed = safeParseJson<{
        description?: string;
        phrases?: Array<{ phrase?: string; translation?: string }>;
        questions?: string[];
      }>(response.text || '{}', {});

      const rawPhrases = Array.isArray(parsed.phrases)
        ? parsed.phrases
            .map(item => ({
              phrase: String(item?.phrase || '').trim(),
              translation: String(item?.translation || '').trim()
            }))
            .filter(item => item.phrase.length > 0)
        : [];

      const rawQuestions = Array.isArray(parsed.questions)
        ? parsed.questions.map(q => String(q || '').trim()).filter(Boolean)
        : [];

      if (rawPhrases.length === 0) {
        return res.status(502).json({
          error: 'Model zwrócił pustą listę zwrotów. Spróbuj ponownie.'
        });
      }

      const phraseTranslations: Record<string, string> = {};
      rawPhrases.forEach(p => {
        if (p.translation) phraseTranslations[p.phrase] = p.translation;
      });

      return res.json({
        topic: cleanTopic,
        description: String(parsed.description || cleanDesc || `Speaking practice module about ${cleanTopic}.`).trim(),
        phrases: rawPhrases.map(p => p.phrase),
        phraseTranslations,
        questions: rawQuestions.length > 0
          ? rawQuestions.slice(0, 4)
          : [`What interests you most about ${cleanTopic}?`],
        level,
        usedModel
      });
    } catch (error: any) {
      console.error('Topic generation error:', error);
      return res.status(500).json({
        error: error?.message || 'Błąd serwera podczas generowania tematu.'
      });
    }
  });

  // Dedicated Post-Session Language Analyst endpoint (/api/buddy/analyze)
  app.post('/api/buddy/analyze', async (req, res) => {
    try {
      const {
        messages,
        settings,
        examinerLevel,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body;

      const validatedSettings = validateBuddySettings(settings);
      if (!validatedSettings) {
        return res.status(400).json({ error: 'Invalid Buddy settings' });
      }

      if (!Array.isArray(messages) || messages.length > 60) {
        return res.status(400).json({ error: 'Invalid messages array' });
      }
      const oversized = messages.some((m: any) => typeof m?.text !== 'string' || m.text.length > 2000);
      if (oversized) {
        return res.status(413).json({ error: 'Wiadomości są zbyt długie (maks. 2000 znaków każda).' });
      }

      const report = await analyzeBuddyConversation({
        messages,
        settings: validatedSettings,
        examinerLevel,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      });

      return res.json(report);
    } catch (error: any) {
      console.error('Buddy analyst error:', error);
      return res.status(500).json({
        error: error.message || 'Buddy analyst failed'
      });
    }
  });

  // Fast-Talk Reflex Challenge AI Evaluator endpoint (/api/buddy/fast-talk-evaluate)
  app.post('/api/buddy/fast-talk-evaluate', async (req, res) => {
    try {
      const {
        items,
        challengeMode,
        secondsPerPhrase,
        cefrLevel,
        uiLanguage,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body || {};

      if (!Array.isArray(items) || items.length === 0 || items.length > 30) {
        return res.status(400).json({ error: 'Invalid Fast-Talk items list' });
      }

      const effectiveApiKey = String(apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;

      const compactItems = items.map((it: any, idx: number) => ({
        index: idx,
        targetEnglish: String(it?.targetEnglish || '').slice(0, 180),
        polishTranslation: String(it?.polishTranslation || '').slice(0, 180),
        userSpoken: String(it?.userSpoken || '').slice(0, 220),
        reactionTimeSec: Number(it?.reactionTimeSec || secondsPerPhrase || 5),
        localScorePercent: Number(it?.localScorePercent || 0)
      }));

      const langLabel = uiLanguage === 'en' ? 'English' : 'Polish';
      const prompt = `You are an expert English speaking & reflex coach evaluating a timed "Fast-Talk Reflex Challenge" (${secondsPerPhrase || 5}s per phrase, CEFR level ${cefrLevel || 'B1'}, mode: ${challengeMode || 'pl_to_en'}).

For each item in the JSON array below, compare "userSpoken" (captured via Speech-to-Text under time pressure) with "targetEnglish" and "polishTranslation".
Important scoring rules:
1. If userSpoken is empty, award score: 0, status: "missed", and give a brief tip in ${langLabel}.
2. In "pl_to_en" (translate from Polish) or "cloze" mode, if the user said a different English phrase that is grammatically natural and conveys the EXACT same meaning as polishTranslation, award score: 85-100 and status: "synonym" or "perfect"!
3. Ignore minor Speech-to-Text punctuation/capitalization differences. If 1 small word or article was missed under time pressure, award score: 65-84 and status: "partial".
4. Return ONLY valid JSON matching this schema:
{
  "overallAiScore": 82,
  "reflexGrade": "A",
  "coachSummary": "2-3 encouraging, concrete sentences in ${langLabel} summarizing reflex speed, accuracy, and what to focus on next.",
  "strengths": ["1 short bullet in ${langLabel}", "2nd short bullet in ${langLabel}"],
  "focusAreas": ["1 short bullet in ${langLabel}", "2nd short bullet in ${langLabel}"],
  "evaluations": [
    {
      "index": 0,
      "score": 95,
      "status": "perfect",
      "feedback": "Short 1-sentence feedback in ${langLabel} (e.g. why it's great, or what synonym was recognized, or what word was missed).",
      "naturalAlternative": "Optional natural alternative or empty string"
    }
  ]
}

Items to evaluate:
${JSON.stringify(compactItems)}`;

      const { response, usedModel } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.3,
            maxOutputTokens: 1400
          }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey, groqModel }
      );

      const parsed = safeParseJson<any>(response.text || '{}', {});
      return res.json({
        overallAiScore:
          typeof parsed.overallAiScore === 'number'
            ? Math.max(0, Math.min(100, Math.round(parsed.overallAiScore)))
            : null,
        reflexGrade: String(parsed.reflexGrade || '').trim() || null,
        coachSummary: String(parsed.coachSummary || '').trim(),
        strengths: Array.isArray(parsed.strengths)
          ? parsed.strengths.map((s: any) => String(s || '').trim()).filter(Boolean)
          : [],
        focusAreas: Array.isArray(parsed.focusAreas)
          ? parsed.focusAreas.map((s: any) => String(s || '').trim()).filter(Boolean)
          : [],
        evaluations: Array.isArray(parsed.evaluations) ? parsed.evaluations : [],
        usedModel
      });
    } catch (error: any) {
      console.error('Fast-Talk AI evaluation error:', error?.message || error);
      return res.status(500).json({
        error: error?.message || 'Nie udało się wygenerować oceny AI dla Fast-Talk.'
      });
    }
  });

  // Pillar 2 & Pillar 6: AI Memory Hook, Polish Trap & 3 Pattern Variants generator (/api/buddy/phrase-memory-hook)
  app.post('/api/buddy/phrase-memory-hook', async (req, res) => {
    try {
      const {
        phrase,
        translation,
        context,
        cefrLevel,
        apiKey,
        primaryModel,
        fallbackModel,
        aiProvider,
        groqApiKey,
        groqModel
      } = req.body || {};

      const cleanPhrase = String(phrase || '').trim().slice(0, 220);
      if (!cleanPhrase) {
        return res.status(400).json({ error: 'Phrase is required' });
      }

      const effectiveApiKey = String(apiKey || '').trim();
      const effectiveGroqKey = resolveGroqApiKey(groqApiKey);
      const ai = effectiveApiKey ? createGeminiClient(effectiveApiKey) : null;

      const prompt = `You are a cognitive linguist and English speaking coach for Polish learners (CEFR level ${cefrLevel || 'B1'}).
Target English phrase: "${cleanPhrase}"
Polish translation: "${String(translation || '').slice(0, 220)}"
Context: "${String(context || '').slice(0, 220)}"

Generate a zero-effort memory kit in JSON format containing:
1. "mentalImagePl": A vivid, concrete 1-sentence associative mental image or mnemonic in Polish so the learner remembers "${cleanPhrase}" after reading once.
2. "polishTrapWrong": The most common mistake or literal calque a Polish speaker might accidentally say instead (e.g. wrong preposition, literal translation).
3. "polishTrapExplanationPl": 1 short sentence in Polish explaining why English says it this way vs Polish.
4. "corePatternEn": The reusable structural core of this phrase (e.g. "I'm keen on + [verb-ing / noun]").
5. "variants": Exactly 3 short, natural everyday English sentences sharing the same structural core with different slots, each with its Polish translation and the swapped slot.

Return ONLY valid JSON matching this structure:
{
  "mentalImagePl": "...",
  "polishTrapWrong": "❌ ...",
  "polishTrapExplanationPl": "...",
  "corePatternEn": "...",
  "variants": [
    { "english": "...", "polish": "...", "slotHighlight": "..." },
    { "english": "...", "polish": "...", "slotHighlight": "..." },
    { "english": "...", "polish": "...", "slotHighlight": "..." }
  ]
}`;

      const { response, usedModel } = await generateWithFallback(
        ai,
        primaryModel || DEFAULT_PRIMARY_MODEL,
        fallbackModel || DEFAULT_FALLBACK_MODEL,
        {
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            temperature: 0.4,
            maxOutputTokens: 750
          }
        },
        effectiveApiKey,
        { aiProvider, groqApiKey: effectiveGroqKey, groqModel }
      );

      const parsed = safeParseJson<any>(response.text || '{}', {});
      return res.json({
        mentalImagePl: String(parsed.mentalImagePl || '').trim(),
        polishTrapWrong: String(parsed.polishTrapWrong || '').trim(),
        polishTrapExplanationPl: String(parsed.polishTrapExplanationPl || '').trim(),
        corePatternEn: String(parsed.corePatternEn || '').trim(),
        variants: Array.isArray(parsed.variants) ? parsed.variants.slice(0, 3) : [],
        usedModel
      });
    } catch (error: any) {
      console.error('Phrase memory hook AI error:', error?.message || error);
      return res.status(500).json({
        error: error?.message || 'Nie udało się wygenerować kotwicy pamięciowej AI.'
      });
    }
  });

  // Helper to call generateContent with primaryModel, resilient Gemini multi-model fallback chain, and Groq LPU hybrid failover
  async function generateWithFallback(
    ai: GoogleGenAI | null,
    primaryModel: string,
    fallbackModel: string,
    params: { contents: any; config?: any },
    apiKey: string = '',
    groqOptions?: {
      aiProvider?: 'auto' | 'groq' | 'gemini';
      groqApiKey?: string;
      groqModel?: string;
    }
  ) {
    const cleanGroqKey = resolveGroqApiKey(groqOptions?.groqApiKey);
    const provider = groqOptions?.aiProvider || 'auto';
    const preferGroqFirst = (provider === 'groq' || provider === 'auto') && Boolean(cleanGroqKey);
    const jsonMode = params.config?.responseMimeType === 'application/json';
    const promptText = typeof params.contents === 'string' ? params.contents : JSON.stringify(params.contents);

    let lastErr: any = null;

    if (preferGroqFirst) {
      try {
        const groqRes = await generateGroqChatCompletion({
          apiKey: cleanGroqKey,
          primaryModel: groqOptions?.groqModel,
          messages: [{ role: 'user', content: promptText }],
          temperature: params.config?.temperature ?? 0.4,
          maxTokens: params.config?.maxOutputTokens ?? 600,
          jsonMode
        });
        return {
          response: { text: groqRes.text },
          usedModel: groqRes.usedModel
        };
      } catch (groqErr: any) {
        lastErr = groqErr;
        console.log('[generateWithFallback] Groq failed, falling back to Gemini.');
      }
    }

    if (ai && apiKey) {
      const chain = selectAvailableModels(apiKey, [
        normalizeGeminiModel(primaryModel, DEFAULT_PRIMARY_MODEL),
        normalizeGeminiModel(fallbackModel, DEFAULT_FALLBACK_MODEL),
        'gemini-3.1-flash-lite',
        'gemini-3.8-flash',
        'gemini-3.5-flash-lite',
        'gemini-4-hydrogen'
      ]);

      for (const modelName of chain) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: params.contents,
            config: sanitizeModelConfig(modelName, params.config)
          });
          return { response, usedModel: modelName };
        } catch (err: any) {
          lastErr = err;
          markModelCooldown(apiKey, modelName, err);
          const msg = String(err?.message || '');
          console.log(`[generateWithFallback] ${modelName} unavailable, trying next fallback.`);
          if (
            msg.includes('API_KEY_INVALID') ||
            msg.includes('API key not valid') ||
            msg.includes('PERMISSION_DENIED') ||
            err?.status === 401 ||
            err?.status === 403
          ) {
            break;
          }
        }
      }
    }

    if (!preferGroqFirst && cleanGroqKey) {
      try {
        const groqRes = await generateGroqChatCompletion({
          apiKey: cleanGroqKey,
          primaryModel: groqOptions?.groqModel,
          messages: [{ role: 'user', content: promptText }],
          temperature: params.config?.temperature ?? 0.4,
          maxTokens: params.config?.maxOutputTokens ?? 600,
          jsonMode
        });
        return {
          response: { text: groqRes.text },
          usedModel: groqRes.usedModel
        };
      } catch (groqErr: any) {
        lastErr = groqErr;
      }
    }

    throw lastErr || new Error('Wszystkie modele AI (Gemini / Groq) zawiodły.');
  }

  // API endpoint for verifying API key (uses models.list() first so it doesn't fail on model-specific quota or token limits)
  app.post('/api/verify-key', async (req, res) => {
    try {
      const { apiKey, primaryModel } = req.body;
      const cleanedKey = typeof apiKey === 'string' ? apiKey.trim().replace(/^["']|["']$/g, '') : '';
      if (!cleanedKey) {
        return res.status(400).json({ success: false, error: 'Klucz API jest wymagany.' });
      }

      const ai = createGeminiClient(cleanedKey);

      // 1. Primary verification via ai.models.list() — validates key immediately without burning quota or failing on a specific model name
      try {
        const pager = await ai.models.list();
        const discovered: string[] = [];
        for await (const model of pager) {
          const rawName = (model.name || '').replace(/^models\//, '');
          if (isSupportedChatModel(rawName)) {
            discovered.push(rawName);
          }
        }
        const merged = Array.from(new Set([...DEFAULT_GEMINI_MODELS, ...discovered]));
        return res.json({ success: true, models: merged });
      } catch (listErr: any) {
        const listMsg = String(listErr?.message || '');
        const isInvalidKey =
          listMsg.includes('API_KEY_INVALID') ||
          listMsg.includes('API key not valid') ||
          listMsg.includes('INVALID_ARGUMENT');

        if (isInvalidKey) {
          return res.status(400).json({
            success: false,
            error: 'Klucz API jest nieprawidłowy (API_KEY_INVALID). Sprawdź, czy został skopiowany w całości z Google AI Studio.'
          });
        }

        // 2. Fallback: some restricted keys cannot list models, so try a tiny generateContent call
        const candidateModels = selectAvailableModels(cleanedKey, [
          normalizeGeminiModel(primaryModel, DEFAULT_PRIMARY_MODEL),
          'gemini-3.1-flash-lite',
          'gemini-3.8-flash',
          'gemini-4-hydrogen'
        ]);
        let lastErr: any = listErr;

        for (const modelName of candidateModels) {
          try {
            const response = await ai.models.generateContent({
              model: modelName,
              contents: 'Reply with OK'
            });
            if (response) {
              return res.json({ success: true, usedModel: modelName, models: DEFAULT_GEMINI_MODELS });
            }
          } catch (genErr: any) {
            lastErr = genErr;
            markModelCooldown(cleanedKey, modelName, genErr);
            const msg = String(genErr?.message || '');
            // 429 RESOURCE_EXHAUSTED means the API key IS valid, just temporarily rate-limited
            if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
              return res.json({
                success: true,
                models: DEFAULT_GEMINI_MODELS,
                warning: 'Klucz API jest poprawny, ale chwilowo przekroczono limit zapytań (429).'
              });
            }
            if (msg.includes('API_KEY_INVALID') || msg.includes('API key not valid')) {
              return res.status(400).json({
                success: false,
                error: 'Klucz API jest nieprawidłowy (API_KEY_INVALID).'
              });
            }
          }
        }

        return res.status(400).json({
          success: false,
          error: lastErr?.message || 'Nie udało się zweryfikować klucza API.'
        });
      }
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message || 'Nieprawidłowy klucz API.'
      });
    }
  });

  // API endpoint for listing available Gemini models dynamically
  app.post('/api/models', async (req, res) => {
    try {
      const { apiKey } = req.body;
      const effectiveApiKey = apiKey;
      if (!effectiveApiKey) {
        return res.json({ models: DEFAULT_GEMINI_MODELS });
      }

      const ai = createGeminiClient(effectiveApiKey);
      const pager = await ai.models.list();
      const discovered: string[] = [];

      for await (const model of pager) {
        const rawName = (model.name || '').replace(/^models\//, '');
        if (isSupportedChatModel(rawName)) {
          discovered.push(rawName);
        }
      }

      const merged = Array.from(new Set([...DEFAULT_GEMINI_MODELS, ...discovered]));
      res.json({ models: merged });
    } catch (error: any) {
      console.warn('Could not list models from API, returning defaults:', error.message);
      res.json({ models: DEFAULT_GEMINI_MODELS });
    }
  });

  // API endpoint for verifying Groq API key (gsk_...)
  app.post('/api/verify-groq-key', async (req, res) => {
    try {
      const { groqApiKey, groqModel } = req.body || {};
      const result = await verifyGroqApiKey(groqApiKey, groqModel);
      if (!result.success) {
        return res.status(400).json(result);
      }
      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({
        success: false,
        models: DEFAULT_GROQ_MODELS,
        error: error?.message || 'Nieprawidłowy klucz Groq API.'
      });
    }
  });

  // API endpoint for listing available Groq chat models dynamically
  app.post('/api/groq/models', async (req, res) => {
    try {
      const { groqApiKey } = req.body || {};
      const models = await fetchGroqChatModels(groqApiKey);
      return res.json({ models });
    } catch {
      return res.json({ models: DEFAULT_GROQ_MODELS });
    }
  });

  app.get('/api/groq/models', async (_req, res) => {
    try {
      const models = await fetchGroqChatModels('');
      return res.json({ models });
    } catch {
      return res.json({ models: DEFAULT_GROQ_MODELS });
    }
  });

  // Direct signed Android APK binary download (Samsung Galaxy S22 / Android 8.0-15)
  const serveAndroidApk = (_req: express.Request, res: express.Response) => {
    const candidates = [
      path.resolve(__dirname, 'public', 'SpeakFlow-Android.apk'),
      path.resolve(__dirname, 'android-apk', 'SpeakFlow-Android.apk'),
      path.resolve(__dirname, 'dist', 'SpeakFlow-Android.apk'),
      // legacy filename kept for clients installed before the rebrand
      path.resolve(__dirname, 'public', 'FluentBuddy-Samsung-S22.apk')
    ];
    const apkPath = candidates.find(p => fs.existsSync(p));
    if (!apkPath) {
      return res.status(404).json({ error: 'Plik SpeakFlow-Android.apk nie został jeszcze zbudowany.' });
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="SpeakFlow-Android.apk"');
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(apkPath);
  };

  app.get('/api/download/android-apk', serveAndroidApk);
  app.get(['/SpeakFlow-Android.apk', '/FluentBuddy-Samsung-S22.apk'], serveAndroidApk);

  // CORS middleware for /api/ota/* and /api/app-update/* so compiled Android APK (https://fluentbuddy.local) can fetch OTA updates directly
  app.use(['/api/ota', '/api/app-update'], (req, res, next) => {
    // OTA payloads may be fetched cross-origin by the APK; app-update state may not.
    if (!String(req.originalUrl || '').startsWith('/api/app-update')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // 1. OTA Manifest endpoint (/api/ota/manifest and /ota-manifest.json)
  app.get(['/api/ota/manifest', '/ota-manifest.json'], async (_req, res) => {
    try {
      const manifest = await generateOtaManifest(__dirname, { persist: false });
      res.setHeader('Cache-Control', 'no-cache');
      return res.json(manifest);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Nie udało się wygenerować manifestu OTA.' });
    }
  });

  // 2. OTA Single File Download endpoint (/api/ota/file?path=...) for compiled Android APK differential update
  app.get('/api/ota/file', (req, res) => {
    const rawRel = String(req.query.path || '').trim().replace(/^\/+/, '');
    if (!rawRel || rawRel.includes('..')) {
      return res.status(400).json({ error: 'Invalid file path' });
    }
    const distFile = path.resolve(__dirname, 'dist', rawRel);
    const pubFile = path.resolve(__dirname, 'public', rawRel);
    const target = fs.existsSync(distFile) ? distFile : fs.existsSync(pubFile) ? pubFile : null;
    if (!target) {
      return res.status(404).json({ error: 'File not found' });
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(target);
  });

  // 3. App Update & GitHub Status endpoint (/api/app-update/status)
  let statusCache: { at: number; payload: any } | null = null;
  app.get('/api/app-update/status', async (_req, res) => {
    try {
      if (statusCache && Date.now() - statusCache.at < 30_000) {
        return res.json(statusCache.payload);
      }
      const release = readAppRelease(__dirname);
      const gitStatus = await getGitStatusSummary(__dirname);
      const manifest = await generateOtaManifest(__dirname, { persist: false });
      const apkFile = path.resolve(__dirname, 'public', 'SpeakFlow-Android.apk');
      const apkStats = fs.existsSync(apkFile) ? fs.statSync(apkFile) : null;
      const payload = {
        version: release.version,
        buildNumber: release.build,
        releasedAt: release.releasedAt,
        git: gitStatus,
        trackedFilesCount: manifest.files.length,
        builtAt: manifest.builtAt,
        apk: apkStats
          ? {
              exists: true,
              sizeBytes: apkStats.size,
              updatedAt: apkStats.mtime.toISOString()
            }
          : { exists: false, sizeBytes: 0, updatedAt: '' }
      };
      statusCache = { at: Date.now(), payload };
      return res.json(payload);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Błąd odczytu statusu aktualizacji.' });
    }
  });


  // --- Update endpoint guard (LAN-facing server) -----------------------------
  // These routes run git operations (pull/push, version bump) on the host, so
  // they must never be reachable by an arbitrary device on the network.
  const APP_UPDATE_TOKEN = (process.env.APP_UPDATE_TOKEN || '').trim();
  const ALLOWED_UPDATE_REPO = 'mateosai777/SpeakFlow';

  const normalizeRepoScheme = (raw: unknown): string | null => {
    const clean = String(raw || '')
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/^git@github\.com:/i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    return clean ? clean.toLowerCase() : null;
  };

  const isLoopbackRequest = (req: any): boolean => {
    // Caddy fronts this app on :3011 and proxies from 127.0.0.1, so a LAN client
    // would look local. Any proxy header means the real caller is remote.
    if (req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip']) return false;
    const ip = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
    return ip === '127.0.0.1' || ip === '::1';
  };

  const UPDATE_ALLOWED_HOSTS = new Set([
    'localhost:3000', '127.0.0.1:3000', '192.168.3.15:3000',
    'localhost:3010', '127.0.0.1:3010', '192.168.3.15:3010',
    'localhost:3011', '127.0.0.1:3011', '192.168.3.15:3011',
    'debian.local:3010', 'debian.local:3011'
  ]);

  const updateRequestGuard = (req: any, res: any, next: any) => {
    const host = String(req.headers?.host || '').toLowerCase();
    if (!UPDATE_ALLOWED_HOSTS.has(host)) {
      return res.status(403).json({ error: 'Niedozwolony Host (ochrona przed DNS rebinding).' });
    }
    // Browsers always attach Origin to cross-site POSTs. Any foreign origin is
    // a CSRF attempt, even from 127.0.0.1.
    const origin = String(req.headers?.origin || '').toLowerCase();
    if (origin) {
      const allowedOrigins = new Set(
        [...UPDATE_ALLOWED_HOSTS].map(h => `http://${h}`).concat([...UPDATE_ALLOWED_HOSTS].map(h => `https://${h}`))
      );
      if (!allowedOrigins.has(origin)) {
        return res.status(403).json({ error: 'Niedozwolone Origin.' });
      }
    }
    if (req.method === 'POST') {
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        return res.status(415).json({ error: 'Wymagany Content-Type: application/json.' });
      }
    }
    return next();
  };

  const requireUpdateAuth = (req: any, res: any, next: any) => {
    if (isLoopbackRequest(req)) return next();
    if (!APP_UPDATE_TOKEN) {
      return res.status(503).json({
        error:
          'Endpointy aktualizacji są wyłączone. Ustaw APP_UPDATE_TOKEN w .env serwera i ten sam token w Ustawieniach aplikacji.'
      });
    }
    const provided = String(
      req.get('x-app-update-token') || req.get('authorization') || ''
    )
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (!provided || provided !== APP_UPDATE_TOKEN) {
      return res.status(401).json({ error: 'Brak autoryzacji: nieprawidłowy token aktualizacji.' });
    }
    return next();
  };

  const guardUpdateRepo = (req: any, res: any, next: any) => {
    const slug = normalizeRepoScheme(req.body?.repoUrl);
    if (slug && slug !== ALLOWED_UPDATE_REPO.toLowerCase()) {
      return res.status(403).json({
        error: `Operacje aktualizacji dozwolone tylko dla ${ALLOWED_UPDATE_REPO}.`
      });
    }
    return next();
  };

  // 4. Push Latest Files & Release to GitHub (/api/app-update/push-github)
  app.post('/api/app-update/push-github', updateRequestGuard, requireUpdateAuth, guardUpdateRepo, async (req, res) => {
    statusCache = null;
    try {
      // Every published release bumps the patch version (e.g. v3.21.0 -> v3.21.1)
      try {
        await execFileAsync(
          process.execPath,
          [path.resolve(__dirname, 'scripts/bump-version.mjs'), 'patch'],
          { cwd: __dirname, timeout: 20000 }
        );
      } catch {
        // keep current version if the bump script is unavailable
      }
      const { repoUrl, branch, token, commitMessage } = req.body || {};
      const result = await performGitCommitAndPush(__dirname, {
        repoUrl,
        branch,
        token,
        commitMessage
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Błąd wysyłania aktualizacji na GitHub.'
      });
    }
  });

  // 5. Pull Updates from GitHub / Server, Replace Changed Files & Trigger App Restart (/api/app-update/run)
  app.post('/api/app-update/run', updateRequestGuard, requireUpdateAuth, guardUpdateRepo, async (req, res) => {
    statusCache = null;
    try {
      const { repoUrl, branch, token, clientFiles } = req.body || {};
      const result = await pullUpdatesFromGitHubAndCompare(__dirname, {
        repoUrl,
        branch,
        token,
        clientFiles
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err?.message || 'Błąd pobierania aktualizacji.'
      });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    // Hashed asset filenames never change → let the browser keep them forever.
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        maxAge: '1y',
        immutable: true,
        etag: true
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: '1h',
        etag: true,
        setHeaders: res => {
          // Entry points must revalidate so updates and SW changes land.
          res.setHeader('Cache-Control', 'no-cache');
        }
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    process.env.DISABLE_HMR = 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Serve a zero-WebSocket /@vite/client shim so CSS injection and import.meta.hot work
    // cleanly without attempting to connect to a blocked HMR WebSocket port (24678).
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {}
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || !queryToInject) return url;
  return url.includes('?') ? url + '&' + queryToInject : url + '?' + queryToInject;
}
export class ErrorOverlay {}
`);
    });

    app.use(vite.middlewares);
  }

  httpServer.listen(Number(PORT), '0.0.0.0', () => {
    console.log(`SpeakFlow server running on http://localhost:${PORT}`);
  });
}

startServer();
