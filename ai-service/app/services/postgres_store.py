from __future__ import annotations

import json
import logging
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List, Optional

import psycopg2
from psycopg2 import extras, pool

from app.config import get_settings
from app.schemas import ChunkItem, ExtractionReport, ProcessingStage

logger = logging.getLogger(__name__)


def format_pgvector(vec: List[float]) -> str:
    """Format a Python float list into pgvector text literal '[0.1,0.2,...]'."""
    return "[" + ",".join(f"{float(v):.8f}" for v in vec) + "]"


class PostgresStore:
    """
    NeonDB PostgreSQL + pgvector client with stale-connection recovery.
    Neon serverless poolers close idle TCP/SSL sockets; borrowing validates health
    and transparently discards/replaces dead connections.
    """

    def __init__(self) -> None:
        self._pool: Optional[pool.ThreadedConnectionPool] = None

    def _ensure_pool(self) -> pool.ThreadedConnectionPool:
        if self._pool is not None and not self._pool.closed:
            return self._pool
        settings = get_settings()
        if not settings.database_url:
            raise RuntimeError("DATABASE_URL is not configured for the AI service.")
        self._pool = pool.ThreadedConnectionPool(
            minconn=1,
            maxconn=10,
            dsn=settings.database_url,
            connect_timeout=10,
            keepalives=1,
            keepalives_idle=30,
            keepalives_interval=10,
            keepalives_count=5,
        )
        return self._pool

    def _get_live_conn(self) -> Any:
        p = self._ensure_pool()
        for _ in range(3):
            conn = p.getconn()
            if conn.closed:
                p.putconn(conn, close=True)
                continue
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
                conn.rollback()
                return conn
            except (psycopg2.OperationalError, psycopg2.InterfaceError) as exc:
                logger.info("Discarding stale NeonDB connection from pool: %s", exc)
                try:
                    p.putconn(conn, close=True)
                except Exception:
                    pass
        # Final fallback: fresh direct connection pooled or standalone
        settings = get_settings()
        return psycopg2.connect(
            dsn=settings.database_url,
            connect_timeout=10,
            keepalives=1,
            keepalives_idle=30,
            keepalives_interval=10,
            keepalives_count=5,
        )

    @contextmanager
    def connection(self) -> Iterator[Any]:
        p = self._ensure_pool()
        conn = self._get_live_conn()
        broken = False
        try:
            yield conn
            if not conn.closed:
                conn.commit()
        except (psycopg2.OperationalError, psycopg2.InterfaceError):
            broken = True
            if not conn.closed:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        except Exception:
            if not conn.closed:
                try:
                    conn.rollback()
                except Exception:
                    pass
            raise
        finally:
            try:
                if broken or conn.closed:
                    p.putconn(conn, close=True)
                else:
                    p.putconn(conn)
            except Exception:
                # Standalone fallback connection not owned by pool
                try:
                    conn.close()
                except Exception:
                    pass

    @property
    def is_connected(self) -> bool:
        try:
            with self.connection() as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1")
            return True
        except Exception:
            return False

    def close(self) -> None:
        if self._pool is not None:
            try:
                self._pool.closeall()
            except Exception:
                pass
            self._pool = None

    def replace_document_chunks(
        self,
        user_id: str,
        document_id: str,
        original_file_name: str,
        chunks: List[ChunkItem],
        embeddings: List[List[float]],
    ) -> int:
        if len(chunks) != len(embeddings):
            raise ValueError("Chunks and embeddings count mismatch.")

        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "DELETE FROM document_chunks WHERE user_id = %s::uuid AND document_id = %s::uuid",
                    (user_id, document_id),
                )
                if not chunks:
                    return 0

                rows = [
                    (
                        user_id,
                        document_id,
                        original_file_name,
                        chunk.chunkIndex,
                        chunk.text,
                        chunk.tokenCount,
                        chunk.pageNumbers,
                        chunk.sectionHeading,
                        format_pgvector(emb),
                        json.dumps(chunk.metadata or {}),
                    )
                    for chunk, emb in zip(chunks, embeddings)
                ]

                extras.execute_values(
                    cur,
                    """
                    INSERT INTO document_chunks
                        (user_id, document_id, original_file_name, chunk_index, text,
                         token_count, page_numbers, section_heading, embedding, metadata)
                    VALUES %s
                    """,
                    rows,
                    template="(%s::uuid, %s::uuid, %s, %s, %s, %s, %s::int[], %s, %s::vector, %s::jsonb)",
                    page_size=100,
                )
        return len(chunks)

    def update_document_status(
        self,
        user_id: str,
        document_id: str,
        status: ProcessingStage,
        progress: int,
        message: str = "",
        report: Optional[ExtractionReport] = None,
        chunk_count: Optional[int] = None,
        error: Optional[str] = None,
        page_texts: Optional[List[Dict[str, Any]]] = None,
    ) -> None:
        set_clauses: List[str] = [
            "processing_status = %s",
            "processing_progress = %s",
            "processing_message = %s",
            "updated_at = NOW()",
        ]
        params: List[Any] = [status.value, max(0, min(100, int(progress))), message]

        if report is not None:
            set_clauses.extend(
                [
                    "total_pages = %s",
                    "extracted_pages = %s",
                    "failed_pages = %s::jsonb",
                    "total_words = %s",
                    "total_characters = %s",
                    "extraction_report = %s::jsonb",
                ]
            )
            params.extend(
                [
                    report.totalPages,
                    report.extractedPages,
                    json.dumps(report.failedPages),
                    report.totalWords,
                    report.totalCharacters,
                    json.dumps(report.model_dump()),
                ]
            )

        if chunk_count is not None:
            set_clauses.append("chunk_count = %s")
            params.append(int(chunk_count))

        if error is not None:
            set_clauses.append("processing_error = %s")
            params.append(error)
        elif status == ProcessingStage.COMPLETED:
            set_clauses.append("processing_error = NULL")

        params.extend([document_id, user_id])

        with self.connection() as conn:
            with conn.cursor() as cur:
                if page_texts is not None:
                    cur.execute(
                        "DELETE FROM document_pages WHERE user_id = %s::uuid AND document_id = %s::uuid",
                        (user_id, document_id),
                    )
                    if page_texts:
                        page_rows = [
                            (
                                user_id,
                                document_id,
                                int(pt["pageNumber"]),
                                pt.get("text", ""),
                                int(pt.get("charCount", 0)),
                                int(pt.get("wordCount", 0)),
                                pt.get("sectionHeading"),
                                pt.get("method", "pymupdf"),
                                bool(pt.get("isBlank", False)),
                                bool(pt.get("ocrRequired", False)),
                                bool(pt.get("ocrSucceeded", False)),
                                bool(pt.get("hasTables", False)),
                                pt.get("error"),
                            )
                            for pt in page_texts
                        ]
                        extras.execute_values(
                            cur,
                            """
                            INSERT INTO document_pages
                                (user_id, document_id, page_number, text, char_count, word_count,
                                 section_heading, method, is_blank, ocr_required, ocr_succeeded,
                                 has_tables, error)
                            VALUES %s
                            """,
                            page_rows,
                            template="(%s::uuid, %s::uuid, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                            page_size=100,
                        )

                sql = f"UPDATE documents SET {', '.join(set_clauses)} WHERE id = %s::uuid AND user_id = %s::uuid"
                cur.execute(sql, params)

    def get_existing_pages(self, user_id: str, document_id: str) -> List[Dict[str, Any]]:
        with self.connection() as conn:
            with conn.cursor(cursor_factory=extras.RealDictCursor) as cur:
                cur.execute(
                    """
                    SELECT page_number AS "pageNumber",
                           text,
                           char_count AS "charCount",
                           word_count AS "wordCount",
                           section_heading AS "sectionHeading",
                           method,
                           is_blank AS "isBlank",
                           ocr_required AS "ocrRequired",
                           ocr_succeeded AS "ocrSucceeded",
                           has_tables AS "hasTables",
                           error
                    FROM document_pages
                    WHERE user_id = %s::uuid AND document_id = %s::uuid
                    ORDER BY page_number ASC
                    """,
                    (user_id, document_id),
                )
                return [dict(r) for r in cur.fetchall()]


    def get_document_file_bytes(self, user_id: str, document_id: str) -> Optional[bytes]:
        with self.connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT content FROM document_files WHERE document_id = %s::uuid AND user_id = %s::uuid",
                    (document_id, user_id),
                )
                row = cur.fetchone()
                if not row or row[0] is None:
                    return None
                return bytes(row[0])


_store_instance: Optional[PostgresStore] = None


def get_postgres_store() -> PostgresStore:
    global _store_instance
    if _store_instance is None:
        _store_instance = PostgresStore()
    return _store_instance
