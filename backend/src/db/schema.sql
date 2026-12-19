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
