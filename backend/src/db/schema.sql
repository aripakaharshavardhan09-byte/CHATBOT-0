CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Users table
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(100) NOT NULL,
  username VARCHAR(32) NOT NULL UNIQUE,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT TRUE,
  password_reset_token_hash TEXT,
  password_reset_expires TIMESTAMPTZ,
  preferences JSONB NOT NULL DEFAULT '{"theme":"dark","defaultMode":"normal","preferredModel":""}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));
CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

-- 1b. Email OTP verification table (SHA-256 hashed 6-digit OTPs, never plaintext)
CREATE TABLE IF NOT EXISTS email_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(160) NOT NULL,
  purpose VARCHAR(32) NOT NULL CHECK (purpose IN ('register', 'forgot_password', 'change_password')),
  otp_hash TEXT NOT NULL,
  payload JSONB,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_otps_lookup ON email_otps (LOWER(email), purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_otps_expires ON email_otps (expires_at);

-- 2. Refresh tokens (hashed, rotating, per-device)
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  remember_me BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  user_agent VARCHAR(255) NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_expires ON refresh_tokens (expires_at);

-- 3. Documents metadata
CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_file_name TEXT NOT NULL,
  file_type VARCHAR(10) NOT NULL CHECK (file_type IN ('pdf', 'docx')),
  mime_type VARCHAR(160) NOT NULL DEFAULT '',
  file_size BIGINT NOT NULL DEFAULT 0,
  file_hash CHAR(64) NOT NULL,
  storage_driver VARCHAR(16) NOT NULL DEFAULT 'local',
  storage_key TEXT NOT NULL,
  total_pages INTEGER NOT NULL DEFAULT 0,
  extracted_pages INTEGER NOT NULL DEFAULT 0,
  failed_pages JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_words INTEGER NOT NULL DEFAULT 0,
  total_characters INTEGER NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  extraction_report JSONB,
  processing_status VARCHAR(32) NOT NULL DEFAULT 'uploading'
    CHECK (processing_status IN (
      'uploading', 'queued', 'extracting', 'ocr_processing',
      'chunking', 'generating_embeddings', 'indexing', 'completed', 'failed'
    )),
  processing_progress INTEGER NOT NULL DEFAULT 0 CHECK (processing_progress BETWEEN 0 AND 100),
  processing_message TEXT NOT NULL DEFAULT '',
  processing_error TEXT,
  ai_job_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_user_hash ON documents (user_id, file_hash);
CREATE INDEX IF NOT EXISTS idx_documents_user_created ON documents (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents (processing_status);

-- 3b. Private document binary storage inside NeonDB (persists across Render restarts)
CREATE TABLE IF NOT EXISTS document_files (
  document_id UUID PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content BYTEA NOT NULL,
  mime_type VARCHAR(160) NOT NULL DEFAULT '',
  file_size BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_document_files_user ON document_files (user_id);

-- 4. Extracted page-level previews
CREATE TABLE IF NOT EXISTS document_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  char_count INTEGER NOT NULL DEFAULT 0,
  word_count INTEGER NOT NULL DEFAULT 0,
  section_heading TEXT,
  method VARCHAR(32) NOT NULL DEFAULT 'pymupdf',
  is_blank BOOLEAN NOT NULL DEFAULT FALSE,
  ocr_required BOOLEAN NOT NULL DEFAULT FALSE,
  ocr_succeeded BOOLEAN NOT NULL DEFAULT FALSE,
  has_tables BOOLEAN NOT NULL DEFAULT FALSE,
  error TEXT,
  UNIQUE (document_id, page_number)
);

CREATE INDEX IF NOT EXISTS idx_document_pages_owner_doc ON document_pages (user_id, document_id, page_number);

-- 5. RAG document chunks + pgvector embeddings (384-dim for all-MiniLM-L6-v2)
CREATE TABLE IF NOT EXISTS document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  original_file_name TEXT NOT NULL DEFAULT '',
  chunk_index INTEGER NOT NULL,
  text TEXT NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  page_numbers INTEGER[] NOT NULL DEFAULT '{}',
  section_heading TEXT,
  embedding vector(384),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chunks_owner_doc ON document_chunks (user_id, document_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_chunks_pages_gin ON document_chunks USING gin (page_numbers);
CREATE INDEX IF NOT EXISTS idx_chunks_text_fts ON document_chunks USING gin (to_tsvector('english', text));
CREATE INDEX IF NOT EXISTS idx_chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops);

-- 6. Conversations
CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(120) NOT NULL DEFAULT 'New Chat',
  mode VARCHAR(16) NOT NULL DEFAULT 'normal' CHECK (mode IN ('normal', 'document', 'mixed')),
  selected_document_ids UUID[] NOT NULL DEFAULT '{}',
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  message_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_recent ON conversations (user_id, last_message_at DESC);

-- 7. Messages
CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role VARCHAR(16) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  mode VARCHAR(16) NOT NULL DEFAULT 'normal' CHECK (mode IN ('normal', 'document', 'mixed')),
  model VARCHAR(100),
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  token_usage JSONB NOT NULL DEFAULT '{"promptTokens":0,"completionTokens":0,"totalTokens":0}'::jsonb,
  retrieval_method VARCHAR(40),
  is_edited BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_owner_conv_time ON messages (user_id, conversation_id, created_at ASC);

-- Allow nullable embeddings for chunks extracted via Node.js fallback on single-service deploys
ALTER TABLE document_chunks ALTER COLUMN embedding DROP NOT NULL;

-- ============================================================================
-- CHATBOT + 2.0 — MULTI-RAG & KNOWLEDGE BASE (Backward-Compatible Migrations)
-- ============================================================================

-- 8. Documents availability scope (existing rows keep 'current_chat')
ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS availability_scope VARCHAR(24) NOT NULL DEFAULT 'current_chat';

-- 9. Knowledge Bases (collections owned by a user; supports private or explicit workspace visibility)
CREATE TABLE IF NOT EXISTS knowledge_bases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility VARCHAR(16) NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'workspace')),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_owner_name_lower ON knowledge_bases (owner_id, LOWER(name));
CREATE INDEX IF NOT EXISTS idx_kb_owner_created ON knowledge_bases (owner_id, created_at DESC);

-- 10. Link existing documents to Knowledge Bases WITHOUT duplicating chunks/embeddings
CREATE TABLE IF NOT EXISTS knowledge_base_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  added_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (knowledge_base_id, document_id)
);

CREATE INDEX IF NOT EXISTS idx_kb_docs_kb ON knowledge_base_documents (knowledge_base_id);
CREATE INDEX IF NOT EXISTS idx_kb_docs_doc ON knowledge_base_documents (document_id);

-- 11. Persistent Knowledge Items (manual text, notes, FAQs, Q&A, CSV, JSON, Markdown)
CREATE TABLE IF NOT EXISTS knowledge_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  content_hash CHAR(64) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'General Knowledge',
  tags TEXT[] NOT NULL DEFAULT '{}',
  source_type VARCHAR(24) NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manual', 'note', 'faq', 'qa', 'csv', 'json', 'markdown', 'text')),
  source_reference TEXT,
  processing_status VARCHAR(32) NOT NULL DEFAULT 'queued'
    CHECK (processing_status IN ('queued', 'chunking', 'generating_embeddings', 'indexing', 'completed', 'failed')),
  processing_error TEXT,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_kb_items_user_kb_hash ON knowledge_items (user_id, knowledge_base_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_kb_items_owner_kb ON knowledge_items (user_id, knowledge_base_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_kb_items_category ON knowledge_items (user_id, category);
CREATE INDEX IF NOT EXISTS idx_kb_items_tags_gin ON knowledge_items USING gin (tags);
CREATE INDEX IF NOT EXISTS idx_kb_items_fts ON knowledge_items USING gin (
  to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(description, '') || ' ' || COALESCE(content, ''))
);

-- 12. Knowledge Chunks + 384-dim pgvector embeddings (compatible with all-MiniLM-L6-v2)
CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  knowledge_item_id UUID NOT NULL REFERENCES knowledge_items(id) ON DELETE CASCADE,
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General Knowledge',
  content TEXT NOT NULL,
  token_count INTEGER NOT NULL DEFAULT 0,
  embedding vector(384),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kb_chunks_owner_kb ON knowledge_chunks (user_id, knowledge_base_id, knowledge_item_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_text_fts ON knowledge_chunks USING gin (
  to_tsvector('english', COALESCE(title, '') || ' ' || COALESCE(category, '') || ' ' || COALESCE(content, ''))
);
CREATE INDEX IF NOT EXISTS idx_kb_chunks_embedding_hnsw ON knowledge_chunks USING hnsw (embedding vector_cosine_ops);

-- 13. Durable DB-backed processing jobs table (no Redis required)
CREATE TABLE IF NOT EXISTS processing_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type VARCHAR(24) NOT NULL CHECK (target_type IN ('document', 'knowledge_item')),
  target_id UUID NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'queued',
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  message TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_owner_target ON processing_jobs (user_id, target_type, target_id, created_at DESC);

-- 14. Widen conversations & messages mode constraints for Multi-RAG (auto, document, knowledge, hybrid, mixed, normal)
DO $$
BEGIN
  ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_mode_check;
  ALTER TABLE conversations
    ADD CONSTRAINT conversations_mode_check
    CHECK (mode IN ('auto', 'normal', 'document', 'knowledge', 'hybrid', 'mixed'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS selected_knowledge_base_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_mode_check;
  ALTER TABLE messages
    ADD CONSTRAINT messages_mode_check
    CHECK (mode IN ('auto', 'normal', 'document', 'knowledge', 'hybrid', 'mixed'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS route_meta JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS feedback VARCHAR(16);

DO $$
BEGIN
  ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_feedback_check;
  ALTER TABLE messages
    ADD CONSTRAINT messages_feedback_check
    CHECK (feedback IS NULL OR feedback IN ('up', 'down'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;

-- ============================================================================
-- CHATBOT + VOICE ASSISTANT (Backward-Compatible Message Metadata)
-- ============================================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS input_source VARCHAR(16) NOT NULL DEFAULT 'text';
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS detected_language VARCHAR(24);
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS output_language VARCHAR(24);

DO $$
BEGIN
  ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_input_source_check;
  ALTER TABLE messages
    ADD CONSTRAINT messages_input_source_check
    CHECK (input_source IN ('text', 'voice'));
EXCEPTION WHEN undefined_object THEN NULL;
END $$;
