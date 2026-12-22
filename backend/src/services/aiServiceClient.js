const axios = require("axios");
const { env } = require("../config/env");

const aiClient = axios.create({
  baseURL: env.aiServiceUrl,
  timeout: 180000, // 3 minutes for large 200-page documents
  headers: {
    "Content-Type": "application/json",
  },
});

aiClient.interceptors.request.use((config) => {
  if (env.aiServiceSecret) {
    config.headers["X-AI-Service-Secret"] = env.aiServiceSecret;
  }
  return config;
});

async function checkAiServiceHealth() {
  try {
    const res = await aiClient.get("/api/health", { timeout: 5000 });
    return { reachable: true, ...res.data };
  } catch (err) {
    return { reachable: false, error: err.message };
  }
}

async function triggerExtraction({
  documentId,
  userId,
  fileType,
  storageKey,
  originalFileName,
  forceOcr = false,
  onlyPages = null,
  runAsync = true,
}) {
  const endpoint = onlyPages || forceOcr ? "/api/extract/retry" : "/api/extract";
  const payload = {
    documentId: String(documentId),
    userId: String(userId),
    fileType,
    storageKey,
    originalFileName,
    forceOcr,
    chunkSizeTokens: env.chunkSizeTokens,
    chunkOverlapTokens: env.chunkOverlapTokens,
    runAsync,
    ...(onlyPages ? { failedPages: onlyPages } : { maxPages: env.maxPages, runFullPipeline: true }),
  };

  const res = await aiClient.post(endpoint, payload);
  return res.data;
}

async function getJobStatus(jobId) {
  const res = await aiClient.get(`/api/jobs/${encodeURIComponent(jobId)}`, { timeout: 10000 });
  return res.data;
}

async function retrieveRelevantChunks({
  userId,
  query,
  documentIds = [],
  topK = env.ragTopK,
  minScore = env.ragMinScore,
  enableRerank = true,
}) {
  const res = await aiClient.post(
    "/api/retrieve",
    {
      userId: String(userId),
      query,
      documentIds: documentIds.map(String),
      topK,
      minScore,
      enableRerank,
    },
    { timeout: 4500 }
  );
  return res.data;
}

async function ingestKnowledgeViaAi({
  userId,
  knowledgeItemId,
  knowledgeBaseId,
  title,
  description = "",
  content,
  category = "General Knowledge",
  tags = [],
}) {
  const res = await aiClient.post(
    "/api/knowledge/ingest",
    {
      userId: String(userId),
      knowledgeItemId: String(knowledgeItemId),
      knowledgeBaseId: String(knowledgeBaseId),
      title,
      description,
      content,
      category,
      tags,
      chunkSizeTokens: env.chunkSizeTokens,
      chunkOverlapTokens: env.chunkOverlapTokens,
    },
    { timeout: 30000 }
  );
  return res.data;
}

async function retrieveMultiRagViaAi({
  userId,
  query,
  mode = "auto",
  documentIds = [],
  knowledgeBaseIds = [],
  topK = env.ragTopK,
  minScore = env.ragMinScore,
  hasAnyKnowledge = false,
}) {
  const res = await aiClient.post(
    "/api/multi-rag/retrieve",
    {
      userId: String(userId),
      query,
      mode,
      documentIds: documentIds.map(String),
      knowledgeBaseIds: knowledgeBaseIds.map(String),
      topK,
      minScore,
      hasAnyKnowledge,
    },
    { timeout: 6000 }
  );
  return res.data;
}

module.exports = {
  checkAiServiceHealth,
  triggerExtraction,
  getJobStatus,
  retrieveRelevantChunks,
  ingestKnowledgeViaAi,
  retrieveMultiRagViaAi,
};
