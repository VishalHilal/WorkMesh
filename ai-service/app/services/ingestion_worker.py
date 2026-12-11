"""Reliable background document ingestion worker with stage tracking, retries, and idempotency."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_engine
from app.models.chunk import DocumentChunk
from app.services.chunker import chunk_text
from app.services.embeddings import _validate_vectors, generate_embeddings
from app.services.parser import parse_document
from app.services.storage import download_object

if TYPE_CHECKING:
    from app.schemas.ingest import IngestRequest

logger = logging.getLogger(__name__)

MAX_INGEST_ATTEMPTS = 3
INITIAL_RETRY_BACKOFF_SECONDS = 1.0


@dataclass
class IngestionJob:
    job_id: str
    document_id: str
    company_id: str
    status: str = "QUEUED"
    stage: str = "QUEUED"
    attempt: int = 0
    max_attempts: int = MAX_INGEST_ATTEMPTS
    chunk_count: int = 0
    error: str | None = None
    updated_at: str = field(default_factory=lambda: datetime.now(UTC).isoformat())


_jobs_lock = threading.Lock()
_jobs_by_doc: dict[str, IngestionJob] = {}
_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="ingest-worker")


def _update_job(document_id: str, **changes: object) -> IngestionJob | None:
    with _jobs_lock:
        job = _jobs_by_doc.get(document_id)
        if job is None:
            return None
        for key, value in changes.items():
            setattr(job, key, value)
        job.updated_at = datetime.now(UTC).isoformat()
        return IngestionJob(**job.__dict__)


def get_ingestion_job(document_id: str) -> IngestionJob | None:
    with _jobs_lock:
        job = _jobs_by_doc.get(document_id)
        return IngestionJob(**job.__dict__) if job is not None else None


def clear_ingestion_jobs() -> None:
    """Reset in-memory job registry (used in unit tests)."""
    with _jobs_lock:
        _jobs_by_doc.clear()


def _set_document_status(
    document_id: str,
    status_value: str,
    chunk_count: int | None = None,
    error_message: str | None = None,
) -> None:
    try:
        engine = get_engine()
        with Session(engine) as session:
            if chunk_count is not None:
                session.execute(
                    text(
                        'UPDATE documents SET status = :status, "chunkCount" = :count, '
                        '"updatedAt" = NOW() WHERE id = :id'
                    ),
                    {"status": status_value, "count": chunk_count, "id": document_id},
                )
            elif error_message is not None:
                session.execute(
                    text(
                        'UPDATE documents SET status = :status, "errorMessage" = :err, '
                        '"updatedAt" = NOW() WHERE id = :id'
                    ),
                    {"status": status_value, "err": error_message[:500], "id": document_id},
                )
            else:
                session.execute(
                    text(
                        'UPDATE documents SET status = :status, "updatedAt" = NOW() WHERE id = :id'
                    ),
                    {"status": status_value, "id": document_id},
                )
            session.commit()
    except Exception as db_err:  # noqa: BLE001
        logger.warning("Could not update document %s status to %s: %s", document_id, status_value, db_err)


def run_ingestion_once(payload: IngestRequest) -> int:
    """Execute one full ingestion pass (download -> parse -> chunk -> embed -> index)."""
    doc_id = payload.document_id
    _update_job(doc_id, status="PROCESSING", stage="DOWNLOADING", error=None)
    _set_document_status(doc_id, "PROCESSING")

    content_bytes = download_object(payload.storage_key)

    _update_job(doc_id, stage="PARSING")
    extracted_text = parse_document(payload.file_name, content_bytes)

    _update_job(doc_id, stage="CHUNKING")
    chunks = chunk_text(extracted_text)

    if not chunks:
        _set_document_status(doc_id, "READY", chunk_count=0)
        _update_job(doc_id, status="READY", stage="COMPLETED", chunk_count=0)
        return 0

    _update_job(doc_id, stage="EMBEDDING")
    texts = [c["content"] for c in chunks]
    embeddings = _validate_vectors(
        generate_embeddings(texts),
        expected_count=len(chunks),
        expected_dim=settings.embedding_dimension,
    )

    _update_job(doc_id, stage="INDEXING")
    engine = get_engine()
    with Session(engine) as session:
        session.query(DocumentChunk).filter(
            DocumentChunk.document_id == doc_id
        ).delete()

        for chunk_data, emb in zip(chunks, embeddings, strict=True):
            session.add(
                DocumentChunk(
                    document_id=doc_id,
                    company_id=payload.company_id,
                    chunk_index=chunk_data["chunk_index"],
                    content=chunk_data["content"],
                    token_count=chunk_data["token_count"],
                    embedding=emb,
                )
            )

        session.execute(
            text(
                'UPDATE documents SET status = \'READY\', "chunkCount" = :count, '
                '"updatedAt" = NOW() WHERE id = :id'
            ),
            {"count": len(chunks), "id": doc_id},
        )
        session.commit()

    _update_job(doc_id, status="READY", stage="COMPLETED", chunk_count=len(chunks))
    logger.info("Successfully ingested document %s (%d chunks)", doc_id, len(chunks))
    return len(chunks)


def process_ingestion_job(
    payload: IngestRequest,
    max_attempts: int = MAX_INGEST_ATTEMPTS,
    initial_backoff: float = INITIAL_RETRY_BACKOFF_SECONDS,
) -> IngestionJob:
    """Run ingestion with bounded retries and exponential backoff."""
    backoff = initial_backoff
    last_err: Exception | None = None

    for attempt in range(1, max_attempts + 1):
        _update_job(payload.document_id, attempt=attempt, max_attempts=max_attempts)
        try:
            run_ingestion_once(payload)
            job = get_ingestion_job(payload.document_id)
            assert job is not None
            return job
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            logger.warning(
                "Ingestion attempt %d/%d failed for document %s: %s",
                attempt,
                max_attempts,
                payload.document_id,
                exc,
            )
            if attempt < max_attempts:
                _update_job(
                    payload.document_id,
                    status="PROCESSING",
                    stage="RETRY_WAIT",
                    error=str(exc)[:500],
                )
                time.sleep(backoff)
                backoff *= 2

    err_text = str(last_err)[:500] if last_err else "Ingestion failed."
    _set_document_status(payload.document_id, "FAILED", error_message=err_text)
    _update_job(
        payload.document_id,
        status="FAILED",
        stage="FAILED",
        error=err_text,
    )
    job = get_ingestion_job(payload.document_id)
    assert job is not None
    return job


def enqueue_ingestion_job(
    payload: IngestRequest,
    run_async: bool = True,
) -> tuple[IngestionJob, bool]:
    """Enqueue background ingestion idempotently; returns (job, deduplicated)."""
    with _jobs_lock:
        existing = _jobs_by_doc.get(payload.document_id)
        if existing and existing.status in {"QUEUED", "PROCESSING"}:
            return IngestionJob(**existing.__dict__), True

        job = IngestionJob(
            job_id=str(uuid.uuid4()),
            document_id=payload.document_id,
            company_id=payload.company_id,
            status="QUEUED",
            stage="QUEUED",
            attempt=0,
            max_attempts=MAX_INGEST_ATTEMPTS,
        )
        _jobs_by_doc[payload.document_id] = job
        snapshot = IngestionJob(**job.__dict__)

    if run_async:
        _executor.submit(process_ingestion_job, payload)
    else:
        process_ingestion_job(payload)
        updated = get_ingestion_job(payload.document_id)
        if updated is not None:
            snapshot = updated

    return snapshot, False
