from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional, Tuple

from psycopg2 import extras
import psycopg2

from app.embeddings.embedder import get_embedding_service
from app.schemas import RetrieveRequest, RetrievedChunk
from app.services.postgres_store import format_pgvector, get_postgres_store

logger = logging.getLogger(__name__)

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "have", "has", "had", "what", "which", "who", "whom", "where", "when", "why",
    "how", "does", "did", "can", "could", "should", "would", "will", "about",
    "into", "your", "their", "there", "been", "being", "than", "then", "also",
    "tell", "give", "show", "explain", "document", "please", "page", "pages",
}


def _extract_query_terms(query: str) -> List[str]:
    tokens = re.findall(r"[a-zA-Z0-9]{2,}", query.lower())
    return [t for t in tokens if t not in _STOPWORDS]


_OVERVIEW_QUERY_RE = re.compile(
    r"\b("
    r"analy[sz]e|analysis|explain\s+(?:the\s+|this\s+)?(?:doc|document|pdf|file|content|notes)|"
    r"summari[sz]e|summary|overview|whole\s+(?:doc|document|pdf|file)|"
    r"entire\s+(?:doc|document|pdf|file)|full\s+(?:doc|document|pdf|content|notes)|"
    r"what(?:'s|\s+is)\s+(?:in|inside|this)\s+(?:the\s+|this\s+)?(?:doc|document|pdf|file|notes)|"
    r"all\s+(?:topics|points|contents|sections|chapters)|table\s+of\s+contents|"
    r"main\s+(?:objective|idea|topics|points|contents)|give\s+me\s+(?:the\s+)?content"
    r")\b",
    re.IGNORECASE,
)


def _is_overview_query(query: str) -> bool:
    return bool(_OVERVIEW_QUERY_RE.search(query or ""))


def _detect_page_range(query: str) -> Tuple[Optional[int], Optional[int]]:
    """Detect explicit page range requests like 'page 20 to page 40' or 'pages 5-10'."""
    range_match = re.search(
        r"\bpages?\s+(\d{1,4})\s*(?:to|through|-|–)\s*(?:pages?\s+)?(\d{1,4})\b",
        query,
        re.IGNORECASE,
    )
    if range_match:
        start, end = int(range_match.group(1)), int(range_match.group(2))
        return (start, end) if start <= end else (end, start)
    single_match = re.search(r"\bon\s+page\s+(\d{1,4})\b", query, re.IGNORECASE)
    if single_match:
        p = int(single_match.group(1))
        return p, p
    return None, None


def _compute_keyword_score(
    query: str, query_terms: List[str], text: str, heading: Optional[str]
) -> float:
    if not text:
        return 0.0
    lower_text = text.lower()
    lower_heading = (heading or "").lower()
    score = 0.0

    clean_q = query.strip().lower()
    if len(clean_q) >= 6 and clean_q in lower_text:
        score += 0.45

    if query_terms:
        hits = sum(1 for t in query_terms if t in lower_text)
        heading_hits = sum(1 for t in query_terms if t in lower_heading)
        coverage = hits / len(query_terms)
        heading_bonus = min(0.25, (heading_hits / len(query_terms)) * 0.25)
        score += 0.55 * coverage + heading_bonus

    return min(1.0, score)


def _deduplicate_chunks(
    candidates: List[RetrievedChunk], max_overlap: float = 0.85
) -> List[RetrievedChunk]:
    kept: List[RetrievedChunk] = []
    kept_token_sets: List[set] = []

    for cand in candidates:
        tokens = set(re.findall(r"\w+", cand.text.lower()))
        if not tokens:
            continue
        is_dup = False
        for existing in kept_token_sets:
            intersection = len(tokens & existing)
            union = len(tokens | existing)
            if union > 0 and (intersection / union) >= max_overlap:
                is_dup = True
                break
        if not is_dup:
            kept.append(cand)
            kept_token_sets.append(tokens)
    return kept


def retrieve_chunks(request: RetrieveRequest) -> Tuple[List[RetrievedChunk], str]:
    """Retry once automatically if NeonDB drops an idle SSL connection mid-request."""
    for attempt in range(2):
        try:
            return _retrieve_chunks_once(request)
        except (psycopg2.OperationalError, psycopg2.InterfaceError) as exc:
            if attempt == 0:
                logger.warning("Retrying retrieval after transient NeonDB disconnect: %s", exc)
                continue
            raise
    return [], "pgvector_search"


def _retrieve_chunks_once(request: RetrieveRequest) -> Tuple[List[RetrievedChunk], str]:
    """
    Hybrid RAG retrieval on NeonDB PostgreSQL + pgvector, strictly isolated by user_id:
    1. Verifies ownership of requested document_ids against documents table
    2. Detects explicit page range filters ('pages 20 to 40')
    3. Runs pgvector cosine similarity search (<=>) pre-filtered by user_id and document_id
    4. Combines semantic similarity + keyword/heading matching + optional reranking
    5. Deduplicates and returns ordered evidence with page citations
    """
    store = get_postgres_store()

    with store.connection() as conn:
        with conn.cursor(cursor_factory=extras.RealDictCursor) as cur:
            # Verify document ownership inside AI service (defense-in-depth)
            owned_doc_ids: List[str] = []
            doc_names: Dict[str, str] = {}
            if request.documentIds:
                cur.execute(
                    """
                    SELECT id::text, original_file_name
                    FROM documents
                    WHERE user_id = %s::uuid AND id = ANY(%s::uuid[])
                    """,
                    (request.userId, request.documentIds),
                )
                rows = cur.fetchall()
                owned_doc_ids = [r["id"] for r in rows]
                doc_names = {r["id"]: r["original_file_name"] for r in rows}
                if not owned_doc_ids:
                    return [], "no_owned_documents"

            q_start, q_end = _detect_page_range(request.query)
            page_start = request.pageRangeStart if request.pageRangeStart is not None else q_start
            page_end = request.pageRangeEnd if request.pageRangeEnd is not None else q_end

            # Explicit page-range queries pull chunks overlapping the requested range in order
            if page_start is not None and page_end is not None and owned_doc_ids:
                cur.execute(
                    """
                    SELECT id::text, document_id::text, original_file_name, chunk_index,
                           text, page_numbers, section_heading
                    FROM document_chunks
                    WHERE user_id = %s::uuid
                      AND document_id = ANY(%s::uuid[])
                      AND EXISTS (
                          SELECT 1 FROM unnest(page_numbers) AS p
                          WHERE p BETWEEN %s AND %s
                      )
                    ORDER BY document_id, chunk_index
                    LIMIT %s
                    """,
                    (request.userId, owned_doc_ids, page_start, page_end, max(request.topK, 20)),
                )
                range_rows = cur.fetchall()
                if range_rows:
                    results = [
                        RetrievedChunk(
                            chunkId=r["id"],
                            documentId=r["document_id"],
                            originalFileName=doc_names.get(
                                r["document_id"], r["original_file_name"] or ""
                            ),
                            chunkIndex=int(r["chunk_index"]),
                            text=r["text"],
                            pageNumbers=list(r["page_numbers"] or []),
                            sectionHeading=r["section_heading"],
                            score=1.0,
                            semanticScore=1.0,
                            keywordScore=1.0,
                            retrievalMethod="page_range_filter",
                        )
                        for r in range_rows
                    ]
                    return results, "page_range_filter"

            # Broad overview / analyze-the-doc queries pull chunks spanning the whole document in order
            if owned_doc_ids and _is_overview_query(request.query):
                max_overview = max(request.topK, 8)
                cur.execute(
                    """
                    SELECT id::text, document_id::text, original_file_name, chunk_index,
                           text, page_numbers, section_heading
                    FROM document_chunks
                    WHERE user_id = %s::uuid
                      AND document_id = ANY(%s::uuid[])
                    ORDER BY document_id, chunk_index
                    """,
                    (request.userId, owned_doc_ids),
                )
                all_rows = cur.fetchall()
                if all_rows:
                    if len(all_rows) <= max_overview:
                        sampled = all_rows
                    else:
                        # Always include first 3 chunks (title/TOC/intro), last chunk, and evenly spaced middle chunks
                        head = all_rows[:3]
                        tail = [all_rows[-1]]
                        middle = all_rows[3:-1]
                        slots = max(1, max_overview - len(head) - len(tail))
                        step = len(middle) / float(slots)
                        picked = [middle[min(len(middle) - 1, int(i * step))] for i in range(slots)]
                        sampled = head + picked + tail
                    results = [
                        RetrievedChunk(
                            chunkId=r["id"],
                            documentId=r["document_id"],
                            originalFileName=doc_names.get(
                                r["document_id"], r["original_file_name"] or ""
                            ),
                            chunkIndex=int(r["chunk_index"]),
                            text=r["text"],
                            pageNumbers=list(r["page_numbers"] or []),
                            sectionHeading=r["section_heading"],
                            score=1.0,
                            semanticScore=1.0,
                            keywordScore=1.0,
                            retrievalMethod="document_overview",
                        )
                        for r in sampled
                    ]
                    return results, "document_overview"

            # Compute normalized query vector and run pgvector cosine search
            embedder = get_embedding_service()
            query_vec = format_pgvector(embedder.embed_query(request.query))
            candidate_limit = max(request.topK * 3, 24)

            if owned_doc_ids:
                cur.execute(
                    """
                    SELECT id::text,
                           document_id::text,
                           original_file_name,
                           chunk_index,
                           text,
                           page_numbers,
                           section_heading,
                           GREATEST(0.0, LEAST(1.0, 1.0 - (embedding <=> %s::vector))) AS semantic_score
                    FROM document_chunks
                    WHERE user_id = %s::uuid
                      AND document_id = ANY(%s::uuid[])
                      AND embedding IS NOT NULL
                    ORDER BY embedding <=> %s::vector ASC
                    LIMIT %s
                    """,
                    (query_vec, request.userId, owned_doc_ids, query_vec, candidate_limit),
                )
            else:
                cur.execute(
                    """
                    SELECT id::text,
                           document_id::text,
                           original_file_name,
                           chunk_index,
                           text,
                           page_numbers,
                           section_heading,
                           GREATEST(0.0, LEAST(1.0, 1.0 - (embedding <=> %s::vector))) AS semantic_score
                    FROM document_chunks
                    WHERE user_id = %s::uuid
                      AND embedding IS NOT NULL
                    ORDER BY embedding <=> %s::vector ASC
                    LIMIT %s
                    """,
                    (query_vec, request.userId, query_vec, candidate_limit),
                )
            raw_candidates: List[Dict[str, Any]] = [dict(r) for r in cur.fetchall()]

            # Also run PostgreSQL FTS so exact technical terms, definitions & fallback chunks are never missed
            if owned_doc_ids:
                cur.execute(
                    """
                    SELECT id::text,
                           document_id::text,
                           original_file_name,
                           chunk_index,
                           text,
                           page_numbers,
                           section_heading,
                           0.0 AS semantic_score,
                           ts_rank_cd(to_tsvector('english', text), websearch_to_tsquery('english', %s)) AS fts_score
                    FROM document_chunks
                    WHERE user_id = %s::uuid
                      AND document_id = ANY(%s::uuid[])
                      AND to_tsvector('english', text) @@ websearch_to_tsquery('english', %s)
                    ORDER BY fts_score DESC
                    LIMIT %s
                    """,
                    (request.query, request.userId, owned_doc_ids, request.query, candidate_limit),
                )
                seen_ids = {r["id"] for r in raw_candidates}
                for fts_row in cur.fetchall():
                    if fts_row["id"] not in seen_ids:
                        raw_candidates.append(dict(fts_row))
                        seen_ids.add(fts_row["id"])

    if not raw_candidates:
        return [], "pgvector_search"

    query_terms = _extract_query_terms(request.query)
    scored: List[RetrievedChunk] = []

    for r in raw_candidates:
        sem_score = float(r.get("semantic_score") or 0.0)
        fts_raw = float(r.get("fts_score") or 0.0)
        kw_score = _compute_keyword_score(
            request.query,
            query_terms,
            r.get("text", ""),
            r.get("section_heading"),
        )
        if sem_score > 0.0:
            combined = (0.72 * sem_score + 0.28 * kw_score) if request.enableRerank else sem_score
        else:
            combined = min(1.0, max(kw_score, fts_raw * 1.4))
        if combined < request.minScore and kw_score < 0.35 and fts_raw <= 0.0:
            continue

        doc_id_str = r["document_id"]
        scored.append(
            RetrievedChunk(
                chunkId=r["id"],
                documentId=doc_id_str,
                originalFileName=doc_names.get(doc_id_str, r.get("original_file_name") or ""),
                chunkIndex=int(r.get("chunk_index", 0)),
                text=r.get("text", ""),
                pageNumbers=list(r.get("page_numbers") or []),
                sectionHeading=r.get("section_heading"),
                score=round(combined, 4),
                semanticScore=round(sem_score, 4),
                keywordScore=round(kw_score, 4),
                retrievalMethod="pgvector_search",
            )
        )

    scored.sort(key=lambda c: c.score, reverse=True)
    deduped = _deduplicate_chunks(scored)
    top_chunks = deduped[: request.topK]
    top_chunks.sort(key=lambda c: (c.documentId, c.chunkIndex))
    return top_chunks, "pgvector_search"
