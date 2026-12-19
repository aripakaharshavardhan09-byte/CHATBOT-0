# NeonDB PostgreSQL + pgvector Setup

**CHATBOT +** uses **NeonDB Serverless PostgreSQL** with **`pgcrypto`** and **`pgvector`** (384-dim HNSW cosine index for `sentence-transformers/all-MiniLM-L6-v2`).

## Tables Created Automatically by `npm run db:init`

Schema file: [backend/src/db/schema.sql](../backend/src/db/schema.sql)

- `users` — accounts, bcrypt password hashes, preferences, password reset tokens
- `refresh_tokens` — SHA-256 hashed rotating refresh tokens
- `documents` — private document metadata, hashes, page counts, extraction reports
- `document_pages` — per-page extracted text previews
- `document_chunks` — semantic chunks with `vector(384)` embeddings and HNSW cosine index
- `conversations` — persistent user chat threads and selected document UUID arrays
- `messages` — user/assistant messages, citations JSONB, and Groq token usage

## Initialize or Verify Schema

```bash
npm run db:init
```

Every vector search query is pre-filtered by `user_id` and owned `document_id` UUIDs:

```sql
SELECT id, document_id, text, page_numbers,
       1.0 - (embedding <=> $1::vector) AS semantic_score
FROM document_chunks
WHERE user_id = $2::uuid
  AND document_id = ANY($3::uuid[])
ORDER BY embedding <=> $1::vector ASC
LIMIT 24;
```
