from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app

client = TestClient(app)


def test_ingest_document_endpoint():
    mock_file_content = (
        b"WorkMesh Technologies Code of Conduct.\nEmployees must act with integrity."
    )

    with (
        patch("app.api.ingest.download_object", return_value=mock_file_content),
        patch("app.api.ingest.generate_embeddings", return_value=[[0.05] * 768]),
        patch("app.api.ingest.get_engine"),
        patch("app.api.ingest.Session"),
    ):
        payload = {
            "document_id": "doc_test_123",
            "company_id": "company_test_abc",
            "storage_key": "documents/company_test_abc/123-test.txt",
            "file_name": "test.txt",
        }

        response = client.post("/api/v1/ingest", json=payload)

        assert response.status_code == 200
        data = response.json()
        assert data["data"]["document_id"] == "doc_test_123"
        assert data["data"]["company_id"] == "company_test_abc"
        assert data["data"]["status"] == "READY"
        assert data["data"]["chunk_count"] >= 1
        assert "timestamp" in data["meta"]


def test_ingest_fails_closed_when_embeddings_unavailable():
    mock_file_content = (
        b"WorkMesh Technologies Code of Conduct.\nEmployees must act with integrity."
    )
    mock_session = MagicMock()
    mock_session_cm = MagicMock()
    mock_session_cm.__enter__.return_value = mock_session

    with (
        patch.object(settings, "gemini_api_key", ""),
        patch("app.api.ingest.download_object", return_value=mock_file_content),
        patch("app.api.ingest.get_engine"),
        patch("app.api.ingest.Session", return_value=mock_session_cm),
    ):
        payload = {
            "document_id": "doc_fail_123",
            "company_id": "company_test_abc",
            "storage_key": "documents/company_test_abc/123-test.txt",
            "file_name": "test.txt",
        }

        response = client.post("/api/v1/ingest", json=payload)

        assert response.status_code == 503
        assert "GEMINI_API_KEY" in response.json()["detail"]

        executed_sql = " ".join(str(call.args[0]) for call in mock_session.execute.call_args_list)
        assert "FAILED" in executed_sql
        assert "READY" not in executed_sql
