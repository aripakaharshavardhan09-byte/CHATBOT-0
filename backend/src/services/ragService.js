const { query } = require("../config/db");
const ApiError = require("../utils/ApiError");
const { retrieveRelevantChunks } = require("./aiServiceClient");

const ACTIVE_STATUSES = new Set([
  "uploading",
  "queued",
  "extracting",
  "ocr_processing",
  "chunking",
  "generating_embeddings",
  "indexing",
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Validates that every requested documentId strictly belongs to the authenticated user.
 * Throws 403 if a user attempts to reference another user's document ID.
 */
async function validateOwnedDocuments(userId, documentIds = []) {
  if (!documentIds || documentIds.length === 0) return [];
  const uniqueIds = [...new Set(documentIds.map(String))];
  const res = await query(
    `SELECT * FROM documents WHERE user_id = $1::uuid AND id = ANY($2::uuid[])`,
    [userId, uniqueIds]
  );

  if (res.rows.length !== uniqueIds.length) {
    throw ApiError.forbidden(
      "One or more selected documents do not exist or do not belong to your account."
    );
  }
  return res.rows;
}

/**
 * ChatGPT-style UX: if a user uploads a PDF/DOCX and sends a question before extraction
 * finishes, wait politely while polling status and emitting live progress updates.
 */
async function waitForDocumentsReady({ userId, documentIds, onStatus, maxWaitMs = 180000 }) {
  const deadline = Date.now() + maxWaitMs;
  let docs = await validateOwnedDocuments(userId, documentIds);

  while (Date.now() < deadline) {
    const activeDocs = docs.filter((d) => ACTIVE_STATUSES.has(d.processing_status));
    if (activeDocs.length === 0) {
      return docs;
    }

    const first = activeDocs[0];
    const pct = Number(first.processing_progress || 0);
    const label = first.processing_message || `Reading ${first.original_file_name}...`;
    if (onStatus) {
      onStatus(`${label}${pct > 0 ? ` (${pct}%)` : ""}`);
    }

    await sleep(1500);
    docs = await validateOwnedDocuments(userId, documentIds);
  }

  return docs;
}

/**
 * Lightweight query rewriting for short follow-up questions so RAG keeps multi-turn context.
 */
function rewriteQueryWithContext(currentMessage, historyMessages = []) {
  const trimmed = String(currentMessage || "").trim();
  const wordCount = trimmed.split(/\s+/).length;
  const looksLikeFollowUp =
    wordCount <= 8 &&
    /\b(it|its|this|that|they|them|their|these|those|more|above|elaborate|continue|why|example)\b/i.test(
      trimmed
    );

  if (!looksLikeFollowUp || !historyMessages.length) {
    return trimmed;
  }

  const lastUserMsg = [...historyMessages]
    .reverse()
    .find((m) => m.role === "user" && m.content && m.content !== trimmed);

  if (!lastUserMsg) return trimmed;
  return `${String(lastUserMsg.content).slice(0, 260)} — Follow-up: ${trimmed}`;
}

async function retrieveContextForChat({
  userId,
  query: userQuery,
  documentIds,
  historyMessages,
  onStatus,
}) {
  let ownedDocs = await validateOwnedDocuments(userId, documentIds);
  const stillProcessing = ownedDocs.some((d) => ACTIVE_STATUSES.has(d.processing_status));

  if (stillProcessing) {
    if (onStatus) {
      onStatus("Waiting for document extraction & indexing to finish...");
    }
    ownedDocs = await waitForDocumentsReady({ userId, documentIds, onStatus });
  }

  const readyDocs = ownedDocs.filter((d) => d.processing_status === "completed");
  const failedDocs = ownedDocs.filter((d) => d.processing_status === "failed");

  if (readyDocs.length === 0) {
    return {
      chunks: [],
      retrievalMethod: failedDocs.length > 0 ? "documents_failed" : "documents_not_ready",
      ownedDocs,
      readyDocs,
      failedDocs,
    };
  }

  if (onStatus) {
    onStatus("Searching relevant sections in your document...");
  }

  const retrievalQuery = rewriteQueryWithContext(userQuery, historyMessages);
  const res = await retrieveRelevantChunks({
    userId,
    query: retrievalQuery,
    documentIds: readyDocs.map((d) => d.id),
    topK: 6,
  });

  return {
    chunks: res.chunks || [],
    retrievalMethod: res.retrievalMethod || "pgvector_search",
    ownedDocs,
    readyDocs,
    failedDocs,
  };
}

module.exports = {
  validateOwnedDocuments,
  waitForDocumentsReady,
  rewriteQueryWithContext,
  retrieveContextForChat,
};
