from __future__ import annotations

import json
import logging
from typing import Any, Dict, List, Optional, Tuple

import psycopg2
from psycopg2 import extras

from app.config import get_settings
from app.embeddings.embedder import get_embedding_service
from app.rag.chunker import chunk_pages
from app.schemas import PageResult
from app.services.postgres_store import format_pgvector, get_postgres_store

logger = logging.getLogger(__name__)


def _rrf_score(rank: int, k: int = 60) -> float:
    return 1.0 / float(k + rank)


def ingest_knowledge_item(
    user_id: str,
    knowledge_item_id: str,
    knowledge_base_id: str,
    title: str,
    description: str,
    content: str,
    category: str = "General Knowledge",
    tags: Optional[List[str]] = None,
    chunk_size_tokens: Optional[int] = None,
    chunk_overlap_tokens: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Chunk, embed (384-dim all-MiniLM-L6-v2), and atomically index a Knowledge Item in NeonDB.
    Safely replaces any previous chunks/vectors on update or reprocess.
    """
    settings = get_settings()
    store = get_postgres_store()
    tags_list = [str(t).strip() for t in (tags or []) if str(t).strip()]

    # Build rich normalized text so semantic search captures title/description/tags too
    header_parts = [f"Title: {title.strip()}"]
    if category:
        header_parts.append(f"Category: {category.strip()}")
    if tags_list:
        header_parts.append(f"Tags: {', '.join(tags_list)}")
    if description.strip():
        header_parts.append(f"Summary: {description.strip()}")

    full_text = "\n".join(header_parts) + "\n\n" + content.strip()
    page = PageResult(
        pageNumber=1,
        text=full_text,
        rawChars=len(full_text),
        wordCount=len(full_text.split()),
        sectionHeading=title.strip()[:120],
        extractionMethod="knowledge_entry",
    )

    chunks = chunk_pages(
        pages=[page],
        chunk_size_tokens=chunk_size_tokens or settings.chunk_size_tokens,
        chunk_overlap_tokens=chunk_overlap_tokens or settings.chunk_overlap_tokens,
    )
    if not chunks:
        raise ValueError("Knowledge content is empty after normalization.")

    embedder = get_embedding_service()
    embeddings = embedder.embed_texts([c.text for c in chunks], normalize=True)

    with store.connection() as conn:
        with conn.cursor() as cur:
            # Verify ownership before writing
            cur.execute(
                """
                SELECT id FROM knowledge_items
                WHERE id = %s::uuid AND user_id = %s::uuid AND knowledge_base_id = %s::uuid
                """,
                (knowledge_item_id, user_id, knowledge_base_id),
            )
            if cur.fetchone() is None:
                raise PermissionError("Knowledge item not found or access denied.")

            cur.execute(
                """
                DELETE FROM knowledge_chunks
                WHERE user_id = %s::uuid AND knowledge_item_id = %s::uuid
                """,
                (user_id, knowledge_item_id),
            )

            rows = [
                (
                    knowledge_item_id,
                    knowledge_base_id,
                    user_id,
                    chunk.chunkIndex,
                    title.strip()[:200],
                    (category or "General Knowledge").strip()[:80],
                    chunk.text,
                    chunk.tokenCount,
                    format_pgvector(emb),
                    json.dumps({"tags": tags_list, "sourceType": "knowledge_item"}),
                )
                for chunk, emb in zip(chunks, embeddings)
            ]

            extras.execute_values(
                cur,
                """
                INSERT INTO knowledge_chunks
                    (knowledge_item_id, knowledge_base_id, user_id, chunk_index,
                     title, category, content, token_count, embedding, metadata)
                VALUES %s
                """,
                rows,
                template="(%s::uuid, %s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s::vector, %s::jsonb)",
                page_size=50,
            )

            cur.execute(
                """
                UPDATE knowledge_items
                SET processing_status = 'completed',
                    processing_error = NULL,
                    chunk_count = %s,
                    updated_at = NOW()
                WHERE id = %s::uuid AND user_id = %s::uuid
                """,
                (len(chunks), knowledge_item_id, user_id),
            )

    return {
        "knowledgeItemId": knowledge_item_id,
        "chunkCount": len(chunks),
        "dimension": embedder.dimension,
        "status": "completed",
    }


def retrieve_knowledge_chunks(
    user_id: str,
    query: str,
    knowledge_base_ids: Optional[List[str]] = None,
    top_k: int = 6,
    min_score: float = 0.18,
) -> Tuple[List[Dict[str, Any]], str]:
    """
    Hybrid Knowledge RAG retrieval on NeonDB PostgreSQL:
    - pgvector cosine similarity on knowledge_chunks (384-dim)
    - PostgreSQL full-text search (ts_rank_cd) on knowledge_chunks
    - Reciprocal Rank Fusion (RRF) ranking
    Strictly scoped by authenticated user_id.
    """
    for attempt in range(2):
        try:
            return _retrieve_kb_once(user_id, query, knowledge_base_ids, top_k, min_score)
        except (psycopg2.OperationalError, psycopg2.InterfaceError) as exc:
            if attempt == 0:
                logger.warning("Retrying KB retrieval after NeonDB disconnect: %s", exc)
                continue
            raise
    return [], "knowledge_rrf"


def _retrieve_kb_once(
    user_id: str,
    query: str,
    knowledge_base_ids: Optional[List[str]],
    top_k: int,
    min_score: float,
) -> Tuple[List[Dict[str, Any]], str]:
    store = get_postgres_store()
    embedder = get_embedding_service()
    query_vec = format_pgvector(embedder.embed_query(query))
    kb_filter = list(knowledge_base_ids or [])
    candidate_limit = max(top_k * 3, 20)

    with store.connection() as conn:
        with conn.cursor(cursor_factory=extras.RealDictCursor) as cur:
            # 1. Semantic pgvector search (skips nullable fallback chunks safely)
            if kb_filter:
                cur.execute(
                    """
                    SELECT c.id::text AS chunk_id,
                           c.knowledge_item_id::text AS item_id,
                           c.knowledge_base_id::text AS kb_id,
                           c.chunk_index,
                           c.title,
                           c.category,
                           c.content,
                           c.metadata,
                           i.source_type,
                           i.source_reference,
                           i.tags,
                           GREATEST(0.0, LEAST(1.0, 1.0 - (c.embedding <=> %s::vector))) AS semantic_score
                    FROM knowledge_chunks c
                    JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = %s::uuid
                    WHERE c.user_id = %s::uuid
                      AND c.knowledge_base_id = ANY(%s::uuid[])
                      AND c.embedding IS NOT NULL
                      AND i.processing_status = 'completed'
                    ORDER BY c.embedding <=> %s::vector ASC
                    LIMIT %s
                    """,
                    (query_vec, user_id, user_id, kb_filter, query_vec, candidate_limit),
                )
            else:
                cur.execute(
                    """
                    SELECT c.id::text AS chunk_id,
                           c.knowledge_item_id::text AS item_id,
                           c.knowledge_base_id::text AS kb_id,
                           c.chunk_index,
                           c.title,
                           c.category,
                           c.content,
                           c.metadata,
                           i.source_type,
                           i.source_reference,
                           i.tags,
                           GREATEST(0.0, LEAST(1.0, 1.0 - (c.embedding <=> %s::vector))) AS semantic_score
                    FROM knowledge_chunks c
                    JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = %s::uuid
                    WHERE c.user_id = %s::uuid
                      AND c.embedding IS NOT NULL
                      AND i.processing_status = 'completed'
                    ORDER BY c.embedding <=> %s::vector ASC
                    LIMIT %s
                    """,
                    (query_vec, user_id, user_id, query_vec, candidate_limit),
                )
            vec_rows = [dict(r) for r in cur.fetchall()]

            # 2. PostgreSQL Full-Text Search (catches exact keywords, IDs, titles, tags)
            if kb_filter:
                cur.execute(
                    """
                    SELECT c.id::text AS chunk_id,
                           c.knowledge_item_id::text AS item_id,
                           c.knowledge_base_id::text AS kb_id,
                           c.chunk_index,
                           c.title,
                           c.category,
                           c.content,
                           c.metadata,
                           i.source_type,
                           i.source_reference,
                           i.tags,
                           ts_rank_cd(
                             to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, '')),
                             websearch_to_tsquery('english', %s)
                           ) AS fts_score
                    FROM knowledge_chunks c
                    JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = %s::uuid
                    WHERE c.user_id = %s::uuid
                      AND c.knowledge_base_id = ANY(%s::uuid[])
                      AND i.processing_status = 'completed'
                      AND to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, ''))
                          @@ websearch_to_tsquery('english', %s)
                    ORDER BY fts_score DESC
                    LIMIT %s
                    """,
                    (query, user_id, user_id, kb_filter, query, candidate_limit),
                )
            else:
                cur.execute(
                    """
                    SELECT c.id::text AS chunk_id,
                           c.knowledge_item_id::text AS item_id,
                           c.knowledge_base_id::text AS kb_id,
                           c.chunk_index,
                           c.title,
                           c.category,
                           c.content,
                           c.metadata,
                           i.source_type,
                           i.source_reference,
                           i.tags,
                           ts_rank_cd(
                             to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, '')),
                             websearch_to_tsquery('english', %s)
                           ) AS fts_score
                    FROM knowledge_chunks c
                    JOIN knowledge_items i ON i.id = c.knowledge_item_id AND i.user_id = %s::uuid
                    WHERE c.user_id = %s::uuid
                      AND i.processing_status = 'completed'
                      AND to_tsvector('english', COALESCE(c.title, '') || ' ' || COALESCE(c.category, '') || ' ' || COALESCE(c.content, ''))
                          @@ websearch_to_tsquery('english', %s)
                    ORDER BY fts_score DESC
                    LIMIT %s
                    """,
                    (query, user_id, user_id, query, candidate_limit),
                )
            fts_rows = [dict(r) for r in cur.fetchall()]

    # Reciprocal Rank Fusion (RRF) across vector + FTS results
    fused: Dict[str, Dict[str, Any]] = {}
    for rank, r in enumerate(vec_rows, start=1):
        cid = r["chunk_id"]
        sem = float(r.get("semantic_score") or 0.0)
        entry = fused.setdefault(
            cid,
            {
                "sourceType": "knowledge",
                "chunkId": cid,
                "knowledgeItemId": r["item_id"],
                "knowledgeBaseId": r["kb_id"],
                "title": r.get("title") or "Knowledge Item",
                "category": r.get("category") or "General Knowledge",
                "tags": list(r.get("tags") or []),
                "sourceReference": r.get("source_reference"),
                "chunkIndex": int(r.get("chunk_index") or 0),
                "text": r.get("content") or "",
                "semanticScore": round(sem, 4),
                "keywordScore": 0.0,
                "rrfScore": 0.0,
            },
        )
        entry["semanticScore"] = round(sem, 4)
        entry["rrfScore"] += _rrf_score(rank)

    for rank, r in enumerate(fts_rows, start=1):
        cid = r["chunk_id"]
        fts = float(r.get("fts_score") or 0.0)
        entry = fused.setdefault(
            cid,
            {
                "sourceType": "knowledge",
                "chunkId": cid,
                "knowledgeItemId": r["item_id"],
                "knowledgeBaseId": r["kb_id"],
                "title": r.get("title") or "Knowledge Item",
                "category": r.get("category") or "General Knowledge",
                "tags": list(r.get("tags") or []),
                "sourceReference": r.get("source_reference"),
                "chunkIndex": int(r.get("chunk_index") or 0),
                "text": r.get("content") or "",
                "semanticScore": 0.0,
                "keywordScore": round(min(1.0, fts), 4),
                "rrfScore": 0.0,
            },
        )
        entry["keywordScore"] = round(min(1.0, fts), 4)
        entry["rrfScore"] += _rrf_score(rank)

    results = [
        item
        for item in fused.values()
        if item["semanticScore"] >= min_score or item["keywordScore"] > 0.0
    ]
    results.sort(key=lambda x: (x["rrfScore"], x["semanticScore"]), reverse=True)
    for item in results:
        item["score"] = round(max(item["semanticScore"], min(1.0, item["rrfScore"] * 30.0)), 4)
    return results[:top_k], "knowledge_pgvector_rrf"
