const path = require("path");
const dotenv = require("dotenv");

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const toInt = (val, fallback) => {
  const parsed = parseInt(val, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toFloat = (val, fallback) => {
  const parsed = parseFloat(val);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const env = {
  nodeEnv: process.env.NODE_ENV || "development",
  isProd: process.env.NODE_ENV === "production" || process.env.RENDER === "true",
  port: toInt(process.env.PORT, 5001),
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
  databaseUrl: process.env.DATABASE_URL || "",
  jwtSecret: process.env.JWT_SECRET || "",
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || "",
  jwtAccessExpires: process.env.JWT_ACCESS_EXPIRES || "15m",
  jwtRefreshExpiresDays: toInt(process.env.JWT_REFRESH_EXPIRES_DAYS, 7),
  groqApiKey: process.env.GROQ_API_KEY || "",
  groqModel: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  groqFallbackModel: process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-20b",
  groqTemperature: toFloat(process.env.GROQ_TEMPERATURE, 0.2),
  groqMaxTokens: toInt(process.env.GROQ_MAX_TOKENS, 1500),
  aiServiceUrl: (process.env.AI_SERVICE_URL || "http://localhost:8001").replace(/\/+$/, ""),
  aiServiceSecret: process.env.AI_SERVICE_SECRET || "",
  storageRoot: path.resolve(
    process.env.STORAGE_ROOT || path.resolve(__dirname, "../../../storage")
  ),
  maxUploadSizeMb: toInt(process.env.MAX_UPLOAD_SIZE_MB, 100),
  maxPages: toInt(process.env.MAX_PAGES, 200),
  chunkSizeTokens: toInt(process.env.CHUNK_SIZE_TOKENS, 800),
  chunkOverlapTokens: toInt(process.env.CHUNK_OVERLAP_TOKENS, 120),
  ragTopK: toInt(process.env.RAG_TOP_K, 8),
  ragMinScore: toFloat(process.env.RAG_MIN_SCORE, 0.25),
  smtp: {
    host: (process.env.SMTP_HOST || "").trim().replace(/^smtp\.google\.com$/i, "smtp.gmail.com"),
    port: toInt(process.env.SMTP_PORT, 587),
    user: (process.env.SMTP_USER || process.env.SMTP_USERNAME || "").trim(),
    pass: (process.env.SMTP_PASS || process.env.SMTP_PASSWORD || "").replace(/\s+/g, ""),
    from:
      process.env.SMTP_FROM ||
      `CHATBOT + <${(process.env.SMTP_USER || process.env.SMTP_USERNAME || "noreply@chatbotplus.local").trim()}>`,
  },
  gmailScript: {
    url: (process.env.GMAIL_SCRIPT_URL || "").trim().replace(/^['"]|['"]$/g, ""),
    secret: (process.env.GMAIL_SCRIPT_SECRET || "").trim().replace(/^['"]|['"]$/g, ""),
  },
  isRender: process.env.RENDER === "true",
  forceEmailOtp: process.env.FORCE_EMAIL_OTP === "true",
  disableEmailOtp: process.env.DISABLE_EMAIL_OTP === "true",
  voice: {
    enabled: process.env.VOICE_ENABLED !== "false",
    sttProvider: (process.env.VOICE_STT_PROVIDER || "groq").trim().toLowerCase(),
    groqSttModel: (process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo").trim(),
    groqSttFallbackModel: (process.env.GROQ_STT_FALLBACK_MODEL || "whisper-large-v3").trim(),
    ttsProvider: (process.env.VOICE_TTS_PROVIDER || "azure").trim().toLowerCase(),
    azureSpeechKey: (process.env.AZURE_SPEECH_KEY || "").trim(),
    azureSpeechRegion: (process.env.AZURE_SPEECH_REGION || "").trim(),
    azureVoiceEn: (process.env.AZURE_TTS_VOICE_EN || "en-IN-AashiNeural").trim(),
    azureVoiceEnMale: (process.env.AZURE_TTS_VOICE_EN_MALE || "en-IN-AaravNeural").trim(),
    azureVoiceTe: (process.env.AZURE_TTS_VOICE_TE || "te-IN-ShrutiNeural").trim(),
    azureVoiceTeMale: (process.env.AZURE_TTS_VOICE_TE_MALE || "te-IN-MohanNeural").trim(),
    azureRealtimeSttEnabled: process.env.AZURE_REALTIME_STT_ENABLED === "true",
    maxAudioMb: toInt(process.env.VOICE_MAX_AUDIO_MB, 15),
    maxDurationSec: toInt(process.env.VOICE_MAX_DURATION_SEC, 180),
  },
};

function validateRequiredEnv() {
  const missing = [];
  if (!env.jwtSecret) missing.push("JWT_SECRET");
  if (!env.jwtRefreshSecret) missing.push("JWT_REFRESH_SECRET");
  if (!env.databaseUrl) missing.push("DATABASE_URL");
  if (missing.length > 0 && env.isProd) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
  return missing;
}

module.exports = { env, validateRequiredEnv };
