from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, status

from app.config import get_settings
from app.embeddings.embedder import get_embedding_service
from app.ocr.ocr_engine import get_ocr_engine
from app.rag.answer_verifier import verify_answer_grounding
from app.rag.chunker import chunk_pages
from app.rag.hybrid_retriever import run_multi_rag_retrieval
from app.rag.knowledge_store import ingest_knowledge_item, retrieve_knowledge_chunks
from app.rag.retriever import retrieve_chunks
from app.schemas import (
    ChunkRequest,
    EmbedRequest,
    ExtractRequest,
    JobStatusResponse,
    KnowledgeIngestRequest,
    KnowledgeRetrieveRequest,
    MultiRagRetrieveRequest,
    RetrieveRequest,
    RetryExtractRequest,
    VerifyAnswerRequest,
)
from app.security import verify_service_secret
from app.services.job_manager import get_job_manager
from app.services.postgres_store import get_postgres_store

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api")


def _resolve_document_path(file_path: str | None, storage_key: str | None) -> Path:
    settings = get_settings()
    if storage_key:
        return settings.resolve_storage_path(storage_key)
    if file_path:
        root = Path(settings.storage_root).resolve()
        candidate = Path(file_path).resolve()
        if not str(candidate).startswith(str(root)):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="filePath must reside within configured STORAGE_ROOT.",
            )
        return candidate
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Either storageKey or filePath must be provided.",
    )


@router.get("/health")
def health_check() -> Dict[str, Any]:
    settings = get_settings()
    ocr = get_ocr_engine()
    embedder = get_embedding_service()
    db_ok = get_postgres_store().is_connected if settings.database_url else False
    return {
        "status": "ok",
        "service": "chatbot-plus-ai-service",
        "database": "neondb-postgresql-pgvector",
        "embeddingModel": settings.embedding_model,
        "embeddingDimension": settings.embedding_dimension,
        "embeddingModelLoaded": embedder.is_loaded,
        "ocrAvailable": ocr.is_available,
        "ocrBackend": ocr.backend_name,
        "dbConnected": db_ok,
        "maxPages": settings.max_pages,
    }


def _materialize_from_db_if_missing(
    file_path: Path, user_id: str, document_id: str, file_type: str
) -> Path:
    """If local file isn't present on disk, fetch its BYTEA binary from NeonDB document_files."""
    if file_path.exists():
        return file_path
    data = get_postgres_store().get_document_file_bytes(user_id=user_id, document_id=document_id)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Uploaded document file not found in storage or database.",
        )
    file_path.parent.mkdir(parents=True, exist_ok=True)
    file_path.write_bytes(data)
    return file_path


@router.post("/extract", dependencies=[Depends(verify_service_secret)])
def extract_document(payload: ExtractRequest) -> Dict[str, Any]:
    file_path = _resolve_document_path(payload.filePath, payload.storageKey)
    file_path = _materialize_from_db_if_missing(
        file_path, payload.userId, payload.documentId, payload.fileType
    )

    manager = get_job_manager()
    job = manager.create_job(document_id=payload.documentId, user_id=payload.userId)

    if payload.runAsync:
        manager.submit_pipeline(
            job_id=job.jobId,
            file_path=file_path,
            file_type=payload.fileType,
            original_file_name=payload.originalFileName,
            max_pages=payload.maxPages,
            force_ocr=payload.forceOcr,
            only_pages=payload.onlyPages,
            chunk_size_tokens=payload.chunkSizeTokens,
            chunk_overlap_tokens=payload.chunkOverlapTokens,
            run_full_pipeline=payload.runFullPipeline,
        )
        return {
            "accepted": True,
            "jobId": job.jobId,
            "documentId": payload.documentId,
            "status": job.status.value,
        }

    return manager.run_pipeline_sync(
        job_id=job.jobId,
        file_path=file_path,
        file_type=payload.fileType,
        original_file_name=payload.originalFileName,
        max_pages=payload.maxPages,
        force_ocr=payload.forceOcr,
        only_pages=payload.onlyPages,
        chunk_size_tokens=payload.chunkSizeTokens,
        chunk_overlap_tokens=payload.chunkOverlapTokens,
        run_full_pipeline=payload.runFullPipeline,
    )


@router.post("/extract/retry", dependencies=[Depends(verify_service_secret)])
def retry_extract_document(payload: RetryExtractRequest) -> Dict[str, Any]:
    file_path = _resolve_document_path(payload.filePath, payload.storageKey)
    file_path = _materialize_from_db_if_missing(
        file_path, payload.userId, payload.documentId, payload.fileType
    )

    manager = get_job_manager()
    job = manager.create_job(document_id=payload.documentId, user_id=payload.userId)

    if payload.runAsync:
        manager.submit_pipeline(
            job_id=job.jobId,
            file_path=file_path,
            file_type=payload.fileType,
            original_file_name=payload.originalFileName,
            force_ocr=payload.forceOcr,
            only_pages=payload.failedPages,
            chunk_size_tokens=payload.chunkSizeTokens,
            chunk_overlap_tokens=payload.chunkOverlapTokens,
            run_full_pipeline=True,
        )
        return {
            "accepted": True,
            "jobId": job.jobId,
            "documentId": payload.documentId,
            "status": job.status.value,
        }

    return manager.run_pipeline_sync(
        job_id=job.jobId,
        file_path=file_path,
        file_type=payload.fileType,
        original_file_name=payload.originalFileName,
        force_ocr=payload.forceOcr,
        only_pages=payload.failedPages,
        chunk_size_tokens=payload.chunkSizeTokens,
        chunk_overlap_tokens=payload.chunkOverlapTokens,
        run_full_pipeline=True,
    )


@router.post("/chunk", dependencies=[Depends(verify_service_secret)])
def chunk_document(payload: ChunkRequest) -> Dict[str, Any]:
    chunks = chunk_pages(
        pages=payload.pages,
        chunk_size_tokens=payload.chunkSizeTokens,
        chunk_overlap_tokens=payload.chunkOverlapTokens,
    )
    return {
        "documentId": payload.documentId,
        "chunkCount": len(chunks),
        "chunks": [c.model_dump() for c in chunks],
    }


@router.post("/embed", dependencies=[Depends(verify_service_secret)])
def embed_texts(payload: EmbedRequest) -> Dict[str, Any]:
    embedder = get_embedding_service()
    try:
        vectors = embedder.embed_texts(payload.texts, normalize=payload.normalize)
    except Exception as exc:
        logger.exception("Embedding generation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Embedding generation failed: {exc}",
        ) from exc
    return {
        "model": embedder.model_name,
        "dimension": embedder.dimension,
        "count": len(vectors),
        "embeddings": vectors,
    }


@router.post("/retrieve", dependencies=[Depends(verify_service_secret)])
def retrieve_evidence(payload: RetrieveRequest) -> Dict[str, Any]:
    try:
        chunks, method = retrieve_chunks(payload)
    except Exception as exc:
        logger.exception("Retrieval failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Retrieval failed: {exc}",
        ) from exc

    return {
        "retrievalMethod": method,
        "count": len(chunks),
        "chunks": [c.model_dump() for c in chunks],
    }


@router.get("/jobs/{job_id}", response_model=JobStatusResponse, dependencies=[Depends(verify_service_secret)])
def get_job_status(job_id: str) -> JobStatusResponse:
    job = get_job_manager().get_job(job_id)
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job '{job_id}' not found.",
        )
    return job


@router.post("/knowledge/ingest", dependencies=[Depends(verify_service_secret)])
def ingest_knowledge(payload: KnowledgeIngestRequest) -> Dict[str, Any]:
    try:
        return ingest_knowledge_item(
            user_id=payload.userId,
            knowledge_item_id=payload.knowledgeItemId,
            knowledge_base_id=payload.knowledgeBaseId,
            title=payload.title,
            description=payload.description,
            content=payload.content,
            category=payload.category,
            tags=payload.tags,
            chunk_size_tokens=payload.chunkSizeTokens,
            chunk_overlap_tokens=payload.chunkOverlapTokens,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Knowledge ingestion failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Knowledge ingestion failed: {exc}",
        ) from exc


@router.post("/knowledge/retrieve", dependencies=[Depends(verify_service_secret)])
def retrieve_knowledge(payload: KnowledgeRetrieveRequest) -> Dict[str, Any]:
    try:
        chunks, method = retrieve_knowledge_chunks(
            user_id=payload.userId,
            query=payload.query,
            knowledge_base_ids=payload.knowledgeBaseIds,
            top_k=payload.topK,
            min_score=payload.minScore,
        )
        return {
            "retrievalMethod": method,
            "count": len(chunks),
            "chunks": chunks,
        }
    except Exception as exc:
        logger.exception("Knowledge retrieval failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Knowledge retrieval failed: {exc}",
        ) from exc


@router.post("/multi-rag/retrieve", dependencies=[Depends(verify_service_secret)])
def multi_rag_retrieve(payload: MultiRagRetrieveRequest) -> Dict[str, Any]:
    try:
        return run_multi_rag_retrieval(
            user_id=payload.userId,
            query=payload.query,
            requested_mode=payload.mode,
            document_ids=payload.documentIds,
            knowledge_base_ids=payload.knowledgeBaseIds,
            top_k=payload.topK,
            min_score=payload.minScore,
            has_any_knowledge=payload.hasAnyKnowledge,
        )
    except Exception as exc:
        logger.exception("Multi-RAG retrieval failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Multi-RAG retrieval failed: {exc}",
        ) from exc


@router.post("/multi-rag/verify", dependencies=[Depends(verify_service_secret)])
def verify_answer(payload: VerifyAnswerRequest) -> Dict[str, Any]:
    return verify_answer_grounding(
        answer=payload.answer,
        retrieved_chunks=payload.chunks,
        effective_source=payload.effectiveSource,
    )
