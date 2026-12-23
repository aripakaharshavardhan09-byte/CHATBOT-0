const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");
const Groq = require("groq-sdk");
const { env } = require("../config/env");
const ApiError = require("../utils/ApiError");
const {
  SUPPORTED_LANGUAGES,
  detectTextLanguage,
  normalizeLanguageCode,
  hasTeluguScript,
  formatForSpeech,
  buildMultilingualSsml,
} = require("../utils/speechFormatter");

let groqClient = null;

function getGroqClient() {
  if (!env.groqApiKey) {
    throw new ApiError(
      503,
      "Groq API key is not configured on the backend. Add GROQ_API_KEY to backend/.env.",
      "GROQ_NOT_CONFIGURED"
    );
  }
  if (!groqClient) {
    groqClient = new Groq({ apiKey: env.groqApiKey });
  }
  return groqClient;
}

// Gentle domain vocabulary hint (never overrides spoken words)
const TECHNICAL_PROMPT_HINTS =
  "CHATBOT +, API, React, Node.js, Express, PostgreSQL, NeonDB, pgvector, RAG, Embeddings, Authentication, JWT, Machine Learning, Azure, Python, FastAPI, PDF, DOCX, Knowledge Base. తెలుగు, English.";

const MIME_EXT_MAP = {
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/m4a": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/wave": ".wav",
  "audio/x-wav": ".wav",
  "audio/flac": ".flac",
  "video/webm": ".webm",
};

const ALLOWED_AUDIO_EXTENSIONS = new Set([".webm", ".ogg", ".m4a", ".mp3", ".wav", ".flac", ".mp4", ".mpeg", ".mpga"]);

// Azure voice catalog cache (verified from region API when configured)
let azureVoicesCache = { fetchedAt: 0, region: "", voices: [] };
const AZURE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

// Fast LRU cache for Telugu -> English RAG search expansion (never alters user question!)
const translationCache = new Map();
const TRANSLATION_CACHE_MAX = 200;

// User-scoped active voice session registry (never persists raw audio)
const voiceSessions = new Map();
const SESSION_TTL_MS = 30 * 60 * 1000;

function cleanupExpiredSessions() {
  const now = Date.now();
  for (const [id, session] of voiceSessions.entries()) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      try {
        session.abortController?.abort();
      } catch {
        // Ignore
      }
      voiceSessions.delete(id);
    }
  }
}

function createVoiceSession({ userId, conversationId = null, inputLanguage = "auto", outputLanguage = "auto" }) {
  cleanupExpiredSessions();
  const id = crypto.randomUUID();
  const now = Date.now();
  const session = {
    id,
    userId: String(userId),
    conversationId: conversationId ? String(conversationId) : null,
    inputLanguage: normalizeLanguageCode(inputLanguage),
    outputLanguage: normalizeLanguageCode(outputLanguage),
    status: "active",
    abortController: new AbortController(),
    createdAt: now,
    updatedAt: now,
  };
  voiceSessions.set(id, session);
  return {
    id: session.id,
    conversationId: session.conversationId,
    inputLanguage: session.inputLanguage,
    outputLanguage: session.outputLanguage,
    status: session.status,
    createdAt: new Date(session.createdAt).toISOString(),
  };
}

function stopVoiceSession(sessionId, userId) {
  cleanupExpiredSessions();
  const session = voiceSessions.get(String(sessionId));
  if (!session || session.userId !== String(userId)) {
    throw ApiError.notFound("Voice session not found.");
  }
  session.status = "stopped";
  session.updatedAt = Date.now();
  try {
    session.abortController?.abort();
  } catch {
    // Ignore
  }
  voiceSessions.delete(session.id);
  return { id: session.id, status: "stopped" };
}

function isAzureTtsConfigured() {
  return Boolean(env.voice.azureSpeechKey && env.voice.azureSpeechRegion);
}

function getDefaultVoiceCatalog() {
  return [
    {
      id: env.voice.azureVoiceEn,
      label: "Aashi (Female · Indian English)",
      language: "en-IN",
      gender: "female",
      provider: "azure",
    },
    {
      id: env.voice.azureVoiceEnMale,
      label: "Aarav (Male · Indian English)",
      language: "en-IN",
      gender: "male",
      provider: "azure",
    },
    {
      id: env.voice.azureVoiceTe,
      label: "Shruti (Female · Telugu)",
      language: "te-IN",
      gender: "female",
      provider: "azure",
    },
    {
      id: env.voice.azureVoiceTeMale,
      label: "Mohan (Male · Telugu)",
      language: "te-IN",
      gender: "male",
      provider: "azure",
    },
  ];
}

async function fetchVerifiedAzureVoices() {
  if (!isAzureTtsConfigured()) return [];
  const region = env.voice.azureSpeechRegion;
  if (
    azureVoicesCache.region === region &&
    azureVoicesCache.voices.length > 0 &&
    Date.now() - azureVoicesCache.fetchedAt < AZURE_CACHE_TTL_MS
  ) {
    return azureVoicesCache.voices;
  }

  try {
    const resp = await axios.get(
      `https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
      {
        headers: { "Ocp-Apim-Subscription-Key": env.voice.azureSpeechKey },
        timeout: 6000,
      }
    );
    const list = Array.isArray(resp.data) ? resp.data : [];
    const targetLocales = new Set(["en-IN", "te-IN"]);
    const filtered = list
      .filter((v) => targetLocales.has(v.Locale))
      .map((v) => ({
        id: v.ShortName,
        label: `${v.LocalName || v.DisplayName || v.ShortName} (${v.Gender || "Neural"} · ${
          v.Locale === "te-IN" ? "Telugu" : "Indian English"
        })`,
        language: v.Locale,
        gender: String(v.Gender || "").toLowerCase() === "male" ? "male" : "female",
        provider: "azure",
        verified: true,
      }));
    azureVoicesCache = { fetchedAt: Date.now(), region, voices: filtered };
    return filtered;
  } catch (err) {
    console.warn("[VOICE] Could not verify Azure voices list:", err.message);
    return [];
  }
}

async function getVoiceConfig() {
  const sttReady = Boolean(env.voice.enabled && env.groqApiKey);
  const azureReady = Boolean(env.voice.enabled && isAzureTtsConfigured());
  let verifiedVoices = [];
  if (azureReady) {
    verifiedVoices = await fetchVerifiedAzureVoices();
  }

  const catalog = verifiedVoices.length > 0 ? verifiedVoices : getDefaultVoiceCatalog();

  return {
    enabled: Boolean(env.voice.enabled),
    stt: {
      provider: env.voice.sttProvider,
      configured: sttReady,
      primaryModel: env.voice.groqSttModel,
      fallbackModel: env.voice.groqSttFallbackModel,
      realtimeEnabled: Boolean(env.voice.azureRealtimeSttEnabled && isAzureTtsConfigured()),
    },
    tts: {
      provider: azureReady ? "azure" : "browser_fallback",
      configured: azureReady,
      azureRegion: azureReady ? env.voice.azureSpeechRegion : null,
      browserFallbackAvailable: true,
      setupMessage: azureReady
        ? null
        : "Cloud neural TTS (Azure Speech) is not configured yet. Using your browser's installed voices when available.",
      defaultVoices: {
        "en-IN": env.voice.azureVoiceEn,
        "te-IN": env.voice.azureVoiceTe,
      },
      voices: catalog.map((v) => ({
        ...v,
        available: azureReady ? v.verified !== false : false,
      })),
    },
    languages: SUPPORTED_LANGUAGES,
    limits: {
      maxAudioMb: env.voice.maxAudioMb,
      maxDurationSec: env.voice.maxDurationSec,
    },
  };
}

function resolveAudioExtension(mimeType, originalName) {
  const cleanMime = String(mimeType || "").split(";")[0].trim().toLowerCase();
  if (MIME_EXT_MAP[cleanMime]) return MIME_EXT_MAP[cleanMime];
  const ext = path.extname(String(originalName || "")).toLowerCase();
  if (ALLOWED_AUDIO_EXTENSIONS.has(ext)) return ext;
  return ".webm";
}

function evaluateTranscriptionQuality(result) {
  const text = String(result?.text || "").trim();
  const segments = Array.isArray(result?.segments) ? result.segments : [];
  if (!text) {
    return { confidence: 0, needsReview: true, shouldFallback: true, reason: "empty_transcript" };
  }

  let avgLogprob = null;
  let maxNoSpeech = 0;
  if (segments.length > 0) {
    const validLp = segments
      .map((s) => Number(s.avg_logprob))
      .filter((n) => Number.isFinite(n));
    if (validLp.length > 0) {
      avgLogprob = validLp.reduce((a, b) => a + b, 0) / validLp.length;
    }
    const validNs = segments
      .map((s) => Number(s.no_speech_prob))
      .filter((n) => Number.isFinite(n));
    if (validNs.length > 0) {
      maxNoSpeech = Math.max(...validNs);
    }
  }

  // Heuristic confidence in [0, 1] derived from Whisper avg_logprob
  let confidence = 0.85;
  if (avgLogprob !== null) {
    confidence = Math.max(0.05, Math.min(0.99, Math.exp(avgLogprob)));
  }
  const lowConfidence = (avgLogprob !== null && avgLogprob < -0.58) || maxNoSpeech > 0.72;
  return {
    confidence: Number(confidence.toFixed(3)),
    needsReview: lowConfidence || text.length < 3,
    shouldFallback: lowConfidence,
    reason: lowConfidence ? "low_confidence" : "ok",
  };
}

/**
 * Transcribes recorded audio via Groq Whisper (`whisper-large-v3-turbo` -> `whisper-large-v3` fallback).
 * Writes audio briefly to os.tmpdir() with correct extension and ALWAYS deletes it in finally.
 */
async function transcribeAudio({
  buffer,
  mimeType,
  originalName,
  language = "auto",
  highAccuracy = false,
  promptHint = "",
}) {
  if (!env.voice.enabled) {
    throw new ApiError(503, "Voice features are currently disabled.", "VOICE_DISABLED");
  }
  if (!buffer || buffer.length < 200) {
    throw ApiError.badRequest("The recorded audio is empty or too short. Please speak and try again.");
  }

  const maxBytes = env.voice.maxAudioMb * 1024 * 1024;
  if (buffer.length > maxBytes) {
    throw ApiError.badRequest(`Audio file exceeds maximum size of ${env.voice.maxAudioMb} MB.`);
  }

  const client = getGroqClient();
  const normalizedLang = normalizeLanguageCode(language);
  const ext = resolveAudioExtension(mimeType, originalName);
  const tempFile = path.join(os.tmpdir(), `chatbotplus-stt-${crypto.randomUUID()}${ext}`);

  const startedAt = Date.now();
  await fs.promises.writeFile(tempFile, buffer);

  const primaryModel = highAccuracy ? env.voice.groqSttFallbackModel : env.voice.groqSttModel;
  const fallbackModel = env.voice.groqSttFallbackModel;
  const combinedPrompt = [TECHNICAL_PROMPT_HINTS, String(promptHint || "").trim()]
    .filter(Boolean)
    .join(" ")
    .slice(0, 600);

  const runGroqWhisper = async (model) => {
    const reqPayload = {
      file: fs.createReadStream(tempFile),
      model,
      response_format: "verbose_json",
      temperature: 0,
      prompt: combinedPrompt,
    };
    // Only force ISO-639-1 language when user explicitly chooses English or Telugu.
    // Leaving `language` unset for Auto mode preserves natural Telugu-English code-switching!
    if (normalizedLang === "en-IN") {
      reqPayload.language = "en";
    } else if (normalizedLang === "te-IN") {
      reqPayload.language = "te";
    }
    return client.audio.transcriptions.create(reqPayload);
  };

  try {
    let modelUsed = primaryModel;
    let fallbackUsed = false;
    let rawResult = null;
    let quality = null;

    try {
      rawResult = await runGroqWhisper(primaryModel);
      quality = evaluateTranscriptionQuality(rawResult);
      // Only spend a second accuracy-fallback call if primary had low confidence / empty text
      if (quality.shouldFallback && primaryModel !== fallbackModel) {
        try {
          const retryResult = await runGroqWhisper(fallbackModel);
          const retryQuality = evaluateTranscriptionQuality(retryResult);
          if (retryQuality.confidence >= quality.confidence || !String(rawResult?.text || "").trim()) {
            rawResult = retryResult;
            quality = retryQuality;
            modelUsed = fallbackModel;
            fallbackUsed = true;
          }
        } catch (retryErr) {
          console.warn("[VOICE] STT fallback model failed:", retryErr.message);
        }
      }
    } catch (primaryErr) {
      if (primaryModel !== fallbackModel) {
        console.warn(`[VOICE] Primary STT (${primaryModel}) failed: ${primaryErr.message}; retrying ${fallbackModel}`);
        rawResult = await runGroqWhisper(fallbackModel);
        quality = evaluateTranscriptionQuality(rawResult);
        modelUsed = fallbackModel;
        fallbackUsed = true;
      } else {
        throw primaryErr;
      }
    }

    const transcript = String(rawResult?.text || "").trim();
    const detectedInfo = detectTextLanguage(transcript);
    const providerLang = String(rawResult?.language || "").toLowerCase();

    let languageCode = detectedInfo.languageCode;
    if (normalizedLang === "te-IN" || detectedInfo.hasTelugu || providerLang === "telugu" || providerLang === "te") {
      languageCode = "te-IN";
    } else if (normalizedLang === "en-IN" && !detectedInfo.hasTelugu) {
      languageCode = "en-IN";
    }

    return {
      transcript,
      detectedLanguage: providerLang || (languageCode === "te-IN" ? "telugu" : "english"),
      languageCode,
      scriptMix: detectedInfo.scriptMix,
      hasTelugu: detectedInfo.hasTelugu,
      modelUsed,
      fallbackUsed,
      durationSec: Number(rawResult?.duration || 0) || null,
      latencyMs: Date.now() - startedAt,
      confidence: quality?.confidence ?? null,
      needsReview: Boolean(quality?.needsReview),
    };
  } catch (err) {
    const status = err?.status || err?.statusCode;
    if (status === 401) {
      throw new ApiError(502, "Invalid Groq API key configured on the server.", "GROQ_AUTH_ERROR");
    }
    if (status === 429) {
      throw ApiError.tooMany("Speech recognition rate limit reached. Please wait a moment and try again.");
    }
    throw new ApiError(
      502,
      err?.message || "Speech recognition failed. Please try recording again or type your message.",
      "STT_ERROR"
    );
  } finally {
    // Privacy guarantee: NEVER retain raw audio files after transcription
    fs.promises.unlink(tempFile).catch(() => {});
  }
}

function resolveVoicePair({ requestedVoice, preferredLanguage }) {
  let voiceEn = env.voice.azureVoiceEn;
  let voiceTe = env.voice.azureVoiceTe;

  if (requestedVoice && typeof requestedVoice === "string") {
    const v = requestedVoice.trim();
    if (/^te-IN-/i.test(v)) {
      voiceTe = v;
    } else if (/^en-IN-/i.test(v) || /^en-/i.test(v)) {
      voiceEn = v;
    }
  }
  const activeVoice = preferredLanguage === "te-IN" ? voiceTe : voiceEn;
  return { voiceEn, voiceTe, activeVoice };
}

/**
 * Synthesizes natural neural speech via Microsoft Azure AI Speech REST API + Multilingual SSML.
 */
async function synthesizeSpeech({ text, language = "auto", voice, speed = 1.0 }) {
  if (!env.voice.enabled) {
    throw new ApiError(503, "Voice features are currently disabled.", "VOICE_DISABLED");
  }

  const rawText = String(text || "").trim();
  if (!rawText) {
    throw ApiError.badRequest("Text to synthesize cannot be empty.");
  }

  const normalizedLang = normalizeLanguageCode(language);
  const detected = detectTextLanguage(rawText);
  const targetLang = normalizedLang === "auto" ? detected.languageCode : normalizedLang;
  const speechText = formatForSpeech(rawText, { languageCode: targetLang });

  if (!speechText) {
    throw ApiError.badRequest("No speakable text remained after formatting.");
  }

  if (!isAzureTtsConfigured()) {
    throw new ApiError(
      503,
      "Cloud neural TTS (Azure AI Speech) is not configured on the server. Add AZURE_SPEECH_KEY and AZURE_SPEECH_REGION in backend/.env to enable Azure Telugu and English neural voices.",
      "TTS_NOT_CONFIGURED"
    );
  }

  const { voiceEn, voiceTe, activeVoice } = resolveVoicePair({
    requestedVoice: voice,
    preferredLanguage: targetLang,
  });

  const ssml = buildMultilingualSsml({
    text: speechText.slice(0, 4000),
    defaultLang: targetLang,
    voiceEn,
    voiceTe,
    speed,
  });

  const startedAt = Date.now();
  try {
    const endpoint = `https://${env.voice.azureSpeechRegion}.tts.speech.microsoft.com/cognitiveservices/v1`;
    const response = await axios.post(endpoint, ssml, {
      headers: {
        "Ocp-Apim-Subscription-Key": env.voice.azureSpeechKey,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
        "User-Agent": "chatbot-plus-voice",
      },
      responseType: "arraybuffer",
      timeout: 15000,
    });

    return {
      audioBuffer: Buffer.from(response.data),
      contentType: "audio/mpeg",
      provider: "azure",
      languageCode: targetLang,
      voiceId: activeVoice,
      scriptMix: detected.scriptMix,
      spokenCharCount: speechText.length,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const status = err?.response?.status;
    if (status === 401 || status === 403) {
      throw new ApiError(502, "Azure Speech authentication failed. Check AZURE_SPEECH_KEY and region.", "AZURE_TTS_AUTH_ERROR");
    }
    throw new ApiError(
      502,
      "Azure text-to-speech synthesis failed. Please retry or use browser speech fallback.",
      "AZURE_TTS_ERROR"
    );
  }
}

/**
 * Generates an English search-query variant ONLY when a user asks in Telugu (or mixed Telugu-English)
 * so existing 384-dim all-MiniLM-L6-v2 embeddings can retrieve English PDF/KB content accurately.
 *
 * STRICT PRIVACY / INTEGRITY:
 * - Never replaces or mutates the user's original Telugu question.
 * - Cached in memory to keep repeat latency near zero.
 */
async function expandMultilingualSearchQuery(userQuery) {
  const q = String(userQuery || "").trim();
  if (!q || !hasTeluguScript(q) || !env.groqApiKey) {
    return null;
  }

  if (translationCache.has(q)) {
    return translationCache.get(q);
  }

  try {
    const client = getGroqClient();
    const candidates = [env.groqFallbackModel || "openai/gpt-oss-20b", "qwen/qwen3.8-27b", env.groqModel].filter(Boolean);
    let translated = "";

    for (const model of [...new Set(candidates)]) {
      try {
        const result = await client.chat.completions.create(
          {
            model,
            temperature: 0,
            max_tokens: 350,
            messages: [
              {
                role: "system",
                content:
                  "Translate the user's Telugu or mixed Telugu-English question into a concise English search query for document retrieval. Output ONLY the English search query with no quotes, notes, or explanation. Preserve technical terms like RAG, API, Node.js, Azure, PDF.",
              },
              { role: "user", content: q.slice(0, 600) },
            ],
          },
          { timeout: 5000 }
        );
        const candidateText = String(result.choices?.[0]?.message?.content || "")
          .replace(/^["']|["']$/g, "")
          .trim();
        if (candidateText) {
          translated = candidateText;
          break;
        }
      } catch {
        // Try next model bucket
      }
    }

    if (!translated || translated.toLowerCase() === q.toLowerCase()) {
      return null;
    }

    if (translationCache.size >= TRANSLATION_CACHE_MAX) {
      const oldestKey = translationCache.keys().next().value;
      translationCache.delete(oldestKey);
    }
    translationCache.set(q, translated);
    return translated;
  } catch (err) {
    console.warn("[VOICE] Multilingual query expansion skipped:", err.message);
    return null;
  }
}

module.exports = {
  getVoiceConfig,
  transcribeAudio,
  synthesizeSpeech,
  createVoiceSession,
  stopVoiceSession,
  expandMultilingualSearchQuery,
  isAzureTtsConfigured,
};
