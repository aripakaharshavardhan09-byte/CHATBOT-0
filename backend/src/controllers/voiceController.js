const { env } = require("../config/env");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const {
  getVoiceConfig,
  transcribeAudio,
  synthesizeSpeech,
  createVoiceSession,
  stopVoiceSession,
} = require("../services/voiceService");

const getConfig = asyncHandler(async (req, res) => {
  const config = await getVoiceConfig();
  res.json({ success: true, data: config });
});

const transcribe = asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) {
    throw ApiError.badRequest("No audio file uploaded. Please record audio and try again.");
  }

  const language = req.body?.language || "auto";
  const highAccuracy = req.body?.highAccuracy === "true" || req.body?.highAccuracy === true;
  const promptHint = req.body?.promptHint || "";

  const result = await transcribeAudio({
    buffer: req.file.buffer,
    mimeType: req.file.mimetype,
    originalName: req.file.originalname,
    language,
    highAccuracy,
    promptHint,
  });

  res.json({
    success: true,
    data: result,
  });
});

const synthesize = asyncHandler(async (req, res) => {
  const { text, language = "auto", voice, speed = 1.0 } = req.body;

  const result = await synthesizeSpeech({
    text,
    language,
    voice,
    speed,
  });

  res.setHeader("Content-Type", result.contentType);
  res.setHeader("Content-Length", String(result.audioBuffer.length));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Voice-Provider", result.provider);
  res.setHeader("X-Voice-Language", result.languageCode);
  res.setHeader("X-Voice-Id", result.voiceId);
  res.setHeader("X-TTS-Latency-Ms", String(result.latencyMs));
  res.send(result.audioBuffer);
});

const startSession = asyncHandler(async (req, res) => {
  const { conversationId = null, inputLanguage = "auto", outputLanguage = "auto" } = req.body || {};
  const session = createVoiceSession({
    userId: req.userId,
    conversationId,
    inputLanguage,
    outputLanguage,
  });
  res.status(201).json({
    success: true,
    data: {
      session,
      limits: {
        maxAudioMb: env.voice.maxAudioMb,
        maxDurationSec: env.voice.maxDurationSec,
      },
    },
  });
});

const stopSession = asyncHandler(async (req, res) => {
  const result = stopVoiceSession(req.params.id, req.userId);
  res.json({
    success: true,
    data: { session: result },
  });
});

module.exports = {
  getConfig,
  transcribe,
  synthesize,
  startSession,
  stopSession,
};
