const { query } = require("../config/db");
const { env } = require("../config/env");
const { getDBStatus } = require("../config/db");
const { checkAiServiceHealth } = require("../services/aiServiceClient");
const { isSmtpConfigured, getEmailDiagnostics } = require("../services/mailService");
const { AVAILABLE_MODELS } = require("../services/groqService");
const { mapUser } = require("../utils/mappers");
const asyncHandler = require("../utils/asyncHandler");

const healthCheck = asyncHandler(async (req, res) => {
  const db = getDBStatus();
  const checkEmail = req.query.checkEmail === "1" || req.query.checkEmail === "true";
  const [aiService, email] = await Promise.all([
    checkAiServiceHealth(),
    getEmailDiagnostics(checkEmail),
  ]);

  res.json({
    success: true,
    status: db.connected ? "ok" : "degraded",
    service: "chatbot-plus-backend",
    timestamp: new Date().toISOString(),
    components: {
      database: db,
      groqConfigured: Boolean(env.groqApiKey),
      smtpConfigured: isSmtpConfigured(),
      email,
      aiService,
    },
  });
});

const getSettings = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: {
      appName: "CHATBOT +",
      tagline: "Your Documents. Your AI. Your Answers.",
      defaultModel: env.groqModel,
      fallbackModel: env.groqFallbackModel,
      availableModels: AVAILABLE_MODELS,
      groqConfigured: Boolean(env.groqApiKey),
      databaseEngine: "NeonDB PostgreSQL + pgvector",
      limits: {
        maxPages: env.maxPages,
        maxUploadSizeMb: env.maxUploadSizeMb,
        supportedFormats: ["pdf", "docx"],
        chunkSizeTokens: env.chunkSizeTokens,
        chunkOverlapTokens: env.chunkOverlapTokens,
      },
      userPreferences: req.user?.preferences || {
        theme: "dark",
        defaultMode: "normal",
        preferredModel: env.groqModel,
      },
    },
  });
});

const updatePreferences = asyncHandler(async (req, res) => {
  const current = req.user?.preferences || {
    theme: "dark",
    defaultMode: "normal",
    preferredModel: "",
  };
  const nextPrefs = {
    ...current,
    ...(req.body.theme !== undefined ? { theme: req.body.theme } : {}),
    ...(req.body.defaultMode !== undefined ? { defaultMode: req.body.defaultMode } : {}),
    ...(req.body.preferredModel !== undefined ? { preferredModel: req.body.preferredModel } : {}),
  };

  const upd = await query(
    `UPDATE users
     SET preferences = $1::jsonb, updated_at = NOW()
     WHERE id = $2::uuid
     RETURNING id, full_name, username, email, preferences, created_at, updated_at`,
    [JSON.stringify(nextPrefs), req.userId]
  );

  res.json({
    success: true,
    data: { user: mapUser(upd.rows[0]) },
  });
});

module.exports = {
  healthCheck,
  getSettings,
  updatePreferences,
};
