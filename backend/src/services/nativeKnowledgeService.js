const { query } = require("../config/db");

const DEFAULT_CHUNK_CHARS = 2400;
const DEFAULT_OVERLAP_CHARS = 360;

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || "").length / 4));
}

/**
 * Pure-JS chunker for Knowledge Base fallback when the Python AI service is offline
 * (e.g. single-service Render Free Tier). Also used to store instant searchable FTS chunks
 * immediately so knowledge is retrievable even before vector embedding completes.
 */
function chunkKnowledgeText(
  { title, description = "", content, category = "General Knowledge", tags = [] },
  chunkChars = DEFAULT_CHUNK_CHARS,
  overlapChars = DEFAULT_OVERLAP_CHARS
) {
  const headerLines = [`Title: ${String(title || "").trim()}`];
  if (category) headerLines.push(`Category: ${String(category).trim()}`);
  if (Array.isArray(tags) && tags.length > 0) headerLines.push(`Tags: ${tags.join(", ")}`);
  if (String(description || "").trim()) headerLines.push(`Summary: ${String(description).trim()}`);

  const fullText = `${headerLines.join("\n")}\n\n${String(content || "").trim()}`.trim();
  if (!fullText) return [];

  const chunks = [];
  let start = 0;
  let idx = 0;
  while (start < fullText.length) {
    let end = Math.min(fullText.length, start + chunkChars);
    if (end < fullText.length) {
      const breakPara = fullText.lastIndexOf("\n\n", end);
      const breakLine = fullText.lastIndexOf("\n", end);
      const breakSpace = fullText.lastIndexOf(" ", end);
      if (breakPara > start + chunkChars * 0.55) end = breakPara;
      else if (breakLine > start + chunkChars * 0.65) end = breakLine;
      else if (breakSpace > start + chunkChars * 0.7) end = breakSpace;
    }
    const slice = fullText.slice(start, end).trim();
    if (slice) {
      chunks.push({
        chunkIndex: idx++,
        text: slice,
        tokenCount: estimateTokens(slice),
      });
    }
    if (end >= fullText.length) break;
    start = Math.max(start + 1, end - overlapChars);
  }
  return chunks;
}

async function storeFallbackKnowledgeChunks({
  userId,
  knowledgeItemId,
  knowledgeBaseId,
  title,
  description,
  content,
  category,
  tags,
}) {
  const chunks = chunkKnowledgeText({ title, description, content, category, tags });
  await query(
    `DELETE FROM knowledge_chunks WHERE user_id = $1::uuid AND knowledge_item_id = $2::uuid`,
    [userId, knowledgeItemId]
  );

  if (chunks.length > 0) {
    const vals = [];
    const placeholders = chunks.map((ch, idx) => {
      vals.push(
        knowledgeItemId,
        knowledgeBaseId,
        userId,
        ch.chunkIndex,
        String(title || "").slice(0, 200),
        String(category || "General Knowledge").slice(0, 80),
        ch.text,
        ch.tokenCount,
        JSON.stringify({ tags: Array.isArray(tags) ? tags : [], sourceType: "knowledge_item", fallback: true })
      );
      const b = idx * 9;
      return `($${b + 1}::uuid, $${b + 2}::uuid, $${b + 3}::uuid, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, NULL, $${b + 9}::jsonb)`;
    });
    await query(
      `INSERT INTO knowledge_chunks
         (knowledge_item_id, knowledge_base_id, user_id, chunk_index, title, category,
          content, token_count, embedding, metadata)
       VALUES ${placeholders.join(", ")}`,
      vals
    );
  }

  await query(
    `UPDATE knowledge_items
     SET processing_status = 'completed',
         processing_error = NULL,
         chunk_count = $1,
         updated_at = NOW()
     WHERE id = $2::uuid AND user_id = $3::uuid`,
    [chunks.length, knowledgeItemId, userId]
  );

  return chunks.length;
}

async function retrieveKnowledgeFromNeonDB({
  userId,
  query: userQuery,
  knowledgeBaseIds = [],
  topK = 6,
}) {
  const cleanQuery = String(userQuery || "").trim();
  if (!cleanQuery) return { chunks: [], retrievalMethod: "neondb_kb_fts" };

  const kbFilter = Array.isArray(knowledgeBaseIds) && knowledgeBaseIds.length > 0;
  const ftsParams = kbFilter
    ? [cleanQuery, userId, knowledgeBaseIds, cleanQuery, topK * 2]
    : [cleanQuery, userId, cleanQuery, topK * 2];

  const ftsSql = kbFilter
    ? `SELECT c.id::text AS chunk_id, c.knowledge_item_id::text AS item_id, c.knowledge_base_id::text AS kb_id,
              c.chunk_index, c.title, c.category, c.content, i.source_reference, i.tags,
              ts_rank_cd(
                to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, '')),
                websearch_to_tsquery('english', $1)
              ) AS score
       FROM knowledge_chunks c
       JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = $2::uuid
       WHERE c.user_id = $2::uuid
         AND c.knowledge_base_id = ANY($3::uuid[])
         AND i.processing_status = 'completed'
         AND to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, ''))
             @@ websearch_to_tsquery('english', $4)
       ORDER BY score DESC
       LIMIT $5`
    : `SELECT c.id::text AS chunk_id, c.knowledge_item_id::text AS item_id, c.knowledge_base_id::text AS kb_id,
              c.chunk_index, c.title, c.category, c.content, i.source_reference, i.tags,
              ts_rank_cd(
                to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, '')),
                websearch_to_tsquery('english', $1)
              ) AS score
       FROM knowledge_chunks c
       JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = $2::uuid
       WHERE c.user_id = $2::uuid
         AND i.processing_status = 'completed'
         AND to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, ''))
             @@ websearch_to_tsquery('english', $3)
       ORDER BY score DESC
       LIMIT $4`;

  let rows = (await query(ftsSql, ftsParams)).rows;

  // Lightweight keyword ILIKE fallback if websearch_to_tsquery returns nothing (e.g. technical abbreviations like "C++", "n8n")
  if (rows.length === 0) {
    const terms = cleanQuery
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.replace(/[^a-z0-9_.+#-]/g, ""))
      .filter((t) => t.length >= 2 && !["the", "and", "for", "what", "this", "that", "from", "with", "explain", "tell", "about"].includes(t))
      .slice(0, 6);

    if (terms.length > 0) {
      const likes = terms.map((_, idx) => `(c.title ILIKE $${idx + (kbFilter ? 4 : 3)} OR c.content ILIKE $${idx + (kbFilter ? 4 : 3)} OR c.category ILIKE $${idx + (kbFilter ? 4 : 3)})`).join(" OR ");
      const likeParams = kbFilter
        ? [userId, knowledgeBaseIds, topK, ...terms.map((t) => `%${t}%`)]
        : [userId, topK, ...terms.map((t) => `%${t}%`)];
      const likeSql = kbFilter
        ? `SELECT c.id::text AS chunk_id, c.knowledge_item_id::text AS item_id, c.knowledge_base_id::text AS kb_id,
                  c.chunk_index, c.title, c.category, c.content, i.source_reference, i.tags, 0.35 AS score
           FROM knowledge_chunks c
           JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = $1::uuid
           WHERE c.user_id = $1::uuid
             AND c.knowledge_base_id = ANY($2::uuid[])
             AND i.processing_status = 'completed'
             AND (${likes})
           ORDER BY i.updated_at DESC
           LIMIT $3`
        : `SELECT c.id::text AS chunk_id, c.knowledge_item_id::text AS item_id, c.knowledge_base_id::text AS kb_id,
                  c.chunk_index, c.title, c.category, c.content, i.source_reference, i.tags, 0.35 AS score
           FROM knowledge_chunks c
           JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = $1::uuid
           WHERE c.user_id = $1::uuid
             AND i.processing_status = 'completed'
             AND (${likes})
           ORDER BY i.updated_at DESC
           LIMIT $2`;
      rows = (await query(likeSql, likeParams)).rows;
    }
  }

  const chunks = rows.slice(0, topK).map((r) => ({
    sourceType: "knowledge",
    chunkId: r.chunk_id,
    knowledgeItemId: r.item_id,
    knowledgeBaseId: r.kb_id,
    title: r.title || "Knowledge Item",
    category: r.category || "General Knowledge",
    tags: Array.isArray(r.tags) ? r.tags : [],
    sourceReference: r.source_reference || null,
    chunkIndex: Number(r.chunk_index || 0),
    text: r.content || "",
    score: Math.min(1, Number(r.score || 0.35)),
  }));

  return { chunks, retrievalMethod: "neondb_kb_fts" };
}

async function resolveLinkedDocumentIds(userId, knowledgeBaseIds = []) {
  const hasFilter = Array.isArray(knowledgeBaseIds) && knowledgeBaseIds.length > 0;
  const res = hasFilter
    ? await query(
        `SELECT DISTINCT d.id::text AS id
         FROM knowledge_base_documents kbd
         JOIN knowledge_bases kb ON kb.id = kbd.knowledge_base_id AND kb.owner_id = $1::uuid
         JOIN documents d ON d.id = kbd.document_id AND d.user_id = $1::uuid
         WHERE kbd.knowledge_base_id = ANY($2::uuid[])
           AND d.processing_status = 'completed'`,
        [userId, knowledgeBaseIds]
      )
    : await query(
        `SELECT DISTINCT d.id::text AS id
         FROM knowledge_base_documents kbd
         JOIN knowledge_bases kb ON kb.id = kbd.knowledge_base_id AND kb.owner_id = $1::uuid
         JOIN documents d ON d.id = kbd.document_id AND d.user_id = $1::uuid
         WHERE d.processing_status = 'completed'`,
        [userId]
      );
  return res.rows.map((r) => r.id);
}

async function ensureDefaultKnowledgeBase(userId) {
  const existing = await query(
    `SELECT * FROM knowledge_bases WHERE owner_id = $1::uuid AND is_default = TRUE LIMIT 1`,
    [userId]
  );
  if (existing.rows.length > 0) return existing.rows[0];

  const anyKb = await query(
    `SELECT * FROM knowledge_bases WHERE owner_id = $1::uuid ORDER BY created_at ASC LIMIT 1`,
    [userId]
  );
  if (anyKb.rows.length > 0) return anyKb.rows[0];

  const inserted = await query(
    `INSERT INTO knowledge_bases (owner_id, name, description, visibility, is_default)
     VALUES ($1::uuid, 'My Knowledge Base', 'Personal persistent notes, FAQs, and saved documents.', 'private', TRUE)
     ON CONFLICT (owner_id, LOWER(name)) DO UPDATE SET updated_at = NOW()
     RETURNING *`,
    [userId]
  );
  return inserted.rows[0];
}

module.exports = {
  chunkKnowledgeText,
  storeFallbackKnowledgeChunks,
  retrieveKnowledgeFromNeonDB,
  resolveLinkedDocumentIds,
  ensureDefaultKnowledgeBase,
};
