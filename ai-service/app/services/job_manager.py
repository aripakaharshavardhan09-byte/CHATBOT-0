from __future__ import annotations

import logging
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional

from app.config import get_settings
from app.embeddings.embedder import get_embedding_service
from app.extractors.docx_extractor import extract_docx
from app.extractors.pdf_extractor import build_extraction_report, extract_pdf
from app.ocr.ocr_engine import get_ocr_engine
from app.rag.chunker import chunk_pages
from app.schemas import (
    ExtractionReport,
    JobStatusResponse,
    PageResult,
    ProcessingStage,
)
from app.services.postgres_store import get_postgres_store

logger = logging.getLogger(__name__)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class JobManager:
    """Thread-pooled background pipeline runner so large 200-page docs never block HTTP requests."""

    def __init__(self, max_workers: int = 2) -> None:
        self._executor = ThreadPoolExecutor(max_workers=max_workers)
        self._jobs: Dict[str, JobStatusResponse] = {}
        self._lock = threading.Lock()

    def create_job(self, document_id: str, user_id: str) -> JobStatusResponse:
        job_id = str(uuid.uuid4())
        job = JobStatusResponse(
            jobId=job_id,
            documentId=document_id,
            userId=user_id,
            status=ProcessingStage.QUEUED,
            progress=0,
            message="Queued for document processing",
            updatedAt=_utc_now_iso(),
        )
        with self._lock:
            self._jobs[job_id] = job
            # Keep memory bounded
            if len(self._jobs) > 500:
                oldest = sorted(self._jobs.items(), key=lambda kv: kv[1].updatedAt)[:100]
                for k, _ in oldest:
                    self._jobs.pop(k, None)
        return job

    def get_job(self, job_id: str) -> Optional[JobStatusResponse]:
        with self._lock:
            return self._jobs.get(job_id)

    def _update(
        self,
        job_id: str,
        status: ProcessingStage,
        progress: int,
        message: str,
        current_page: int = 0,
        total_pages: int = 0,
        chunk_count: int = 0,
        report: Optional[ExtractionReport] = None,
        error: Optional[str] = None,
        sync_mongo: bool = True,
        page_texts: Optional[List[dict]] = None,
    ) -> JobStatusResponse:
        with self._lock:
            job = self._jobs[job_id]
            job.status = status
            job.progress = max(0, min(100, int(progress)))
            job.message = message
            if current_page:
                job.currentPage = current_page
            if total_pages:
                job.totalPages = total_pages
            if chunk_count:
                job.chunkCount = chunk_count
            if report is not None:
                job.extractionReport = report
            if error is not None:
                job.error = error
            job.updatedAt = _utc_now_iso()
            snapshot = job.model_copy(deep=True)

        if sync_mongo:
            try:
                get_postgres_store().update_document_status(
                    user_id=snapshot.userId,
                    document_id=snapshot.documentId,
                    status=status,
                    progress=snapshot.progress,
                    message=message,
                    report=report,
                    chunk_count=chunk_count if status in (ProcessingStage.INDEXING, ProcessingStage.COMPLETED) else None,
                    error=error,
                    page_texts=page_texts,
                )
            except Exception as exc:
                logger.warning("Failed syncing job %s state to MongoDB: %s", job_id, exc)

        return snapshot

    def submit_pipeline(
        self,
        job_id: str,
        file_path: Path,
        file_type: str,
        original_file_name: str,
        max_pages: Optional[int] = None,
        force_ocr: bool = False,
        only_pages: Optional[List[int]] = None,
        chunk_size_tokens: Optional[int] = None,
        chunk_overlap_tokens: Optional[int] = None,
        run_full_pipeline: bool = True,
    ) -> None:
        self._executor.submit(
            self.run_pipeline_sync,
            job_id,
            file_path,
            file_type,
            original_file_name,
            max_pages,
            force_ocr,
            only_pages,
            chunk_size_tokens,
            chunk_overlap_tokens,
            run_full_pipeline,
        )

    def run_pipeline_sync(
        self,
        job_id: str,
        file_path: Path,
        file_type: str,
        original_file_name: str,
        max_pages: Optional[int] = None,
        force_ocr: bool = False,
        only_pages: Optional[List[int]] = None,
        chunk_size_tokens: Optional[int] = None,
        chunk_overlap_tokens: Optional[int] = None,
        run_full_pipeline: bool = True,
    ) -> dict:
        settings = get_settings()
        job = self.get_job(job_id)
        if job is None:
            raise RuntimeError(f"Job {job_id} not found")

        last_reported_pct = -1
        last_sync_ts = 0.0

        def on_progress(curr: int, total: int, msg: str) -> None:
            import time

            nonlocal last_reported_pct, last_sync_ts
            stage = ProcessingStage.OCR_PROCESSING if "OCR" in msg else ProcessingStage.EXTRACTING
            pct = 5 + int((curr / max(1, total)) * 45)
            now = time.monotonic()
            should_sync = (curr == total) or (pct >= last_reported_pct + 12) or (now - last_sync_ts >= 1.5)
            if should_sync:
                last_reported_pct = pct
                last_sync_ts = now
            self._update(
                job_id,
                status=stage,
                progress=pct,
                message=msg,
                current_page=curr,
                total_pages=total,
                sync_mongo=should_sync,
            )

        try:
            self._update(
                job_id,
                status=ProcessingStage.EXTRACTING,
                progress=5,
                message=f"Starting extraction for {original_file_name}",
            )

            if file_type == "pdf":
                pages, report = extract_pdf(
                    file_path=file_path,
                    max_pages=max_pages,
                    force_ocr=force_ocr,
                    only_pages=only_pages,
                    progress_callback=on_progress,
                )
            elif file_type == "docx":
                pages, report = extract_docx(
                    file_path=file_path,
                    max_pages=max_pages,
                    progress_callback=on_progress,
                )
            else:
                raise ValueError(f"Unsupported file type: {file_type}")

            # If retrying a subset of pages, merge with previously extracted pages in MongoDB
            if only_pages and file_type == "pdf":
                store = get_postgres_store()
                existing_rows = store.get_existing_pages(job.userId, job.documentId)
                merged_map: Dict[int, PageResult] = {}
                for row in existing_rows:
                    merged_map[int(row["pageNumber"])] = PageResult(
                        pageNumber=int(row["pageNumber"]),
                        text=row.get("text", ""),
                        rawChars=int(row.get("charCount", len(row.get("text", "")))),
                        wordCount=int(row.get("wordCount", 0)),
                        sectionHeading=row.get("sectionHeading"),
                        extractionMethod=row.get("method", "pymupdf"),
                        isBlank=bool(row.get("isBlank", False)),
                        ocrRequired=bool(row.get("ocrRequired", False)),
                        ocrSucceeded=bool(row.get("ocrSucceeded", False)),
                        hasTables=bool(row.get("hasTables", False)),
                        error=row.get("error"),
                    )
                for p in pages:
                    merged_map[p.pageNumber] = p
                pages = [merged_map[k] for k in sorted(merged_map.keys())]
                report = build_extraction_report(
                    pages=pages,
                    total_pages=len(pages),
                    ocr_available=get_ocr_engine().is_available,
                    warnings=report.warnings,
                )

            page_texts_payload = [
                {
                    "pageNumber": p.pageNumber,
                    "text": p.text,
                    "charCount": p.rawChars,
                    "wordCount": p.wordCount,
                    "sectionHeading": p.sectionHeading,
                    "method": p.extractionMethod,
                    "isBlank": p.isBlank,
                    "ocrRequired": p.ocrRequired,
                    "ocrSucceeded": p.ocrSucceeded,
                    "hasTables": p.hasTables,
                    "error": p.error,
                }
                for p in pages
            ]

            if not run_full_pipeline:
                self._update(
                    job_id,
                    status=ProcessingStage.COMPLETED,
                    progress=100,
                    message="Extraction completed",
                    total_pages=report.totalPages,
                    report=report,
                    page_texts=page_texts_payload,
                )
                return {
                    "jobId": job_id,
                    "pages": [p.model_dump() for p in pages],
                    "extractionReport": report.model_dump(),
                }

            # If zero extractable words across entire document, mark failed clearly
            if report.totalWords == 0:
                err_msg = (
                    "No readable text could be extracted from this document. "
                    "It may be empty, corrupted, or scanned without OCR available."
                )
                self._update(
                    job_id,
                    status=ProcessingStage.FAILED,
                    progress=100,
                    message=err_msg,
                    total_pages=report.totalPages,
                    report=report,
                    error=err_msg,
                    page_texts=page_texts_payload,
                )
                return {
                    "jobId": job_id,
                    "status": ProcessingStage.FAILED.value,
                    "error": err_msg,
                    "extractionReport": report.model_dump(),
                }

            # Stage: Chunking
            self._update(
                job_id,
                status=ProcessingStage.CHUNKING,
                progress=52,
                message="Organizing pages into semantic chunks",
                total_pages=report.totalPages,
                report=report,
                page_texts=page_texts_payload,
            )
            chunks = chunk_pages(
                pages=pages,
                chunk_size_tokens=chunk_size_tokens or settings.chunk_size_tokens,
                chunk_overlap_tokens=chunk_overlap_tokens or settings.chunk_overlap_tokens,
            )

            # Stage: Generating Embeddings
            self._update(
                job_id,
                status=ProcessingStage.EMBEDDING,
                progress=68,
                message=f"Generating embeddings for {len(chunks)} chunk(s)",
                total_pages=report.totalPages,
                report=report,
                sync_mongo=True,
            )
            embedder = get_embedding_service()
            embeddings = embedder.embed_texts(
                [c.text for c in chunks],
                normalize=True,
                batch_size=settings.embedding_batch_size,
            )

            # Stage: Indexing in MongoDB
            self._update(
                job_id,
                status=ProcessingStage.INDEXING,
                progress=88,
                message=f"Storing and indexing {len(chunks)} chunk(s) in NeonDB pgvector",
                total_pages=report.totalPages,
                chunk_count=len(chunks),
                report=report,
            )
            stored_count = get_postgres_store().replace_document_chunks(
                user_id=job.userId,
                document_id=job.documentId,
                original_file_name=original_file_name,
                chunks=chunks,
                embeddings=embeddings,
            )

            completion_msg = (
                f"Ready ({stored_count} chunks indexed across {report.extractedPages} page(s))"
                if report.isComplete
                else (
                    f"Indexed {stored_count} chunks with {len(report.failedPages)} failed page(s). "
                    "Review extraction report or retry OCR."
                )
            )
            self._update(
                job_id,
                status=ProcessingStage.COMPLETED,
                progress=100,
                message=completion_msg,
                total_pages=report.totalPages,
                chunk_count=stored_count,
                report=report,
            )
            return {
                "jobId": job_id,
                "status": ProcessingStage.COMPLETED.value,
                "chunkCount": stored_count,
                "extractionReport": report.model_dump(),
            }
        except Exception as exc:
            logger.exception("Document pipeline failed for job %s: %s", job_id, exc)
            self._update(
                job_id,
                status=ProcessingStage.FAILED,
                progress=100,
                message=f"Processing failed: {exc}",
                error=str(exc),
            )
            return {
                "jobId": job_id,
                "status": ProcessingStage.FAILED.value,
                "error": str(exc),
            }


_job_manager: Optional[JobManager] = None


def get_job_manager() -> JobManager:
    global _job_manager
    if _job_manager is None:
        _job_manager = JobManager()
    return _job_manager
