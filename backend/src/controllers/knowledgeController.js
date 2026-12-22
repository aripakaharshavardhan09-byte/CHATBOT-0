const crypto = require("crypto");
const { query } = require("../config/db");
const { env } = require("../config/env");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const { uuidRegex } = require("../utils/validators");
const { mapKnowledgeBase, mapKnowledgeItem, mapDocument } = require("../utils/mappers");
const { ingestKnowledgeViaAi } = require("../services/aiServiceClient");
const {
  storeFallbackKnowledgeChunks,
  ensureDefaultKnowledgeBase,
} = require("../services/nativeKnowledgeService");

function assertValidUUID(id, label = "ID") {
  if (!uuidRegex.test(String(id || ""))) {
    throw ApiError.badRequest(`Invalid ${label}.`);
  }
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) {
    return [...new Set(tags.map((t) => String(t || "").trim()).filter(Boolean))].slice(0, 20);
  }
  if (typeof tags === "string") {
    return [...new Set(tags.split(",").map((t) => t.trim()).filter(Boolean))].slice(0, 20);
  }
  return [];
}

function computeContentHash(title, content) {
  return crypto
    .createHash("sha256")
    .update(`${String(title || "").trim().toLowerCase()}\n${String(content || "").trim()}`)
    .digest("hex");
}

function shouldSkipLocalAiService() {
  return (
    (process.env.RENDER === "true" || env.isProd) &&
    (!env.aiServiceUrl || /localhost|127\.0\.0\.1/i.test(env.aiServiceUrl))
  );
}

async function processKnowledgeItem(userId, item) {
  if (!shouldSkipLocalAiService()) {
    try {
      const res = await ingestKnowledgeViaAi({
        userId,
        knowledgeItemId: item.id,
        knowledgeBaseId: item.knowledge_base_id,
        title: item.title,
        description: item.description || "",
        content: item.content,
        category: item.category || "General Knowledge",
        tags: Array.isArray(item.tags) ? item.tags : [],
      });
      return { method: "pgvector", chunkCount: res.chunkCount || 0 };
    } catch (err) {
      console.warn(`[KB] AI service embedding unavailable (${err.message}); falling back to NeonDB FTS.`);
    }
  }

  const chunkCount = await storeFallbackKnowledgeChunks({
    userId,
    knowledgeItemId: item.id,
    knowledgeBaseId: item.knowledge_base_id,
    title: item.title,
    description: item.description || "",
    content: item.content,
    category: item.category || "General Knowledge",
    tags: Array.isArray(item.tags) ? item.tags : [],
  });
  return { method: "fts_fallback", chunkCount };
}

// ============================================================================
// Knowledge Bases (Collections)
// ============================================================================

const listKnowledgeBases = asyncHandler(async (req, res) => {
  await ensureDefaultKnowledgeBase(req.userId);
  const result = await query(
    `SELECT kb.*,
            (SELECT COUNT(*)::int FROM knowledge_items ki WHERE ki.knowledge_base_id = kb.id AND ki.user_id = $1::uuid) AS item_count,
            (SELECT COUNT(*)::int FROM knowledge_base_documents kbd
             JOIN documents d ON d.id = kbd.document_id AND d.user_id = $1::uuid
             WHERE kbd.knowledge_base_id = kb.id) AS document_count
     FROM knowledge_bases kb
     WHERE kb.owner_id = $1::uuid
     ORDER BY kb.is_default DESC, kb.created_at ASC`,
    [req.userId]
  );

  res.json({
    success: true,
    data: { knowledgeBases: result.rows.map(mapKnowledgeBase) },
  });
});

const createKnowledgeBase = asyncHandler(async (req, res) => {
  const { name, description = "", visibility = "private" } = req.body;
  const dup = await query(
    `SELECT id FROM knowledge_bases WHERE owner_id = $1::uuid AND LOWER(name) = LOWER($2) LIMIT 1`,
    [req.userId, name]
  );
  if (dup.rows.length > 0) {
    throw ApiError.conflict("A knowledge base with that name already exists.");
  }
  const inserted = await query(
    `INSERT INTO knowledge_bases (owner_id, name, description, visibility)
     VALUES ($1::uuid, $2, $3, $4)
     RETURNING *, 0 AS item_count, 0 AS document_count`,
    [req.userId, name, description, visibility]
  );
  res.status(201).json({
    success: true,
    data: { knowledgeBase: mapKnowledgeBase(inserted.rows[0]) },
  });
});

const updateKnowledgeBase = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge base ID");
  const existing = await query(
    `SELECT * FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (existing.rows.length === 0) throw ApiError.notFound("Knowledge base not found.");
  const kb = existing.rows[0];
  const upd = await query(
    `UPDATE knowledge_bases
     SET name = $1, description = $2, visibility = $3, updated_at = NOW()
     WHERE id = $4::uuid AND owner_id = $5::uuid
     RETURNING *`,
    [
      req.body.name ?? kb.name,
      req.body.description ?? kb.description,
      req.body.visibility ?? kb.visibility,
      kb.id,
      req.userId,
    ]
  );
  res.json({
    success: true,
    data: { knowledgeBase: mapKnowledgeBase(upd.rows[0]) },
  });
});

const deleteKnowledgeBase = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge base ID");
  const kbRes = await query(
    `SELECT * FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (kbRes.rows.length === 0) throw ApiError.notFound("Knowledge base not found.");
  if (kbRes.rows[0].is_default) {
    throw ApiError.badRequest("The default Knowledge Base cannot be deleted.");
  }
  await query(`DELETE FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`, [
    req.params.id,
    req.userId,
  ]);
  res.json({ success: true, message: "Knowledge base deleted successfully." });
});

// ============================================================================
// Document <-> Knowledge Base Associations (ZERO chunk/embedding duplication!)
// ============================================================================

const listKBDocuments = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge base ID");
  const kbRes = await query(
    `SELECT id FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (kbRes.rows.length === 0) throw ApiError.notFound("Knowledge base not found.");

  const docsRes = await query(
    `SELECT d.*, kbd.created_at AS linked_at
     FROM knowledge_base_documents kbd
     JOIN documents d ON d.id = kbd.document_id AND d.user_id = $1::uuid
     WHERE kbd.knowledge_base_id = $2::uuid
     ORDER BY kbd.created_at DESC`,
    [req.userId, req.params.id]
  );
  res.json({
    success: true,
    data: { documents: docsRes.rows.map(mapDocument) },
  });
});

const linkDocumentToKB = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge base ID");
  const { documentId } = req.body;
  assertValidUUID(documentId, "document ID");

  const [kbRes, docRes] = await Promise.all([
    query(`SELECT id FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`, [
      req.params.id,
      req.userId,
    ]),
    query(`SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`, [
      documentId,
      req.userId,
    ]),
  ]);

  if (kbRes.rows.length === 0) throw ApiError.notFound("Knowledge base not found.");
  if (docRes.rows.length === 0) throw ApiError.forbidden("Document not found or does not belong to you.");

  await query(
    `INSERT INTO knowledge_base_documents (knowledge_base_id, document_id, added_by)
     VALUES ($1::uuid, $2::uuid, $3::uuid)
     ON CONFLICT (knowledge_base_id, document_id) DO NOTHING`,
    [req.params.id, documentId, req.userId]
  );

  await query(
    `UPDATE documents SET availability_scope = 'knowledge_base', updated_at = NOW()
     WHERE id = $1::uuid AND user_id = $2::uuid AND availability_scope = 'current_chat'`,
    [documentId, req.userId]
  );

  res.status(201).json({
    success: true,
    message: "Document linked to Knowledge Base (reusing existing chunks & embeddings).",
  });
});

const unlinkDocumentFromKB = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge base ID");
  assertValidUUID(req.params.documentId, "document ID");
  const kbRes = await query(
    `SELECT id FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (kbRes.rows.length === 0) throw ApiError.notFound("Knowledge base not found.");

  await query(
    `DELETE FROM knowledge_base_documents
     WHERE knowledge_base_id = $1::uuid AND document_id = $2::uuid AND added_by = $3::uuid`,
    [req.params.id, req.params.documentId, req.userId]
  );

  res.json({ success: true, message: "Document removed from Knowledge Base." });
});

// ============================================================================
// Knowledge Items (Manual, Notes, FAQs, Q&A, CSV, JSON, Markdown)
// ============================================================================

const listKnowledgeItems = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 40));
  const offset = (page - 1) * limit;
  const search = String(req.query.search || "").trim();
  const category = String(req.query.category || "").trim();
  const kbId = String(req.query.knowledgeBaseId || "").trim();

  const conditions = ["ki.user_id = $1::uuid"];
  const params = [req.userId];
  let idx = 2;

  if (kbId) {
    assertValidUUID(kbId, "knowledge base ID");
    conditions.push(`ki.knowledge_base_id = $${idx}::uuid`);
    params.push(kbId);
    idx++;
  }
  if (category && category !== "all") {
    conditions.push(`LOWER(ki.category) = LOWER($${idx})`);
    params.push(category);
    idx++;
  }
  if (search) {
    conditions.push(`(ki.title ILIKE $${idx} OR ki.description ILIKE $${idx} OR ki.content ILIKE $${idx} OR $${idx + 1} = ANY(ki.tags))`);
    params.push(`%${search}%`, search);
    idx += 2;
  }

  const whereClause = conditions.join(" AND ");
  const [rowsRes, countRes, catRes] = await Promise.all([
    query(
      `SELECT ki.*, kb.name AS knowledge_base_name
       FROM knowledge_items ki
       LEFT JOIN knowledge_bases kb ON kb.id = ki.knowledge_base_id
       WHERE ${whereClause}
       ORDER BY ki.updated_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    ),
    query(`SELECT COUNT(*)::int AS total FROM knowledge_items ki WHERE ${whereClause}`, params),
    query(
      `SELECT DISTINCT category FROM knowledge_items WHERE user_id = $1::uuid ORDER BY category ASC`,
      [req.userId]
    ),
  ]);

  res.json({
    success: true,
    data: {
      items: rowsRes.rows.map(mapKnowledgeItem),
      categories: catRes.rows.map((r) => r.category),
      pagination: {
        page,
        limit,
        total: countRes.rows[0]?.total || 0,
        totalPages: Math.ceil((countRes.rows[0]?.total || 0) / limit) || 1,
      },
    },
  });
});

const getKnowledgeItem = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge item ID");
  const itemRes = await query(
    `SELECT ki.*, kb.name AS knowledge_base_name
     FROM knowledge_items ki
     LEFT JOIN knowledge_bases kb ON kb.id = ki.knowledge_base_id
     WHERE ki.id = $1::uuid AND ki.user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (itemRes.rows.length === 0) throw ApiError.notFound("Knowledge item not found.");

  const chunksRes = await query(
    `SELECT id, chunk_index AS "chunkIndex", content, token_count AS "tokenCount",
            (embedding IS NOT NULL) AS "hasEmbedding"
     FROM knowledge_chunks
     WHERE knowledge_item_id = $1::uuid AND user_id = $2::uuid
     ORDER BY chunk_index ASC`,
    [req.params.id, req.userId]
  );

  res.json({
    success: true,
    data: {
      item: mapKnowledgeItem(itemRes.rows[0]),
      chunks: chunksRes.rows,
    },
  });
});

const createKnowledgeItem = asyncHandler(async (req, res) => {
  const {
    title,
    description = "",
    content,
    category = "General Knowledge",
    tags = [],
    sourceType = "manual",
    sourceReference = null,
  } = req.body;

  let kbId = req.body.knowledgeBaseId;
  if (kbId) {
    assertValidUUID(kbId, "knowledge base ID");
    const check = await query(
      `SELECT id FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
      [kbId, req.userId]
    );
    if (check.rows.length === 0) throw ApiError.forbidden("Knowledge base not found or access denied.");
  } else {
    const defKb = await ensureDefaultKnowledgeBase(req.userId);
    kbId = defKb.id;
  }

  const normalizedTags = normalizeTags(tags);
  if (sourceType === "note" && content.trim().length > 1000) {
    throw ApiError.badRequest("Notes content cannot exceed 1,000 characters.");
  }
  const hash = computeContentHash(title, content);

  const dup = await query(
    `SELECT id, title FROM knowledge_items WHERE user_id = $1::uuid AND knowledge_base_id = $2::uuid AND content_hash = $3 LIMIT 1`,
    [req.userId, kbId, hash]
  );
  if (dup.rows.length > 0) {
    throw ApiError.conflict(`Duplicate knowledge entry: "${dup.rows[0].title}" already exists in this Knowledge Base.`);
  }

  const inserted = await query(
    `INSERT INTO knowledge_items
       (user_id, knowledge_base_id, title, description, content, content_hash,
        category, tags, source_type, source_reference, processing_status)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::text[], $9, $10, 'generating_embeddings')
     RETURNING *`,
    [
      req.userId,
      kbId,
      title.trim(),
      description.trim(),
      content.trim(),
      hash,
      (category || "General Knowledge").trim(),
      normalizedTags,
      sourceType,
      sourceReference,
    ]
  );

  const item = inserted.rows[0];
  try {
    await processKnowledgeItem(req.userId, item);
  } catch (err) {
    await query(
      `UPDATE knowledge_items SET processing_status = 'failed', processing_error = $1, updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $3::uuid`,
      [err.message, item.id, req.userId]
    );
    throw new ApiError(500, `Knowledge saved but indexing failed: ${err.message}`, "KB_INDEX_FAILED");
  }

  const refreshed = await query(
    `SELECT ki.*, kb.name AS knowledge_base_name
     FROM knowledge_items ki
     LEFT JOIN knowledge_bases kb ON kb.id = ki.knowledge_base_id
     WHERE ki.id = $1::uuid AND ki.user_id = $2::uuid`,
    [item.id, req.userId]
  );

  res.status(201).json({
    success: true,
    data: { item: mapKnowledgeItem(refreshed.rows[0]) },
  });
});

function parseCsvRows(text) {
  const lines = String(text || "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const parseLine = (line) => {
    const out = [];
    let cur = "";
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"' && inQuote) {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuote = !inQuote;
      } else if (ch === "," && !inQuote) {
        out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = parseLine(lines[0]).map((h) => h.toLowerCase());
  return lines.slice(1).map((line) => {
    const cols = parseLine(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] || "";
    });
    return {
      title: obj.title || obj.question || obj.name || "Imported Entry",
      content: obj.content || obj.answer || obj.text || obj.body || "",
      description: obj.description || obj.summary || "",
      category: obj.category || "General Knowledge",
      tags: normalizeTags(obj.tags || ""),
    };
  }).filter((r) => r.content.trim().length > 0);
}

const importKnowledgeItems = asyncHandler(async (req, res) => {
  const { format, rawContent, category = "General Knowledge", tags = [] } = req.body;
  let kbId = req.body.knowledgeBaseId;
  if (kbId) {
    assertValidUUID(kbId, "knowledge base ID");
    const check = await query(
      `SELECT id FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
      [kbId, req.userId]
    );
    if (check.rows.length === 0) throw ApiError.forbidden("Knowledge base not found or access denied.");
  } else {
    kbId = (await ensureDefaultKnowledgeBase(req.userId)).id;
  }

  let parsedEntries = [];
  if (format === "json") {
    let data;
    try {
      data = JSON.parse(rawContent);
    } catch {
      throw ApiError.badRequest("Invalid JSON format.");
    }
    const list = Array.isArray(data) ? data : [data];
    parsedEntries = list
      .map((obj) => ({
        title: String(obj.title || obj.question || obj.name || "Imported Entry").slice(0, 200),
        content: String(obj.content || obj.answer || obj.text || JSON.stringify(obj)).trim(),
        description: String(obj.description || obj.summary || "").slice(0, 2000),
        category: String(obj.category || category).slice(0, 80),
        tags: normalizeTags([...(Array.isArray(obj.tags) ? obj.tags : normalizeTags(obj.tags)), ...normalizeTags(tags)]),
      }))
      .filter((e) => e.content.length > 0);
  } else if (format === "csv") {
    parsedEntries = parseCsvRows(rawContent).map((e) => ({
      ...e,
      category: e.category || category,
      tags: normalizeTags([...e.tags, ...normalizeTags(tags)]),
    }));
  } else {
    // Markdown / plain text — split on top-level "# " headings when multiple exist
    const blocks = String(rawContent || "").split(/\n(?=##?\s+)/).map((b) => b.trim()).filter(Boolean);
    parsedEntries = blocks.map((block, idx) => {
      const headingMatch = block.match(/^##?\s+(.+)$/m);
      return {
        title: headingMatch ? headingMatch[1].trim().slice(0, 200) : `Imported Note ${idx + 1}`,
        content: block,
        description: "",
        category,
        tags: normalizeTags(tags),
      };
    });
  }

  if (parsedEntries.length === 0) {
    throw ApiError.badRequest("No valid knowledge entries found to import.");
  }

  const created = [];
  const skipped = [];
  for (const entry of parsedEntries.slice(0, 50)) {
    const hash = computeContentHash(entry.title, entry.content);
    const dup = await query(
      `SELECT id FROM knowledge_items WHERE user_id = $1::uuid AND knowledge_base_id = $2::uuid AND content_hash = $3 LIMIT 1`,
      [req.userId, kbId, hash]
    );
    if (dup.rows.length > 0) {
      skipped.push(entry.title);
      continue;
    }
    const ins = await query(
      `INSERT INTO knowledge_items
         (user_id, knowledge_base_id, title, description, content, content_hash,
          category, tags, source_type, processing_status)
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::text[], $9, 'generating_embeddings')
       RETURNING *`,
      [
        req.userId,
        kbId,
        entry.title,
        entry.description || "",
        entry.content,
        hash,
        entry.category || category,
        entry.tags,
        format,
      ]
    );
    const row = ins.rows[0];
    try {
      await processKnowledgeItem(req.userId, row);
      const ref = await query(`SELECT * FROM knowledge_items WHERE id = $1::uuid`, [row.id]);
      created.push(mapKnowledgeItem(ref.rows[0]));
    } catch (err) {
      await query(
        `UPDATE knowledge_items SET processing_status = 'failed', processing_error = $1 WHERE id = $2::uuid`,
        [err.message, row.id]
      );
      skipped.push(`${entry.title} (failed: ${err.message})`);
    }
  }

  res.status(201).json({
    success: true,
    data: { items: created, skipped, importedCount: created.length },
  });
});

const updateKnowledgeItem = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge item ID");
  const existingRes = await query(
    `SELECT * FROM knowledge_items WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (existingRes.rows.length === 0) throw ApiError.notFound("Knowledge item not found.");
  const existing = existingRes.rows[0];

  const nextTitle = req.body.title !== undefined ? req.body.title.trim() : existing.title;
  const nextDesc = req.body.description !== undefined ? req.body.description.trim() : existing.description;
  const nextContent = req.body.content !== undefined ? req.body.content.trim() : existing.content;
  const nextCategory = req.body.category !== undefined ? req.body.category.trim() : existing.category;
  const nextTags = req.body.tags !== undefined ? normalizeTags(req.body.tags) : existing.tags;
  const nextSourceRef = req.body.sourceReference !== undefined ? req.body.sourceReference : existing.source_reference;
  if (existing.source_type === "note" && nextContent.length > 1000) {
    throw ApiError.badRequest("Notes content cannot exceed 1,000 characters.");
  }
  const nextHash = computeContentHash(nextTitle, nextContent);

  const upd = await query(
    `UPDATE knowledge_items
     SET title = $1, description = $2, content = $3, content_hash = $4,
         category = $5, tags = $6::text[], source_reference = $7,
         processing_status = 'generating_embeddings', updated_at = NOW()
     WHERE id = $8::uuid AND user_id = $9::uuid
     RETURNING *`,
    [nextTitle, nextDesc, nextContent, nextHash, nextCategory, nextTags, nextSourceRef, existing.id, req.userId]
  );

  // Re-chunk & re-embed updated knowledge (invalidates old chunks/embeddings atomically)
  await processKnowledgeItem(req.userId, upd.rows[0]);

  const refreshed = await query(
    `SELECT ki.*, kb.name AS knowledge_base_name
     FROM knowledge_items ki
     LEFT JOIN knowledge_bases kb ON kb.id = ki.knowledge_base_id
     WHERE ki.id = $1::uuid AND ki.user_id = $2::uuid`,
    [existing.id, req.userId]
  );

  res.json({
    success: true,
    data: { item: mapKnowledgeItem(refreshed.rows[0]) },
  });
});

const reprocessKnowledgeItem = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge item ID");
  const existingRes = await query(
    `SELECT * FROM knowledge_items WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (existingRes.rows.length === 0) throw ApiError.notFound("Knowledge item not found.");

  await processKnowledgeItem(req.userId, existingRes.rows[0]);
  const refreshed = await query(
    `SELECT ki.*, kb.name AS knowledge_base_name
     FROM knowledge_items ki
     LEFT JOIN knowledge_bases kb ON kb.id = ki.knowledge_base_id
     WHERE ki.id = $1::uuid AND ki.user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  res.json({
    success: true,
    data: { item: mapKnowledgeItem(refreshed.rows[0]) },
  });
});

const deleteKnowledgeItem = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id, "knowledge item ID");
  // ON DELETE CASCADE deletes all associated knowledge_chunks & embeddings cleanly
  const deleted = await query(
    `DELETE FROM knowledge_items WHERE id = $1::uuid AND user_id = $2::uuid RETURNING id`,
    [req.params.id, req.userId]
  );
  if (deleted.rows.length === 0) throw ApiError.notFound("Knowledge item not found.");
  res.json({ success: true, message: "Knowledge item and its embeddings deleted." });
});

module.exports = {
  listKnowledgeBases,
  createKnowledgeBase,
  updateKnowledgeBase,
  deleteKnowledgeBase,
  listKBDocuments,
  linkDocumentToKB,
  unlinkDocumentFromKB,
  listKnowledgeItems,
  getKnowledgeItem,
  createKnowledgeItem,
  importKnowledgeItems,
  updateKnowledgeItem,
  reprocessKnowledgeItem,
  deleteKnowledgeItem,
};
