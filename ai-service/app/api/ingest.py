import logging
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status

from app.schemas.ingest import IngestData, IngestRequest, IngestResponse
from app.services.ingestion_worker import enqueue_ingestion_job, get_ingestion_job

logger = logging.getLogger(__name__)

router = APIRouter(tags=["ingestion"])


@router.post(
    "/ingest",
    response_model=IngestResponse,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Enqueue background document ingestion (download, parse, chunk, embed, index)",
)
def ingest_document(payload: IngestRequest) -> IngestResponse:
    """Enqueue idempotent background ingestion and return 202 Accepted immediately."""
    job, deduplicated = enqueue_ingestion_job(payload, run_async=True)
    return IngestResponse(
        data=IngestData(
            job_id=job.job_id,
            document_id=job.document_id,
            company_id=job.company_id,
            chunk_count=job.chunk_count,
            status=job.status,
            stage=job.stage,
            attempt=max(1, job.attempt),
            max_attempts=job.max_attempts,
            deduplicated=deduplicated,
            error=job.error,
        ),
        meta={"timestamp": datetime.now(UTC).isoformat()},
    )


@router.get(
    "/ingest/status/{document_id}",
    response_model=IngestResponse,
    status_code=status.HTTP_200_OK,
    summary="Get background ingestion job stage and status for a document",
)
def get_ingest_status(document_id: str) -> IngestResponse:
    job = get_ingestion_job(document_id)
    if job is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active or recent ingestion job found for this document.",
        )
    return IngestResponse(
        data=IngestData(
            job_id=job.job_id,
            document_id=job.document_id,
            company_id=job.company_id,
            chunk_count=job.chunk_count,
            status=job.status,
            stage=job.stage,
            attempt=job.attempt,
            max_attempts=job.max_attempts,
            deduplicated=False,
            error=job.error,
        ),
        meta={"timestamp": job.updated_at},
    )
