const { query } = require("../config/db");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const { mapConversation, mapMessage } = require("../utils/mappers");
const { uuidRegex } = require("../utils/validators");
const {
  generateChatCompletion,
  streamChatCompletion,
  resolveModel,
} = require("../services/groqService");
const {
  validateOwnedDocuments,
} = require("../services/ragService");
const {
  runMultiRag,
  verifyAnswerGroundingLight,
} = require("../services/queryRouter");
const { buildMessages, buildCitations } = require("../utils/promptBuilder");
const { detectTextLanguage, normalizeLanguageCode } = require("../utils/speechFormatter");

async function validateOwnedKnowledgeBases(userId, kbIds = []) {
  if (!kbIds || kbIds.length === 0) return [];
  const uniqueIds = [...new Set(kbIds.map(String))];
  const res = await query(
    `SELECT * FROM knowledge_bases WHERE owner_id = $1::uuid AND id = ANY($2::uuid[])`,
    [userId, uniqueIds]
  );
  if (res.rows.length !== uniqueIds.length) {
    throw ApiError.forbidden("One or more selected knowledge bases do not belong to your account.");
  }
  return res.rows;
}

function assertValidUUID(id, label = "conversation ID") {
  if (!uuidRegex.test(String(id || ""))) {
    throw ApiError.badRequest(`Invalid ${label}.`);
  }
}

function generateTitleFromMessage(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "New Chat";
  return clean.length > 56 ? `${clean.slice(0, 56).trim()}…` : clean;
}

function writeSSE(res, event, payload) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
}

const listConversations = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 40));
  const search = String(req.query.search || "").trim();
  const offset = (page - 1) * limit;

  const conditions = ["user_id = $1::uuid"];
  const params = [req.userId];
  let idx = 2;

  if (search) {
    conditions.push(`title ILIKE $${idx}`);
    params.push(`%${search}%`);
    idx += 1;
  }

  const whereClause = conditions.join(" AND ");
  const [rowsRes, countRes] = await Promise.all([
    query(
      `SELECT * FROM conversations
       WHERE ${whereClause}
       ORDER BY is_pinned DESC, last_message_at DESC, updated_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    ),
    query(`SELECT COUNT(*)::int AS total FROM conversations WHERE ${whereClause}`, params),
  ]);

  const total = countRes.rows[0]?.total || 0;
  res.json({
    success: true,
    data: {
      conversations: rowsRes.rows.map(mapConversation),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    },
  });
});

const createConversation = asyncHandler(async (req, res) => {
  const {
    title = "New Chat",
    mode = "auto",
    selectedDocumentIds = [],
    selectedKnowledgeBaseIds = [],
  } = req.body;

  const [ownedDocs, ownedKbs] = await Promise.all([
    validateOwnedDocuments(req.userId, selectedDocumentIds),
    validateOwnedKnowledgeBases(req.userId, selectedKnowledgeBaseIds),
  ]);
  const docIds = ownedDocs.map((d) => d.id);
  const kbIds = ownedKbs.map((k) => k.id);

  const inserted = await query(
    `INSERT INTO conversations (user_id, title, mode, selected_document_ids, selected_knowledge_base_ids, last_message_at)
     VALUES ($1::uuid, $2, $3, $4::uuid[], $5::uuid[], NOW())
     RETURNING *`,
    [req.userId, title, mode, docIds, kbIds]
  );

  res.status(201).json({
    success: true,
    data: { conversation: mapConversation(inserted.rows[0]) },
  });
});

const getConversation = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const result = await query(
    `SELECT * FROM conversations WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (result.rows.length === 0) {
    throw ApiError.notFound("Conversation not found.");
  }
  res.json({
    success: true,
    data: { conversation: mapConversation(result.rows[0]) },
  });
});

const updateConversation = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const existing = await query(
    `SELECT * FROM conversations WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (existing.rows.length === 0) {
    throw ApiError.notFound("Conversation not found.");
  }
  const conv = existing.rows[0];

  let nextTitle = conv.title;
  let nextMode = conv.mode;
  let nextDocIds = conv.selected_document_ids || [];
  let nextKbIds = conv.selected_knowledge_base_ids || [];
  let nextPinned = Boolean(conv.is_pinned);

  if (req.body.title !== undefined) nextTitle = req.body.title;
  if (req.body.selectedDocumentIds !== undefined) {
    const ownedDocs = await validateOwnedDocuments(req.userId, req.body.selectedDocumentIds);
    nextDocIds = ownedDocs.map((d) => d.id);
  }
  if (req.body.selectedKnowledgeBaseIds !== undefined) {
    const ownedKbs = await validateOwnedKnowledgeBases(req.userId, req.body.selectedKnowledgeBaseIds);
    nextKbIds = ownedKbs.map((k) => k.id);
  }
  if (req.body.mode !== undefined) nextMode = req.body.mode;
  if (req.body.isPinned !== undefined) nextPinned = Boolean(req.body.isPinned);

  const updated = await query(
    `UPDATE conversations
     SET title = $1,
         mode = $2,
         selected_document_ids = $3::uuid[],
         selected_knowledge_base_ids = $4::uuid[],
         is_pinned = $5,
         updated_at = NOW()
     WHERE id = $6::uuid AND user_id = $7::uuid
     RETURNING *`,
    [nextTitle, nextMode, nextDocIds, nextKbIds, nextPinned, conv.id, req.userId]
  );

  res.json({
    success: true,
    data: { conversation: mapConversation(updated.rows[0]) },
  });
});

const deleteConversation = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const deleted = await query(
    `DELETE FROM conversations WHERE id = $1::uuid AND user_id = $2::uuid RETURNING id`,
    [req.params.id, req.userId]
  );
  if (deleted.rows.length === 0) {
    throw ApiError.notFound("Conversation not found.");
  }

  res.json({
    success: true,
    message: "Conversation deleted successfully.",
  });
});

const getConversationMessages = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 100));

  // Run conversation ownership check & message fetch in parallel for ~2x lower latency
  const [convRes, msgRes] = await Promise.all([
    query(`SELECT * FROM conversations WHERE id = $1::uuid AND user_id = $2::uuid`, [
      req.params.id,
      req.userId,
    ]),
    query(
      `SELECT * FROM messages
       WHERE user_id = $1::uuid AND conversation_id = $2::uuid
       ORDER BY created_at ASC
       LIMIT $3`,
      [req.userId, req.params.id, limit]
    ),
  ]);

  if (convRes.rows.length === 0) {
    throw ApiError.notFound("Conversation not found.");
  }

  res.json({
    success: true,
    data: {
      conversation: mapConversation(convRes.rows[0]),
      messages: msgRes.rows.map(mapMessage),
    },
  });
});

const sendChatMessage = asyncHandler(async (req, res) => {
  const {
    conversationId,
    message,
    mode: requestedMode,
    selectedDocumentIds: requestedDocIds,
    selectedKnowledgeBaseIds: requestedKbIds,
    model: requestedModel,
    temperature,
    stream = true,
    editMessageId,
    regenerateFromMessageId,
    inputSource = "text",
    detectedLanguage: clientDetectedLang,
    outputLanguage = "auto",
  } = req.body;

  const detectedInfo = detectTextLanguage(message);
  const resolvedDetectedLang = clientDetectedLang || detectedInfo.languageCode;
  const resolvedOutputLang = normalizeLanguageCode(outputLanguage);

  // 1. Load or create conversation strictly scoped to req.userId
  let conversation = null;
  if (conversationId) {
    const convRes = await query(
      `SELECT * FROM conversations WHERE id = $1::uuid AND user_id = $2::uuid`,
      [conversationId, req.userId]
    );
    if (convRes.rows.length === 0) {
      throw ApiError.notFound("Conversation not found.");
    }
    conversation = convRes.rows[0];
  } else {
    const [ownedDocs, ownedKbs] = await Promise.all([
      validateOwnedDocuments(req.userId, requestedDocIds || []),
      validateOwnedKnowledgeBases(req.userId, requestedKbIds || []),
    ]);
    const initialMode = requestedMode || "auto";
    const inserted = await query(
      `INSERT INTO conversations (user_id, title, mode, selected_document_ids, selected_knowledge_base_ids, last_message_at)
       VALUES ($1::uuid, $2, $3, $4::uuid[], $5::uuid[], NOW())
       RETURNING *`,
      [
        req.userId,
        generateTitleFromMessage(message),
        initialMode,
        ownedDocs.map((d) => d.id),
        ownedKbs.map((k) => k.id),
      ]
    );
    conversation = inserted.rows[0];
  }

  // 2. Resolve document & knowledge base selection + mode
  const effectiveDocIds =
    requestedDocIds !== undefined
      ? (await validateOwnedDocuments(req.userId, requestedDocIds)).map((d) => d.id)
      : (conversation.selected_document_ids || []).map(String);

  const effectiveKbIds =
    requestedKbIds !== undefined
      ? (await validateOwnedKnowledgeBases(req.userId, requestedKbIds)).map((k) => k.id)
      : (conversation.selected_knowledge_base_ids || []).map(String);

  const effectiveMode = requestedMode || conversation.mode || "auto";

  const nextTitle =
    conversation.title === "New Chat" && message
      ? generateTitleFromMessage(message)
      : conversation.title;

  // 3. Handle edit / regenerate flows safely
  let userMessageRow = null;
  if (editMessageId) {
    const targetRes = await query(
      `SELECT * FROM messages
       WHERE id = $1::uuid AND user_id = $2::uuid AND conversation_id = $3::uuid AND role = 'user'`,
      [editMessageId, req.userId, conversation.id]
    );
    if (targetRes.rows.length === 0) {
      throw ApiError.notFound("Message to edit not found.");
    }
    const target = targetRes.rows[0];
    await query(
      `DELETE FROM messages
       WHERE user_id = $1::uuid AND conversation_id = $2::uuid AND created_at > $3`,
      [req.userId, conversation.id, target.created_at]
    );
    const updRes = await query(
      `UPDATE messages
       SET content = $1, mode = $2, is_edited = TRUE, updated_at = NOW()
       WHERE id = $3::uuid AND user_id = $4::uuid
       RETURNING *`,
      [message, effectiveMode, target.id, req.userId]
    );
    userMessageRow = updRes.rows[0];
  } else if (regenerateFromMessageId) {
    const targetRes = await query(
      `SELECT * FROM messages
       WHERE id = $1::uuid AND user_id = $2::uuid AND conversation_id = $3::uuid AND role = 'assistant'`,
      [regenerateFromMessageId, req.userId, conversation.id]
    );
    if (targetRes.rows.length === 0) {
      throw ApiError.notFound("Assistant message to regenerate not found.");
    }
    const target = targetRes.rows[0];
    const prevUserRes = await query(
      `SELECT * FROM messages
       WHERE user_id = $1::uuid AND conversation_id = $2::uuid AND role = 'user' AND created_at < $3
       ORDER BY created_at DESC LIMIT 1`,
      [req.userId, conversation.id, target.created_at]
    );
    userMessageRow = prevUserRes.rows[0] || null;
    await query(`DELETE FROM messages WHERE id = $1::uuid AND user_id = $2::uuid`, [
      target.id,
      req.userId,
    ]);
  } else {
    const insMsg = await query(
      `INSERT INTO messages (user_id, conversation_id, role, content, mode, input_source, detected_language, output_language)
       VALUES ($1::uuid, $2::uuid, 'user', $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        req.userId,
        conversation.id,
        message,
        effectiveMode,
        inputSource === "voice" ? "voice" : "text",
        resolvedDetectedLang,
        resolvedOutputLang,
      ]
    );
    userMessageRow = insMsg.rows[0];
  }

  const promptText = userMessageRow ? userMessageRow.content : message;

  // 4. Load bounded prior history (excluding current user message)
  let historyRes;
  if (userMessageRow) {
    historyRes = await query(
      `SELECT role, content FROM messages
       WHERE user_id = $1::uuid AND conversation_id = $2::uuid AND created_at < $3
       ORDER BY created_at DESC
       LIMIT 16`,
      [req.userId, conversation.id, userMessageRow.created_at]
    );
  } else {
    historyRes = await query(
      `SELECT role, content FROM messages
       WHERE user_id = $1::uuid AND conversation_id = $2::uuid
       ORDER BY created_at DESC
       LIMIT 16`,
      [req.userId, conversation.id]
    );
  }
  const historyMessages = [...historyRes.rows].reverse();

  // 5. Multi-RAG Query Routing & Parallel Retrieval (Documents + Knowledge Base + General AI)
  let retrievedChunks = [];
  let retrievalMethod = null;
  let citations = [];
  let routeMeta = { route: "general", effectiveSource: "general", reason: "" };
  let abortController = null;
  let clientClosed = false;
  let sseStarted = false;

  const startSSE = () => {
    if (sseStarted) return;
    sseStarted = true;
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }
    abortController = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });
    writeSSE(res, "meta", {
      conversation: mapConversation(conversation),
      userMessage: mapMessage(userMessageRow),
      citations: [],
      retrievalMethod: null,
      routeMeta,
      model: resolveModel(requestedModel || req.user.preferences?.preferredModel),
      mode: effectiveMode,
    });
  };

  if (stream) {
    startSSE();
  }

  let docFailureMessage = null;
  try {
    const rag = await runMultiRag({
      userId: req.userId,
      query: promptText,
      mode: effectiveMode,
      documentIds: effectiveDocIds,
      knowledgeBaseIds: effectiveKbIds,
      historyMessages,
      onStatus: stream
        ? (msg) => {
            if (!clientClosed) writeSSE(res, "status", { message: msg });
          }
        : undefined,
    });
    retrievedChunks = rag.chunks || [];
    retrievalMethod = rag.retrievalMethod;
    citations = buildCitations(retrievedChunks);
    routeMeta = {
      route: rag.route,
      effectiveSource: rag.effectiveSource,
      reason: rag.reason,
      documentCount: rag.documentCount || 0,
      knowledgeCount: rag.knowledgeCount || 0,
      retrievalMethod: rag.retrievalMethod,
      queryExpanded: Boolean(rag.queryExpanded),
    };

    if (rag.retrievalMethod === "documents_failed") {
      const failedNames = (rag.failedDocs || [])
        .map((d) => `${d.original_file_name} (${d.processing_error || "processing failed"})`)
        .join(", ");
      docFailureMessage = `I couldn't read the selected document yet because processing failed: ${failedNames}. Please retry processing in the Document Library.`;
    } else if (rag.retrievalMethod === "documents_not_ready") {
      docFailureMessage =
        "Your document is still being extracted and indexed. Please wait a moment for processing to reach 100% and ask again.";
    }
  } catch (err) {
    if (err.statusCode === 403) {
      if (sseStarted) {
        writeSSE(res, "error", { code: "FORBIDDEN", message: err.message });
        return res.end();
      }
      throw err;
    }
    const msg = `Retrieval service is unavailable: ${err.response?.data?.detail || err.message}`;
    if (sseStarted) {
      writeSSE(res, "error", { code: "RAG_UNAVAILABLE", message: msg });
      return res.end();
    }
    throw new ApiError(503, msg, "RAG_UNAVAILABLE");
  }

  // Push updated citations & route metadata to SSE client once retrieval completes
  if (sseStarted && !clientClosed) {
    writeSSE(res, "meta", {
      conversation: mapConversation(conversation),
      userMessage: mapMessage(userMessageRow),
      citations,
      retrievalMethod,
      routeMeta,
      model: resolveModel(requestedModel || req.user.preferences?.preferredModel),
      mode: effectiveMode,
    });
  }

  // Short-circuit cleanly when document failed/timed out instead of sending empty context
  if (docFailureMessage) {
    const asstRes = await query(
      `INSERT INTO messages
         (user_id, conversation_id, role, content, mode, model, citations, token_usage, retrieval_method)
       VALUES ($1::uuid, $2::uuid, 'assistant', $3, $4, NULL, '[]'::jsonb, '{"promptTokens":0,"completionTokens":0,"totalTokens":0}'::jsonb, $5)
       RETURNING *`,
      [req.userId, conversation.id, docFailureMessage, effectiveMode, retrievalMethod]
    );
    const finalConvRes = await query(
      `UPDATE conversations
       SET message_count = (
             SELECT COUNT(*)::int FROM messages
             WHERE user_id = $1::uuid AND conversation_id = $2::uuid
           ),
           last_message_at = NOW(),
           updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $1::uuid
       RETURNING *`,
      [req.userId, conversation.id]
    );
    if (sseStarted) {
      if (!clientClosed) {
        writeSSE(res, "token", { delta: docFailureMessage });
        writeSSE(res, "done", {
          conversation: mapConversation(finalConvRes.rows[0]),
          assistantMessage: mapMessage(asstRes.rows[0]),
          citations: [],
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          model: null,
        });
        res.end();
      }
      return;
    }
    return res.json({
      success: true,
      data: {
        conversation: mapConversation(finalConvRes.rows[0]),
        userMessage: mapMessage(userMessageRow),
        assistantMessage: mapMessage(asstRes.rows[0]),
        citations: [],
        retrievalMethod,
      },
    });
  }

  const llmMessages = buildMessages({
    mode: effectiveMode,
    effectiveSource: routeMeta.effectiveSource,
    historyMessages,
    userMessage: promptText,
    retrievedChunks,
    outputLanguage: resolvedOutputLang,
    detectedLanguage: resolvedDetectedLang,
  });

  const assistantOutputLang =
    resolvedOutputLang === "auto"
      ? detectTextLanguage(promptText).hasTelugu || String(resolvedDetectedLang).startsWith("te")
        ? "te-IN"
        : "en-IN"
      : resolvedOutputLang;

  const activeModel = resolveModel(requestedModel || req.user.preferences?.preferredModel);

  const convUpd = await query(
    `UPDATE conversations
     SET title = $1,
         mode = $2,
         selected_document_ids = $3::uuid[],
         selected_knowledge_base_ids = $4::uuid[],
         last_message_at = NOW(),
         updated_at = NOW()
     WHERE id = $5::uuid AND user_id = $6::uuid
     RETURNING *`,
    [nextTitle, effectiveMode, effectiveDocIds, effectiveKbIds, conversation.id, req.userId]
  );
  conversation = convUpd.rows[0];

  // 6. Non-streaming JSON mode
  if (!stream) {
    const completion = await generateChatCompletion({
      messages: llmMessages,
      model: activeModel,
      temperature,
    });

    const verification = verifyAnswerGroundingLight(
      completion.content,
      retrievedChunks,
      routeMeta.effectiveSource
    );
    const fullRouteMeta = { ...routeMeta, verification };

    const asstRes = await query(
      `INSERT INTO messages
         (user_id, conversation_id, role, content, mode, model, citations, token_usage, retrieval_method, route_meta, input_source, detected_language, output_language)
       VALUES ($1::uuid, $2::uuid, 'assistant', $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9::jsonb, $10, $11, $12)
       RETURNING *`,
      [
        req.userId,
        conversation.id,
        completion.content,
        effectiveMode,
        completion.model,
        JSON.stringify(citations),
        JSON.stringify(completion.tokenUsage),
        retrievalMethod,
        JSON.stringify(fullRouteMeta),
        inputSource === "voice" ? "voice" : "text",
        assistantOutputLang,
        resolvedOutputLang,
      ]
    );

    const finalConvRes = await query(
      `UPDATE conversations
       SET message_count = (
             SELECT COUNT(*)::int FROM messages
             WHERE user_id = $1::uuid AND conversation_id = $2::uuid
           ),
           last_message_at = NOW(),
           updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $1::uuid
       RETURNING *`,
      [req.userId, conversation.id]
    );

    return res.json({
      success: true,
      data: {
        conversation: mapConversation(finalConvRes.rows[0]),
        userMessage: mapMessage(userMessageRow),
        assistantMessage: mapMessage(asstRes.rows[0]),
        citations,
        retrievalMethod,
      },
    });
  }

  // 7. Streaming SSE mode (already started headers above)
  if (!clientClosed) {
    writeSSE(res, "status", { message: "Generating answer..." });
  }

  try {
    const completion = await streamChatCompletion({
      messages: llmMessages,
      model: activeModel,
      temperature,
      signal: abortController.signal,
      onDelta: (token) => {
        if (!clientClosed) {
          writeSSE(res, "token", { delta: token });
        }
      },
    });

    const finalContent =
      completion.content || (clientClosed ? "[Generation stopped]" : "I couldn't generate a response. Please try again.");

    const verification = verifyAnswerGroundingLight(
      finalContent,
      retrievedChunks,
      routeMeta.effectiveSource
    );
    const fullRouteMeta = { ...routeMeta, verification };

    const asstRes = await query(
      `INSERT INTO messages
         (user_id, conversation_id, role, content, mode, model, citations, token_usage, retrieval_method, route_meta, input_source, detected_language, output_language)
       VALUES ($1::uuid, $2::uuid, 'assistant', $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9::jsonb, $10, $11, $12)
       RETURNING *`,
      [
        req.userId,
        conversation.id,
        finalContent,
        effectiveMode,
        completion.model,
        JSON.stringify(citations),
        JSON.stringify(completion.tokenUsage),
        retrievalMethod,
        JSON.stringify(fullRouteMeta),
        inputSource === "voice" ? "voice" : "text",
        assistantOutputLang,
        resolvedOutputLang,
      ]
    );

    const finalConvRes = await query(
      `UPDATE conversations
       SET message_count = (
             SELECT COUNT(*)::int FROM messages
             WHERE user_id = $1::uuid AND conversation_id = $2::uuid
           ),
           last_message_at = NOW(),
           updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $1::uuid
       RETURNING *`,
      [req.userId, conversation.id]
    );

    if (!clientClosed) {
      writeSSE(res, "done", {
        conversation: mapConversation(finalConvRes.rows[0]),
        assistantMessage: mapMessage(asstRes.rows[0]),
        citations,
        routeMeta: fullRouteMeta,
        tokenUsage: completion.tokenUsage,
        model: completion.model,
      });
      res.end();
    }
  } catch (err) {
    if (err?.name === "AbortError" || clientClosed) {
      return;
    }
    writeSSE(res, "error", {
      code: err.code || "STREAM_ERROR",
      message: err.message || "An error occurred while streaming the response.",
    });
    res.end();
  }
});

const submitMessageFeedback = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "message ID");
  const { feedback } = req.body;
  const upd = await query(
    `UPDATE messages
     SET feedback = $1, updated_at = NOW()
     WHERE id = $2::uuid AND user_id = $3::uuid AND role = 'assistant'
     RETURNING *`,
    [feedback, req.params.id, req.userId]
  );
  if (upd.rows.length === 0) {
    throw ApiError.notFound("Message not found.");
  }
  res.json({
    success: true,
    data: { message: mapMessage(upd.rows[0]) },
  });
});

module.exports = {
  listConversations,
  createConversation,
  getConversation,
  updateConversation,
  deleteConversation,
  getConversationMessages,
  sendChatMessage,
  submitMessageFeedback,
};
