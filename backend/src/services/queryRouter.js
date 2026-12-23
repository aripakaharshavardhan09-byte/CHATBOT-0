const { query } = require("../config/db");
const { env } = require("../config/env");
const { retrieveMultiRagViaAi } = require("./aiServiceClient");
const { retrieveContextForChat } = require("./ragService");
const {
  retrieveKnowledgeFromNeonDB,
  resolveLinkedDocumentIds,
} = require("./nativeKnowledgeService");
const { expandMultilingualSearchQuery } = require("./voiceService");
const { hasTeluguScript } = require("../utils/speechFormatter");

const DOC_EXPLICIT_RE =
  /(\b(uploaded\s+(?:doc|document|pdf|docx|file|notes)|my\s+(?:doc|document|pdf|docx|file|notes|paper|report)|this\s+(?:doc|document|pdf|docx|file|chapter|section)|chapter\s+\d+|section\s+\d+|pages?\s+\d+|from\s+the\s+(?:pdf|doc|document|file))\b|పీడీఎఫ్|డాక్యుమెంట్|అధ్యాయం|పేజీ|ఫైల్)/i;

const KB_EXPLICIT_RE =
  /(\b(knowledge\s+base|my\s+knowledge|stored\s+knowledge|in\s+my\s+database|saved\s+notes?|faq|faqs|saved\s+info|project\s+notes?|what\s+did\s+i\s+(?:save|store|add|note))\b|నాలెడ్జ్|డేటాబేస్|సేవ్|నోట్స్)/i;

const HYBRID_COMPARE_RE =
  /\b(compare.*(?:document|pdf|notes).*(?:knowledge|database)|compare.*(?:knowledge|database).*(?:document|pdf|notes)|both\s+(?:my\s+)?(?:document|pdf|notes)\s+and\s+(?:my\s+)?(?:knowledge|database))\b/i;

function routeQueryDeterministic({
  question,
  requestedMode = "auto",
  hasAttachedDocs = false,
  hasSelectedKbs = false,
  hasAnyKnowledge = false,
}) {
  const q = String(question || "").trim();
  const mode = String(requestedMode || "auto").toLowerCase();

  if (["document", "knowledge", "hybrid"].includes(mode)) {
    return {
      route: mode,
      requestedMode: mode,
      searchDocuments: mode === "document" || mode === "hybrid",
      searchKnowledge: mode === "knowledge" || mode === "hybrid",
      allowGeneralFallback: false,
      reason: `Explicit ${mode} mode selected.`,
    };
  }
  if (mode === "normal") {
    return {
      route: "general",
      requestedMode: "normal",
      searchDocuments: false,
      searchKnowledge: false,
      allowGeneralFallback: true,
      reason: "Explicit General AI mode selected.",
    };
  }
  if (mode === "mixed") {
    return {
      route: hasAnyKnowledge ? "hybrid" : "document",
      requestedMode: "mixed",
      searchDocuments: hasAttachedDocs,
      searchKnowledge: hasSelectedKbs || hasAnyKnowledge,
      allowGeneralFallback: true,
      reason: "Mixed mode combines evidence with general explanation.",
    };
  }

  // Auto Mode
  const mentionsDoc = DOC_EXPLICIT_RE.test(q);
  const mentionsKb = KB_EXPLICIT_RE.test(q);
  const mentionsHybrid = HYBRID_COMPARE_RE.test(q);

  if (mentionsHybrid || (mentionsDoc && mentionsKb)) {
    return {
      route: "hybrid",
      requestedMode: "auto",
      searchDocuments: true,
      searchKnowledge: true,
      allowGeneralFallback: true,
      reason: "Question references both documents and stored knowledge.",
    };
  }
  if (mentionsDoc && hasAttachedDocs) {
    return {
      route: "document",
      requestedMode: "auto",
      searchDocuments: true,
      searchKnowledge: false,
      allowGeneralFallback: false,
      reason: "Question references an attached document.",
    };
  }
  if (mentionsKb && (hasSelectedKbs || hasAnyKnowledge)) {
    return {
      route: "knowledge",
      requestedMode: "auto",
      searchDocuments: false,
      searchKnowledge: true,
      allowGeneralFallback: false,
      reason: "Question references your knowledge base.",
    };
  }
  if (hasAttachedDocs && (hasSelectedKbs || hasAnyKnowledge)) {
    return {
      route: "hybrid",
      requestedMode: "auto",
      searchDocuments: true,
      searchKnowledge: true,
      allowGeneralFallback: true,
      reason: "Auto mode searches both attached documents and saved knowledge.",
    };
  }
  if (hasAttachedDocs) {
    return {
      route: "document",
      requestedMode: "auto",
      searchDocuments: true,
      searchKnowledge: false,
      allowGeneralFallback: true,
      reason: "Documents are attached to this conversation.",
    };
  }
  if (hasSelectedKbs || hasAnyKnowledge) {
    return {
      route: "knowledge",
      requestedMode: "auto",
      searchDocuments: false,
      searchKnowledge: true,
      allowGeneralFallback: true,
      reason: "Auto mode checks your persistent knowledge base.",
    };
  }
  return {
    route: "general",
    requestedMode: "auto",
    searchDocuments: false,
    searchKnowledge: false,
    allowGeneralFallback: true,
    reason: "Using general AI knowledge (no documents or saved knowledge yet).",
  };
}

function shouldSkipLocalAiService() {
  return (
    (process.env.RENDER === "true" || env.isProd) &&
    (!env.aiServiceUrl || /localhost|127\.0\.0\.1/i.test(env.aiServiceUrl))
  );
}

function verifyAnswerGroundingLight(answer, chunks, effectiveSource) {
  if (effectiveSource === "general" || !chunks || chunks.length === 0) {
    return {
      grounded: false,
      sourceType: "general",
      confidence: 0,
      invalidPageCitations: [],
      note: "Answer generated from general AI knowledge (not retrieved from your documents/database).",
    };
  }

  const evidenceText = chunks.map((c) => String(c.text || "")).join(" ").toLowerCase();
  const stop = new Set(["the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "what", "which", "where", "when", "why", "how", "does", "can", "will", "about", "into", "your", "their", "there", "been", "also", "more"]);
  const tokenize = (s) => new Set((String(s || "").toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((t) => !stop.has(t)));

  const evTokens = tokenize(evidenceText);
  const ansTokens = tokenize(answer);
  let overlap = 0;
  for (const t of ansTokens) {
    if (evTokens.has(t)) overlap++;
  }
  const ratio = ansTokens.size > 0 ? overlap / ansTokens.size : 0;

  const validPages = new Set();
  for (const c of chunks) {
    for (const p of c.pageNumbers || []) validPages.add(Number(p));
  }
  const cited = [...String(answer || "").matchAll(/\bpage\s+(\d{1,4})\b/gi)].map((m) => Number(m[1]));
  const invalidPageCitations = [...new Set(cited.filter((p) => validPages.size > 0 && !validPages.has(p)))];

  const grounded = ratio >= 0.16 && invalidPageCitations.length === 0;
  return {
    grounded,
    sourceType: effectiveSource,
    confidence: Number(Math.min(1, ratio * 1.4).toFixed(3)),
    invalidPageCitations,
    note: grounded
      ? "Grounded in retrieved source evidence."
      : "Partial evidence overlap; please verify against cited sources.",
  };
}

/**
 * Check cheaply whether the authenticated user has any completed knowledge items or linked KB docs.
 */
async function userHasAnyKnowledge(userId) {
  const res = await query(
    `SELECT
       EXISTS(SELECT 1 FROM knowledge_items WHERE user_id = $1::uuid AND processing_status = 'completed')
       OR EXISTS(
         SELECT 1 FROM knowledge_base_documents kbd
         JOIN knowledge_bases kb ON kb.id = kbd.knowledge_base_id AND kb.owner_id = $1::uuid
         JOIN documents d ON d.id = kbd.document_id AND d.user_id = $1::uuid
         WHERE d.processing_status = 'completed'
       ) AS has_kb`,
    [userId]
  );
  return Boolean(res.rows[0]?.has_kb);
}

/**
 * Unified Multi-RAG Orchestrator for Node.js:
 * - Uses Python FastAPI pgvector + RRF endpoint when available
 * - Seamlessly falls back to direct NeonDB PostgreSQL FTS + parallel retrieval on single-service Render
 */
async function runMultiRag({
  userId,
  query: userQuery,
  mode = "auto",
  documentIds = [],
  knowledgeBaseIds = [],
  historyMessages = [],
  onStatus,
  topK = 8,
}) {
  const hasAnyKnowledge =
    mode === "normal" || (mode === "document" && documentIds.length > 0)
      ? false
      : await userHasAnyKnowledge(userId);

  const decision = routeQueryDeterministic({
    question: userQuery,
    requestedMode: mode,
    hasAttachedDocs: documentIds.length > 0,
    hasSelectedKbs: knowledgeBaseIds.length > 0,
    hasAnyKnowledge,
  });

  if (decision.route === "general" && !decision.searchDocuments && !decision.searchKnowledge) {
    return {
      chunks: [],
      route: "general",
      effectiveSource: "general",
      allowGeneralFallback: true,
      retrievalMethod: "general_llm",
      reason: decision.reason,
      documentCount: 0,
      knowledgeCount: 0,
    };
  }

  // Multilingual RAG query expansion: when user asks in Telugu (or mixed Telugu-English),
  // expand internally to an English search query so 384-dim all-MiniLM-L6-v2 embeddings
  // retrieve English PDF/KB chunks accurately WITHOUT altering the original user question!
  let retrievalQuery = userQuery;
  let queryExpanded = false;
  if (hasTeluguScript(userQuery) && (decision.searchDocuments || decision.searchKnowledge)) {
    if (onStatus) onStatus("Understanding multilingual query...");
    const expanded = await expandMultilingualSearchQuery(userQuery);
    if (expanded) {
      retrievalQuery = `${expanded}`;
      queryExpanded = true;
    }
  }

  // Try Python AI Service Multi-RAG (pgvector 384-dim + FTS + RRF)
  if (!shouldSkipLocalAiService() && decision.searchDocuments === false && decision.searchKnowledge) {
    // Fast path for knowledge-only
    try {
      if (onStatus) onStatus("Searching your Knowledge Base...");
      const aiRes = await retrieveMultiRagViaAi({
        userId,
        query: retrievalQuery,
        mode: decision.route === "general" ? "auto" : decision.route,
        documentIds,
        knowledgeBaseIds,
        topK,
        hasAnyKnowledge,
      });
      if (aiRes && Array.isArray(aiRes.chunks)) {
        return {
          chunks: aiRes.chunks,
          route: aiRes.route || decision.route,
          effectiveSource: aiRes.effectiveSource || (aiRes.chunks.length ? "knowledge" : "general"),
          allowGeneralFallback: decision.allowGeneralFallback,
          retrievalMethod: (aiRes.retrievalMethods || []).join("+") || "knowledge_pgvector_rrf",
          reason: aiRes.reason || decision.reason,
          documentCount: aiRes.documentCount || 0,
          knowledgeCount: aiRes.knowledgeCount || 0,
          queryExpanded,
        };
      }
    } catch (err) {
      console.warn(`[MULTI-RAG] AI service KB retrieval fallback: ${err.message}`);
    }
  }

  if (!shouldSkipLocalAiService() && (decision.searchDocuments || decision.searchKnowledge)) {
    try {
      // Wait for any actively processing attached documents first
      let targetDocIds = [...documentIds];
      if (decision.searchDocuments && documentIds.length > 0) {
        const readyCheck = await retrieveContextForChat({
          userId,
          query: retrievalQuery,
          documentIds,
          historyMessages,
          onStatus,
        });
        if (readyCheck.retrievalMethod === "documents_failed" && !decision.searchKnowledge) {
          return {
            chunks: [],
            route: decision.route,
            effectiveSource: "document",
            allowGeneralFallback: false,
            retrievalMethod: "documents_failed",
            failedDocs: readyCheck.failedDocs,
            reason: decision.reason,
            documentCount: 0,
            knowledgeCount: 0,
            queryExpanded,
          };
        }
        targetDocIds = (readyCheck.readyDocs || []).map((d) => d.id);
        if (!decision.searchKnowledge) {
          const docChunks = (readyCheck.chunks || []).map((c) => ({ ...c, sourceType: "document" }));
          return {
            chunks: docChunks,
            route: decision.route,
            effectiveSource: docChunks.length > 0 ? "document" : "general",
            allowGeneralFallback: decision.allowGeneralFallback,
            retrievalMethod: readyCheck.retrievalMethod,
            reason: decision.reason,
            documentCount: docChunks.length,
            knowledgeCount: 0,
            queryExpanded,
          };
        }
      }

      if (onStatus) onStatus("Searching documents & knowledge base in parallel...");
      const aiRes = await retrieveMultiRagViaAi({
        userId,
        query: retrievalQuery,
        mode: mode === "mixed" ? "hybrid" : decision.route,
        documentIds: targetDocIds,
        knowledgeBaseIds,
        topK,
        hasAnyKnowledge,
      });
      if (aiRes && Array.isArray(aiRes.chunks)) {
        return {
          chunks: aiRes.chunks,
          route: aiRes.route || decision.route,
          effectiveSource: aiRes.effectiveSource || (aiRes.chunks.length ? "hybrid" : "general"),
          allowGeneralFallback: decision.allowGeneralFallback,
          retrievalMethod: (aiRes.retrievalMethods || []).join("+") || "multi_rag_pgvector_rrf",
          reason: aiRes.reason || decision.reason,
          documentCount: aiRes.documentCount || 0,
          knowledgeCount: aiRes.knowledgeCount || 0,
          queryExpanded,
        };
      }
    } catch (err) {
      console.warn(`[MULTI-RAG] AI service unreachable (${err.message}); using NeonDB fallback.`);
    }
  }

  // Direct NeonDB fallback (runs Document + Knowledge retrieval in parallel!)
  if (onStatus) {
    onStatus(
      decision.searchDocuments && decision.searchKnowledge
        ? "Searching documents & knowledge base..."
        : decision.searchKnowledge
        ? "Searching your Knowledge Base..."
        : "Searching relevant sections in your document..."
    );
  }

  let effectiveDocIds = [...documentIds];
  if (decision.searchKnowledge) {
    const linked = await resolveLinkedDocumentIds(userId, knowledgeBaseIds);
    effectiveDocIds = [...new Set([...effectiveDocIds, ...linked])];
  }

  const [docRes, kbRes] = await Promise.all([
    (decision.searchDocuments || effectiveDocIds.length > 0) && effectiveDocIds.length > 0
      ? retrieveContextForChat({
          userId,
          query: retrievalQuery,
          documentIds: effectiveDocIds,
          historyMessages,
          onStatus,
        }).catch(() => ({ chunks: [], retrievalMethod: "doc_error" }))
      : Promise.resolve({ chunks: [], retrievalMethod: null }),
    decision.searchKnowledge
      ? retrieveKnowledgeFromNeonDB({
          userId,
          query: retrievalQuery,
          knowledgeBaseIds,
          topK: Math.max(4, topK),
        }).catch(() => ({ chunks: [], retrievalMethod: "kb_error" }))
      : Promise.resolve({ chunks: [], retrievalMethod: null }),
  ]);

  const docChunks = (docRes.chunks || []).map((c) => ({ ...c, sourceType: "document" }));
  const kbChunks = kbRes.chunks || [];

  // Combine & sort by relevance score
  const combined = [...docChunks, ...kbChunks].sort(
    (a, b) => Number(b.score || 0) - Number(a.score || 0)
  );
  const seen = new Set();
  const deduped = [];
  for (const item of combined) {
    const k = `${item.sourceType}:${item.chunkId || item.documentId || item.knowledgeItemId}:${item.chunkIndex}`;
    if (seen.has(k)) continue;
    seen.add(k);
    deduped.push(item);
    if (deduped.length >= topK) break;
  }

  const hasDoc = deduped.some((c) => c.sourceType === "document");
  const hasKb = deduped.some((c) => c.sourceType === "knowledge");
  const effectiveSource =
    hasDoc && hasKb ? "hybrid" : hasDoc ? "document" : hasKb ? "knowledge" : "general";

  const methods = [docRes.retrievalMethod, kbRes.retrievalMethod].filter(Boolean);

  return {
    chunks: deduped,
    route: decision.route,
    effectiveSource,
    allowGeneralFallback: decision.allowGeneralFallback,
    retrievalMethod: methods.join("+") || "neondb_multi_rag_fts",
    reason: decision.reason,
    documentCount: docChunks.length,
    knowledgeCount: kbChunks.length,
    failedDocs: docRes.failedDocs,
  };
}

module.exports = {
  routeQueryDeterministic,
  verifyAnswerGroundingLight,
  userHasAnyKnowledge,
  runMultiRag,
};
