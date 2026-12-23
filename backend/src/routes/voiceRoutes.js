const express = require("express");
const multer = require("multer");
const { z } = require("zod");
const { env } = require("../config/env");
const ApiError = require("../utils/ApiError");
const { requireAuth } = require("../middleware/auth");
const { voiceLimiter } = require("../middleware/rateLimiter");
const { validate } = require("../middleware/validate");
const voiceController = require("../controllers/voiceController");

const router = express.Router();

const ALLOWED_MIMES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/flac",
  "video/webm",
  "application/octet-stream",
]);

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.max(1, env.voice.maxAudioMb) * 1024 * 1024,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    const cleanMime = String(file.mimetype || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_MIMES.has(cleanMime) && !cleanMime.startsWith("audio/")) {
      return cb(ApiError.badRequest("Unsupported audio format. Please record using WebM, WAV, MP3, OGG, or M4A."));
    }
    return cb(null, true);
  },
});

const synthesizeSchema = z.object({
  text: z.string().trim().min(1, "Text cannot be empty").max(5000),
  language: z.enum(["auto", "en-IN", "te-IN", "en", "te"]).optional().default("auto"),
  voice: z.string().trim().max(100).optional(),
  speed: z.number().min(0.5).max(2.0).optional().default(1.0),
});

const sessionSchema = z.object({
  conversationId: z.string().uuid().nullable().optional(),
  inputLanguage: z.enum(["auto", "en-IN", "te-IN"]).optional().default("auto"),
  outputLanguage: z.enum(["auto", "en-IN", "te-IN"]).optional().default("auto"),
});

router.use(requireAuth);

router.get("/config", voiceController.getConfig);
router.post("/transcribe", voiceLimiter, audioUpload.single("audio"), voiceController.transcribe);
router.post("/synthesize", voiceLimiter, validate(synthesizeSchema), voiceController.synthesize);
router.post("/session", voiceLimiter, validate(sessionSchema), voiceController.startSession);
router.post("/session/:id/stop", voiceLimiter, voiceController.stopSession);

module.exports = router;
