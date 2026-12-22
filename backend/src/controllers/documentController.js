const fs = require("fs");
const { query } = require("../config/db");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const { env } = require("../config/env");
const { mapDocument } = require("../utils/mappers");
const { uuidRegex } = require("../utils/validators");
const {
  detectFileTypeFromExtension,
  sanitizeOriginalFileName,
  validateFileMagicBytes,
  computeFileHash,
} = require("../utils/fileValidation");
const {
  storeUploadedFile,
  openFileReadStream,
  deleteStoredFile,
} = require("../services/storageService");
const { dispatchDocumentProcessing } = require("../services/documentProcessor");
const { getJobStatus } = require("../services/aiServiceClient");
const { ensureDefaultKnowledgeBase } = require("../services/nativeKnowledgeService");

function assertValidUUID(id, label = "document ID") {
  if (!uuidRegex.test(String(id || ""))) {
    throw ApiError.badRequest(`Invalid ${label}.`);
  }
}

const uploadDocuments = asyncHandler(async (req, res) => {
  const files = req.files || (req.file ? [req.file] : []);
  if (!files.length) {
    throw ApiError.badRequest("Please attach at least one PDF or DOCX file.");
  }

  const rawScope = String(req.body?.availabilityScope || "current_chat").toLowerCase();
  const availabilityScope = ["current_chat", "knowledge_base", "workspace"].includes(rawScope)
    ? rawScope
    : "current_chat";
  const requestedKbId = String(req.body?.knowledgeBaseId || "").trim();
  let targetKbId = null;

  if (availabilityScope === "knowledge_base" || requestedKbId) {
    if (requestedKbId && uuidRegex.test(requestedKbId)) {
      const kbCheck = await query(
        `SELECT id FROM knowledge_bases WHERE id = $1::uuid AND owner_id = $2::uuid`,
        [requestedKbId, req.userId]
      );
      if (kbCheck.rows.length > 0) targetKbId = kbCheck.rows[0].id;
    }
    if (!targetKbId) {
      targetKbId = (await ensureDefaultKnowledgeBase(req.userId)).id;
    }
  }

  const results = [];
  const duplicates = [];
  const rejected = [];

  for (const file of files) {
    const safeName = sanitizeOriginalFileName(file.originalname);
    const fileType = detectFileTypeFromExtension(safeName);

    try {
      if (!fileType) {
        await fs.promises.unlink(file.path).catch(() => {});
        rejected.push({ fileName: safeName, reason: "Unsupported file type." });
        continue;
      }

      const magic = await validateFileMagicBytes(file.path, fileType);
      if (!magic.valid) {
        await fs.promises.unlink(file.path).catch(() => {});
        rejected.push({ fileName: safeName, reason: magic.reason });
        continue;
      }

      const fileHash = await computeFileHash(file.path);
      const dupRes = await query(
        `SELECT * FROM documents WHERE user_id = $1::uuid AND file_hash = $2 LIMIT 1`,
        [req.userId, fileHash]
      );
      if (dupRes.rows.length > 0) {
        await fs.promises.unlink(file.path).catch(() => {});
        const existingDoc = dupRes.rows[0];
        if (existingDoc.processing_status === "failed") {
          // Re-dispatch previously failed document automatically so re-uploading recovers cleanly
          try {
            await dispatchDocumentProcessing(existingDoc, { forceOcr: false });
          } catch (dispatchErr) {
            console.warn(`[DOC] Retry dispatch failed for ${existingDoc.id}: ${dispatchErr.message}`);
          }
          const refreshed = await query(
            `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
            [existingDoc.id, req.userId]
          );
          results.push(mapDocument(refreshed.rows[0] || existingDoc));
          continue;
        }
        // If duplicate document is saved to a Knowledge Base, reuse existing chunks & embeddings!
        if (targetKbId) {
          await query(
            `INSERT INTO knowledge_base_documents (knowledge_base_id, document_id, added_by)
             VALUES ($1::uuid, $2::uuid, $3::uuid)
             ON CONFLICT (knowledge_base_id, document_id) DO NOTHING`,
            [targetKbId, existingDoc.id, req.userId]
          );
          await query(
            `UPDATE documents SET availability_scope = 'knowledge_base', updated_at = NOW()
             WHERE id = $1::uuid AND user_id = $2::uuid AND availability_scope = 'current_chat'`,
            [existingDoc.id, req.userId]
          );
        }
        duplicates.push({
          fileName: safeName,
          linkedToKnowledgeBase: Boolean(targetKbId),
          existingDocument: mapDocument(existingDoc),
        });
        continue;
      }

      const crypto = require("crypto");
      const docId = crypto.randomUUID();
      const key = `${req.userId}/${crypto.randomUUID()}.${fileType}`;

      const inserted = await query(
        `INSERT INTO documents
           (id, user_id, original_file_name, file_type, mime_type, file_size, file_hash,
            storage_driver, storage_key, availability_scope, processing_status, processing_progress, processing_message)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'postgres', $8, $9, 'queued', 2, 'Saving file to database...')
         RETURNING *`,
        [docId, req.userId, safeName, fileType, file.mimetype || "", file.size, fileHash, key, availabilityScope]
      );
      const doc = inserted.rows[0];

      // Automatically link to Knowledge Base WITHOUT duplicating chunks or embeddings!
      if (targetKbId) {
        await query(
          `INSERT INTO knowledge_base_documents (knowledge_base_id, document_id, added_by)
           VALUES ($1::uuid, $2::uuid, $3::uuid)
           ON CONFLICT (knowledge_base_id, document_id) DO NOTHING`,
          [targetKbId, doc.id, req.userId]
        );
      }

      await storeUploadedFile({
        tempFilePath: file.path,
        userId: req.userId,
        fileType,
        documentId: doc.id,
        mimeType: file.mimetype || "",
        storageKey: key,
      });

      try {
        await dispatchDocumentProcessing(doc);
      } catch (dispatchErr) {
        console.warn(`[DOC] Processing dispatch failed for ${doc.id}: ${dispatchErr.message}`);
      }

      const refreshed = await query(
        `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
        [doc.id, req.userId]
      );
      results.push(mapDocument(refreshed.rows[0] || doc));
    } catch (err) {
      await fs.promises.unlink(file.path).catch(() => {});
      rejected.push({ fileName: safeName, reason: err.message || "Upload failed." });
    }
  }

  res.status(results.length > 0 ? 201 : duplicates.length > 0 ? 200 : 400).json({
    success: results.length > 0 || duplicates.length > 0,
    data: {
      documents: results,
      duplicates,
      rejected,
    },
  });
});

const listDocuments = asyncHandler(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
  const search = String(req.query.search || "").trim();
  const status = String(req.query.status || "").trim();
  const offset = (page - 1) * limit;

  const conditions = ["user_id = $1::uuid"];
  const params = [req.userId];
  let idx = 2;

  if (search) {
    conditions.push(`original_file_name ILIKE $${idx}`);
    params.push(`%${search}%`);
    idx += 1;
  }
  if (status && status !== "all") {
    conditions.push(`processing_status = $${idx}`);
    params.push(status);
    idx += 1;
  }

  const whereClause = conditions.join(" AND ");

  const [docsRes, countRes] = await Promise.all([
    query(
      `SELECT * FROM documents
       WHERE ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset]
    ),
    query(`SELECT COUNT(*)::int AS total FROM documents WHERE ${whereClause}`, params),
  ]);

  const total = countRes.rows[0]?.total || 0;
  res.json({
    success: true,
    data: {
      documents: docsRes.rows.map(mapDocument),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    },
  });
});

const getDocument = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const result = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (result.rows.length === 0) {
    throw ApiError.notFound("Document not found.");
  }
  res.json({
    success: true,
    data: { document: mapDocument(result.rows[0]) },
  });
});

const getDocumentStatus = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const result = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (result.rows.length === 0) {
    throw ApiError.notFound("Document not found.");
  }
  let doc = result.rows[0];

  if (doc.ai_job_id && !["completed", "failed"].includes(doc.processing_status)) {
    try {
      const liveJob = await getJobStatus(doc.ai_job_id);
      if (liveJob) {
        const rep = liveJob.extractionReport || doc.extraction_report;
        const upd = await query(
          `UPDATE documents
           SET processing_status = $1,
               processing_progress = $2,
               processing_message = $3,
               total_pages = COALESCE($4, total_pages),
               extracted_pages = COALESCE($5, extracted_pages),
               failed_pages = COALESCE($6::jsonb, failed_pages),
               total_words = COALESCE($7, total_words),
               total_characters = COALESCE($8, total_characters),
               extraction_report = COALESCE($9::jsonb, extraction_report),
               chunk_count = COALESCE($10, chunk_count),
               processing_error = COALESCE($11, processing_error),
               updated_at = NOW()
           WHERE id = $12::uuid AND user_id = $13::uuid
           RETURNING *`,
          [
            liveJob.status || doc.processing_status,
            liveJob.progress ?? doc.processing_progress,
            liveJob.message || doc.processing_message,
            rep?.totalPages ?? null,
            rep?.extractedPages ?? null,
            rep?.failedPages ? JSON.stringify(rep.failedPages) : null,
            rep?.totalWords ?? null,
            rep?.totalCharacters ?? null,
            rep ? JSON.stringify(rep) : null,
            liveJob.chunkCount || null,
            liveJob.error || null,
            doc.id,
            req.userId,
          ]
        );
        doc = upd.rows[0] || doc;
      }
    } catch {
      // Keep last known DB state
    }
  }

  const mapped = mapDocument(doc);
  res.json({
    success: true,
    data: {
      id: mapped.id,
      processingStatus: mapped.processingStatus,
      processingProgress: mapped.processingProgress,
      processingMessage: mapped.processingMessage,
      processingError: mapped.processingError,
      totalPages: mapped.totalPages,
      extractedPages: mapped.extractedPages,
      failedPages: mapped.failedPages,
      totalWords: mapped.totalWords,
      totalCharacters: mapped.totalCharacters,
      chunkCount: mapped.chunkCount,
      extractionReport: mapped.extractionReport,
    },
  });
});

const getDocumentPages = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const docRes = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (docRes.rows.length === 0) {
    throw ApiError.notFound("Document not found.");
  }
  const doc = docRes.rows[0];
  const pageNumber = parseInt(req.query.page, 10);

  if (Number.isFinite(pageNumber) && pageNumber >= 1) {
    const pageRes = await query(
      `SELECT page_number AS "pageNumber",
              text,
              char_count AS "charCount",
              word_count AS "wordCount",
              section_heading AS "sectionHeading",
              method,
              is_blank AS "isBlank",
              ocr_required AS "ocrRequired",
              ocr_succeeded AS "ocrSucceeded",
              has_tables AS "hasTables",
              error
       FROM document_pages
       WHERE user_id = $1::uuid AND document_id = $2::uuid AND page_number = $3`,
      [req.userId, doc.id, pageNumber]
    );
    return res.json({
      success: true,
      data: {
        document: mapDocument(doc),
        page: pageRes.rows[0] || null,
      },
    });
  }

  const pagesRes = await query(
    `SELECT page_number AS "pageNumber",
            text,
            char_count AS "charCount",
            word_count AS "wordCount",
            section_heading AS "sectionHeading",
            method,
            is_blank AS "isBlank",
            ocr_required AS "ocrRequired",
            ocr_succeeded AS "ocrSucceeded",
            has_tables AS "hasTables",
            error
     FROM document_pages
     WHERE user_id = $1::uuid AND document_id = $2::uuid
     ORDER BY page_number ASC
     LIMIT $3`,
    [req.userId, doc.id, env.maxPages]
  );

  return res.json({
    success: true,
    data: {
      document: mapDocument(doc),
      pages: pagesRes.rows,
    },
  });
});

const downloadDocumentFile = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const docRes = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (docRes.rows.length === 0) {
    throw ApiError.notFound("Document not found.");
  }
  const doc = docRes.rows[0];

  const stream = await openFileReadStream(doc);
  const contentType =
    doc.file_type === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  const disposition = req.query.download === "1" ? "attachment" : "inline";
  res.setHeader("Content-Type", contentType);
  res.setHeader(
    "Content-Disposition",
    `${disposition}; filename="${doc.original_file_name.replace(/"/g, "")}"`
  );
  res.setHeader("X-Content-Type-Options", "nosniff");
  stream.on("error", () => {
    if (!res.headersSent) {
      res.status(404).json({
        success: false,
        error: { code: "FILE_MISSING", message: "Stored document file could not be read." },
      });
    }
  });
  stream.pipe(res);
});

const reprocessDocument = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const docRes = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (docRes.rows.length === 0) {
    throw ApiError.notFound("Document not found.");
  }
  const doc = docRes.rows[0];

  const { forceOcr = false, failedPagesOnly = false } = req.body || {};
  let onlyPages = null;
  if (failedPagesOnly && Array.isArray(doc.failed_pages) && doc.failed_pages.length > 0) {
    onlyPages = doc.failed_pages
      .map((fp) => (typeof fp === "object" ? fp.pageNumber : Number(fp)))
      .filter((n) => Number.isFinite(n) && n >= 1);
  }

  await dispatchDocumentProcessing(doc, { forceOcr, onlyPages });
  const refreshed = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, req.userId]
  );

  res.json({
    success: true,
    data: { document: mapDocument(refreshed.rows[0] || doc) },
  });
});

const deleteDocument = asyncHandler(async (req, res) => {
  assertValidUUID(req.params.id);
  const docRes = await query(
    `SELECT * FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`,
    [req.params.id, req.userId]
  );
  if (docRes.rows.length === 0) {
    throw ApiError.notFound("Document not found.");
  }
  const doc = docRes.rows[0];

  await Promise.all([
    query(
      `UPDATE conversations
       SET selected_document_ids = array_remove(selected_document_ids, $1::uuid),
           updated_at = NOW()
       WHERE user_id = $2::uuid`,
      [doc.id, req.userId]
    ),
    deleteStoredFile(doc),
  ]);

  // ON DELETE CASCADE automatically removes document_chunks & document_pages
  await query(`DELETE FROM documents WHERE id = $1::uuid AND user_id = $2::uuid`, [
    doc.id,
    req.userId,
  ]);

  res.json({
    success: true,
    message: "Document deleted successfully.",
  });
});

module.exports = {
  uploadDocuments,
  listDocuments,
  getDocument,
  getDocumentStatus,
  getDocumentPages,
  downloadDocumentFile,
  reprocessDocument,
  deleteDocument,
};
