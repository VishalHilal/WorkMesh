from unittest.mock import MagicMock, patch

import httpx
import pytest

from app.core.config import settings
from app.services.embeddings import (
    EmbeddingError,
    generate_embeddings,
    validate_embedding_config,
)


def test_generate_embeddings_empty():
    assert generate_embeddings([]) == []


def test_generate_embeddings_fails_closed_without_key():
    with (
        patch.object(settings, "gemini_api_key", ""),
        pytest.raises(EmbeddingError, match="GEMINI_API_KEY"),
    ):
        generate_embeddings(["Sample document text"])


def test_validate_embedding_config_rejects_missing_key_and_bad_dimension():
    with (
        patch.object(settings, "gemini_api_key", "   "),
        pytest.raises(EmbeddingError, match="GEMINI_API_KEY"),
    ):
        validate_embedding_config()

    with (
        patch.object(settings, "gemini_api_key", "mock-key"),
        patch.object(settings, "embedding_dimension", 0),
        pytest.raises(EmbeddingError, match="EMBEDDING_DIMENSION"),
    ):
        validate_embedding_config()


def test_generate_embeddings_batch_success():
    mock_response = MagicMock()
    mock_response.status_code = 200
    mock_response.json.return_value = {
        "embeddings": [
            {"values": [0.05] * 768},
            {"values": [-0.02] * 768},
        ]
    }

    with (
        patch.object(settings, "gemini_api_key", "mock-test-gemini-key"),
        patch("httpx.Client.post", return_value=mock_response),
    ):
        texts = [
            "WorkMesh AI enterprise document search",
            "Employee onboarding and security handbook",
        ]
        embeddings = generate_embeddings(texts)

        assert len(embeddings) == 2
        assert len(embeddings[0]) == 768
        assert len(embeddings[1]) == 768
        assert embeddings[0][0] == 0.05
        assert embeddings[1][0] == -0.02


def test_generate_embeddings_individual_fallback():
    # Simulate batch endpoint returning 404, fallback to individual embedContent
    batch_resp = MagicMock()
    batch_resp.status_code = 404

    single_resp = MagicMock()
    single_resp.status_code = 200
    single_resp.json.return_value = {"embedding": {"values": [0.12] * 768}}

    def side_effect(url, **kwargs):
        if "batchEmbedContents" in url:
            return batch_resp
        return single_resp

    with (
        patch.object(settings, "gemini_api_key", "mock-test-gemini-key"),
        patch("httpx.Client.post", side_effect=side_effect),
    ):
        embeddings = generate_embeddings(["Individual chunk test"])
        assert len(embeddings) == 1
        assert len(embeddings[0]) == 768
        assert embeddings[0][0] == 0.12


def test_generate_embeddings_rejects_malformed_and_zero_vectors():
    batch_resp = MagicMock()
    batch_resp.status_code = 404

    wrong_dim_resp = MagicMock()
    wrong_dim_resp.status_code = 200
    wrong_dim_resp.json.return_value = {"embedding": {"values": [0.1] * 10}}

    zero_vec_resp = MagicMock()
    zero_vec_resp.status_code = 200
    zero_vec_resp.json.return_value = {"embedding": {"values": [0.0] * 768}}

    with (
        patch.object(settings, "gemini_api_key", "mock-test-gemini-key"),
        patch("httpx.Client.post", side_effect=[batch_resp, wrong_dim_resp]),
        pytest.raises(EmbeddingError, match="expected dimension 768"),
    ):
        generate_embeddings(["Malformed dim test"])

    with (
        patch.object(settings, "gemini_api_key", "mock-test-gemini-key"),
        patch("httpx.Client.post", side_effect=[batch_resp, zero_vec_resp]),
        pytest.raises(EmbeddingError, match="all-zero vector"),
    ):
        generate_embeddings(["Zero vector test"])


def test_generate_embeddings_api_failure_does_not_leak_key():
    secret = "super-secret-gemini-key"
    req = httpx.Request("POST", f"https://example.com?key={secret}")
    err_resp = httpx.Response(500, request=req)
    batch_fail = MagicMock(status_code=500)

    with (
        patch.object(settings, "gemini_api_key", secret),
        patch("time.sleep"),
        patch("httpx.Client.post", side_effect=[batch_fail, err_resp, err_resp, err_resp, err_resp]),
        pytest.raises(EmbeddingError) as exc_info,
    ):
        generate_embeddings(["API failure test"])

    assert secret not in str(exc_info.value)
