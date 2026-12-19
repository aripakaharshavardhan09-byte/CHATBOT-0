const { query } = require("../config/db");
const { env } = require("../config/env");
const { triggerExtraction } = require("./aiServiceClient");
const { processDocumentInNode } = require("./nativeRagService");
const { getStoredFileBuffer } = require("./storageService");

function isLocalAiUrlOnCloud() {
  return (
    (process.env.RENDER === "true" || env.isProd) &&
    (!env.aiServiceUrl || /localhost|127\.0\.0\.1/i.test(env.aiServiceUrl))
  );
}

/**
 * Dispatches document extraction + indexing:
 * 1. When Python FastAPI AI service is reachable, uses it (supports Apple Vision/Tesseract OCR + pgvector).
 * 2. When running on a single Render Web Service (or AI service offline), automatically extracts &
 *    indexes text PDFs and DOCX files right inside Node.js -> NeonDB PostgreSQL (zero ECONNREFUSED!).
 */
async function dispatchDocumentProcessing(doc, options = {}) {
  const { forceOcr = false, onlyPages = null } = options;

  await query(
    `UPDATE documents
     SET processing_status = 'queued',
         processing_progress = 5,
         processing_message = 'Queued for extraction and indexing...',
         processing_error = NULL,
         updated_at = NOW()
     WHERE id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, doc.user_id]
  );

  // Try Python AI service first if it isn't a dead localhost pointer on Render
  if (!isLocalAiUrlOnCloud() && env.aiServiceUrl) {
    try {
      const response = await triggerExtraction({
        documentId: doc.id,
        userId: doc.user_id,
        fileType: doc.file_type,
        storageKey: doc.storage_key,
        originalFileName: doc.original_file_name,
        forceOcr,
        onlyPages,
        runAsync: true,
      });

      if (response?.jobId) {
        await query(
          `UPDATE documents
           SET ai_job_id = $1,
               processing_status = 'extracting',
               processing_progress = 8,
               processing_message = 'Document extraction started',
               updated_at = NOW()
           WHERE id = $2::uuid AND user_id = $3::uuid`,
          [response.jobId, doc.id, doc.user_id]
        );
      }
      return response;
    } catch (aiErr) {
      console.warn(
        `[DOC] AI service unavailable (${aiErr.message}); switching to built-in NeonDB extractor.`
      );
    }
  }

  // Built-in pure-JS extraction fallback -> NeonDB (async so upload returns immediately)
  setImmediate(async () => {
    try {
      const fileBuffer = await getStoredFileBuffer(doc);
      await processDocumentInNode({ doc, fileBuffer });
    } catch (err) {
      console.error(`[DOC] Fallback extraction failed for ${doc.id}: ${err.message}`);
      await query(
        `UPDATE documents
         SET processing_status = 'failed',
             processing_progress = 100,
             processing_message = 'Document processing failed',
             processing_error = $1,
             updated_at = NOW()
         WHERE id = $2::uuid AND user_id = $3::uuid`,
        [err.message || "Extraction failed.", doc.id, doc.user_id]
      ).catch(() => {});
    }
  });

  return { accepted: true, engine: "neondb_native" };
}

module.exports = { dispatchDocumentProcessing };
