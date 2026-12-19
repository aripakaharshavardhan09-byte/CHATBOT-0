function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    email: row.email,
    emailVerified: row.email_verified !== false,
    preferences: row.preferences || {
      theme: "light",
      defaultMode: "normal",
      preferredModel: "",
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDocument(row) {
  if (!row) return null;
  return {
    id: row.id,
    originalFileName: row.original_file_name,
    fileType: row.file_type,
    fileSize: Number(row.file_size || 0),
    totalPages: Number(row.total_pages || 0),
    extractedPages: Number(row.extracted_pages || 0),
    failedPages: Array.isArray(row.failed_pages) ? row.failed_pages : [],
    totalWords: Number(row.total_words || 0),
    totalCharacters: Number(row.total_characters || 0),
    chunkCount: Number(row.chunk_count || 0),
    extractionReport: row.extraction_report || null,
    processingStatus: row.processing_status,
    processingProgress: Number(row.processing_progress || 0),
    processingMessage: row.processing_message || "",
    processingError: row.processing_error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapConversation(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    mode: row.mode,
    selectedDocumentIds: Array.isArray(row.selected_document_ids)
      ? row.selected_document_ids.map(String)
      : [],
    lastMessageAt: row.last_message_at,
    messageCount: Number(row.message_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content,
    mode: row.mode,
    model: row.model || null,
    citations: Array.isArray(row.citations) ? row.citations : [],
    tokenUsage: row.token_usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    retrievalMethod: row.retrieval_method || null,
    isEdited: Boolean(row.is_edited),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

module.exports = { mapUser, mapDocument, mapConversation, mapMessage };
