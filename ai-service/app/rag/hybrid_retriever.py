from __future__ import annotations

import logging
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional

from psycopg2 import extras

from app.rag.knowledge_store import retrieve_knowledge_chunks
from app.rag.query_router import route_query
from app.rag.retriever import retrieve_chunks
from app.schemas import RetrieveRequest
from app.services.postgres_store import get_postgres_store

logger = logging.getLogger(__name__)


def _deduplicate_mixed_chunks(items: List[Dict[str, Any]], max_overlap: float = 0.85) -> List[Dict[str, Any]]:
    kept: List[Dict[str, Any]] = []
    seen_ids = set()
    token_sets: List[set] = []

    for item in items:
        cid = f"{item.get('sourceType')}:{item.get('chunkId')}"
        if cid in seen_ids:
            continue
        tokens = set(re.findall(r"\w+", str(item.get("text") or "").lower()))
        if not tokens:
            continue
        dup = False
        for existing in token_sets:
            inter = len(tokens & existing)
            union = len(tokens | existing)
            if union > 0 and (inter / union) >= max_overlap:
                dup = True
                break
        if not dup:
            seen_ids.add(cid)
            token_sets.append(tokens)
            kept.append(item)
    return kept


def _resolve_kb_linked_document_ids(user_id: str, knowledge_base_ids: List[str]) -> List[str]:
    """
    Find existing document IDs linked to selected Knowledge Bases via knowledge_base_documents
    WITHOUT duplicating chunks or embeddings. Strictly scoped by user_id & completed status.
    """
    store = get_postgres_store()
    with store.connection() as conn:
        with conn.cursor(cursor_factory=extras.RealDictCursor) as cur:
            if knowledge_base_ids:
                cur.execute(
                    """
                    SELECT DISTINCT d.id::text
                    FROM knowledge_base_documents kbd
                    JOIN knowledge_bases kb ON kb.id = kbd.knowledge_base_id AND kb.owner_id = %s::uuid
                    JOIN documents d ON d.id = kbd.document_id AND d.user_id = %s::uuid
                    WHERE kbd.knowledge_base_id = ANY(%s::uuid[])
                      AND d.processing_status = 'completed'
                    """,
                    (user_id, user_id, knowledge_base_ids),
                )
            else:
                cur.execute(
                    """
                    SELECT DISTINCT d.id::text
                    FROM knowledge_base_documents kbd
                    JOIN knowledge_bases kb ON kb.id = kbd.knowledge_base_id AND kb.owner_id = %s::uuid
                    JOIN documents d ON d.id = kbd.document_id AND d.user_id = %s::uuid
                    WHERE d.processing_status = 'completed'
                    """,
                    (user_id, user_id),
                )
            return [r["id"] for r in cur.fetchall()]


def run_multi_rag_retrieval(
    user_id: str,
    query: str,
    requested_mode: str = "auto",
    document_ids: Optional[List[str]] = None,
    knowledge_base_ids: Optional[List[str]] = None,
    top_k: int = 8,
    min_score: float = 0.2,
    has_any_knowledge: bool = False,
) -> Dict[str, Any]:
    """
    Unified Multi-RAG Orchestrator:
    1. Query Understanding Agent routes the request deterministically.
    2. Executes Document RAG & Knowledge RAG in parallel when both apply.
    3. Reuses existing document chunks/embeddings linked via knowledge_base_documents.
    4. Merges, deduplicates, ranks, and returns transparent source metadata.
    """
    doc_ids = list(document_ids or [])
    kb_ids = list(knowledge_base_ids or [])

    decision = route_query(
        query=query,
        requested_mode=requested_mode,
        has_attached_docs=len(doc_ids) > 0,
        has_selected_kbs=len(kb_ids) > 0,
        has_any_knowledge=has_any_knowledge,
    )

    doc_chunks: List[Dict[str, Any]] = []
    kb_chunks: List[Dict[str, Any]] = []
    methods: List[str] = []

    search_docs = bool(decision["searchDocuments"])
    search_kb = bool(decision["searchKnowledge"])

    # Knowledge mode also searches documents linked to the selected Knowledge Bases (zero chunk duplication!)
    target_doc_ids = list(doc_ids)
    if search_kb:
        linked_ids = _resolve_kb_linked_document_ids(user_id, kb_ids)
        if linked_ids:
            target_doc_ids = list(dict.fromkeys(target_doc_ids + linked_ids))
            search_docs = True

    def _run_doc_search() -> List[Dict[str, Any]]:
        if not search_docs or not target_doc_ids:
            return []
        req = RetrieveRequest(
            userId=user_id,
            query=query,
            documentIds=target_doc_ids,
            topK=max(4, top_k),
            minScore=min_score,
            enableRerank=True,
        )
        chunks, method = retrieve_chunks(req)
        methods.append(method)
        return [
            {
                "sourceType": "document",
                "chunkId": c.chunkId,
                "documentId": c.documentId,
                "originalFileName": c.originalFileName,
                "chunkIndex": c.chunkIndex,
                "text": c.text,
                "pageNumbers": c.pageNumbers,
                "sectionHeading": c.sectionHeading,
                "score": c.score,
                "semanticScore": c.semanticScore,
                "keywordScore": c.keywordScore,
            }
            for c in chunks
        ]

    def _run_kb_search() -> List[Dict[str, Any]]:
        if not search_kb:
            return []
        chunks, method = retrieve_knowledge_chunks(
            user_id=user_id,
            query=query,
            knowledge_base_ids=kb_ids,
            top_k=max(4, top_k),
            min_score=min(0.18, min_score),
        )
        if chunks:
            methods.append(method)
        return chunks

    if search_docs and search_kb:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f_doc = pool.submit(_run_doc_search)
            f_kb = pool.submit(_run_kb_search)
            doc_chunks = f_doc.result()
            kb_chunks = f_kb.result()
    elif search_docs:
        doc_chunks = _run_doc_search()
    elif search_kb:
        kb_chunks = _run_kb_search()

    combined = _deduplicate_mixed_chunks(doc_chunks + kb_chunks)
    combined.sort(key=lambda x: float(x.get("score") or 0.0), reverse=True)
    final_chunks = combined[:top_k]

    used_sources = []
    if any(c.get("sourceType") == "document" for c in final_chunks):
        used_sources.append("document")
    if any(c.get("sourceType") == "knowledge" for c in final_chunks):
        used_sources.append("knowledge")

    effective_source = (
        "hybrid"
        if len(used_sources) == 2
        else used_sources[0]
        if len(used_sources) == 1
        else "general"
    )

    return {
        "route": decision["route"],
        "effectiveSource": effective_source,
        "reason": decision["reason"],
        "allowGeneralFallback": decision["allowGeneralFallback"],
        "retrievalMethods": list(dict.fromkeys(methods)),
        "documentCount": len(doc_chunks),
        "knowledgeCount": len(kb_chunks),
        "chunks": final_chunks,
    }
