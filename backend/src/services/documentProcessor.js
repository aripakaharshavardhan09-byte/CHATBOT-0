const { query } = require("../config/db");
const { triggerExtraction } = require("./aiServiceClient");

/**
 * Dispatches document extraction + chunking + embedding + pgvector indexing to the FastAPI AI service.
 * Runs asynchronously so large 200-page uploads never block Express request threads.
 */
async function dispatchDocumentProcessing(doc, options = {}) {
  const { forceOcr = false, onlyPages = null } = options;

  await query(
    `UPDATE documents
     SET processing_status = 'queued',
         processing_progress = 3,
         processing_message = 'Queued for document extraction and indexing',
         processing_error = NULL,
         updated_at = NOW()
     WHERE id = $1::uuid AND user_id = $2::uuid`,
    [doc.id, doc.user_id]
  );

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
             processing_progress = 5,
             processing_message = 'Document extraction started',
             updated_at = NOW()
         WHERE id = $2::uuid AND user_id = $3::uuid`,
        [response.jobId, doc.id, doc.user_id]
      );
    }

    return response;
  } catch (err) {
    const errMsg =
      err.response?.data?.detail ||
      err.message ||
      "Unable to reach the document processing AI service.";
    await query(
      `UPDATE documents
       SET processing_status = 'failed',
           processing_progress = 100,
           processing_message = 'Failed to start processing',
           processing_error = $1,
           updated_at = NOW()
       WHERE id = $2::uuid AND user_id = $3::uuid`,
      [errMsg, doc.id, doc.user_id]
    );
    throw err;
  }
}

module.exports = { dispatchDocumentProcessing };
