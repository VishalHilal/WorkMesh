from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.schemas.ingest import IngestRequest
from app.services.ingestion_worker import (
    clear_ingestion_jobs,
    enqueue_ingestion_job,
    get_ingestion_job,
    process_ingestion_job,
)

client = TestClient(app)


def setup_function() -> None:
    clear_ingestion_jobs()


def test_ingest_document_endpoint_enqueues_background_job() -> None:
    payload = {
        "document_id": "doc_test_123",
        "company_id": "company_test_abc",
        "storage_key": "documents/company_test_abc/123-test.txt",
        "file_name": "test.txt",
    }

    with patch("app.api.ingest.enqueue_ingestion_job") as enqueue_mock:
        from app.services.ingestion_worker import IngestionJob

        enqueue_mock.return_value = (
            IngestionJob(
                job_id="job-1",
                document_id="doc_test_123",
                company_id="company_test_abc",
                status="QUEUED",
                stage="QUEUED",
            ),
            False,
        )
        response = client.post("/api/v1/ingest", json=payload)

    assert response.status_code == 202
    data = response.json()
    assert data["data"]["job_id"] == "job-1"
    assert data["data"]["document_id"] == "doc_test_123"
    assert data["data"]["status"] == "QUEUED"
    assert data["data"]["stage"] == "QUEUED"
    assert data["data"]["deduplicated"] is False


def test_enqueue_ingestion_job_is_idempotent_while_active() -> None:
    req = IngestRequest(
        document_id="doc_dup_1",
        company_id="company_test_abc",
        storage_key="documents/company_test_abc/dup.txt",
        file_name="dup.txt",
    )

    with patch("app.services.ingestion_worker._executor.submit") as submit_mock:
        first_job, first_dup = enqueue_ingestion_job(req, run_async=True)
        second_job, second_dup = enqueue_ingestion_job(req, run_async=True)

    assert first_dup is False
    assert second_dup is True
    assert second_job.job_id == first_job.job_id
    submit_mock.assert_called_once()


def test_process_ingestion_job_retries_with_backoff_and_succeeds() -> None:
    mock_file_content = (
        b"WorkMesh Technologies Code of Conduct.\nEmployees must act with integrity."
    )
    req = IngestRequest(
        document_id="doc_retry_1",
        company_id="company_test_abc",
        storage_key="documents/company_test_abc/retry.txt",
        file_name="retry.txt",
    )

    with (
        patch("app.services.ingestion_worker._executor.submit"),
        patch("app.services.ingestion_worker.time.sleep") as sleep_mock,
        patch("app.services.ingestion_worker.download_object", return_value=mock_file_content),
        patch(
            "app.services.ingestion_worker.generate_embeddings",
            side_effect=[
                RuntimeError("Transient 429"),
                RuntimeError("Transient 503"),
                [[0.05] * 768],
            ],
        ),
        patch("app.services.ingestion_worker.get_engine"),
        patch("app.services.ingestion_worker.Session"),
    ):
        enqueue_ingestion_job(req, run_async=True)
        job = process_ingestion_job(req, max_attempts=3, initial_backoff=1.0)

    assert job.status == "READY"
    assert job.stage == "COMPLETED"
    assert job.attempt == 3
    assert job.chunk_count >= 1
    assert sleep_mock.call_count == 2
    assert sleep_mock.call_args_list[0].args[0] == 1.0
    assert sleep_mock.call_args_list[1].args[0] == 2.0


def test_process_ingestion_job_marks_failed_after_max_attempts() -> None:
    mock_file_content = (
        b"WorkMesh Technologies Code of Conduct.\nEmployees must act with integrity."
    )
    req = IngestRequest(
        document_id="doc_fail_123",
        company_id="company_test_abc",
        storage_key="documents/company_test_abc/fail.txt",
        file_name="fail.txt",
    )
    mock_session = MagicMock()
    mock_session_cm = MagicMock()
    mock_session_cm.__enter__.return_value = mock_session

    with (
        patch.object(settings, "gemini_api_key", ""),
        patch("app.services.ingestion_worker._executor.submit"),
        patch("app.services.ingestion_worker.time.sleep"),
        patch("app.services.ingestion_worker.download_object", return_value=mock_file_content),
        patch("app.services.ingestion_worker.get_engine"),
        patch("app.services.ingestion_worker.Session", return_value=mock_session_cm),
    ):
        enqueue_ingestion_job(req, run_async=True)
        job = process_ingestion_job(req, max_attempts=2, initial_backoff=0.1)

    assert job.status == "FAILED"
    assert job.stage == "FAILED"
    assert job.attempt == 2
    assert "GEMINI_API_KEY" in (job.error or "")

    statuses = [
        call.args[1].get("status")
        for call in mock_session.execute.call_args_list
        if len(call.args) > 1 and isinstance(call.args[1], dict)
    ]
    assert "FAILED" in statuses
    assert "READY" not in statuses


def test_get_ingest_status_endpoint() -> None:
    req = IngestRequest(
        document_id="doc_status_1",
        company_id="company_test_abc",
        storage_key="documents/company_test_abc/status.txt",
        file_name="status.txt",
    )
    with patch("app.services.ingestion_worker._executor.submit"):
        enqueue_ingestion_job(req, run_async=True)

    res = client.get("/api/v1/ingest/status/doc_status_1")
    assert res.status_code == 200
    assert res.json()["data"]["stage"] == "QUEUED"

    missing = client.get("/api/v1/ingest/status/nonexistent_doc")
    assert missing.status_code == 404
    assert get_ingestion_job("nonexistent_doc") is None
