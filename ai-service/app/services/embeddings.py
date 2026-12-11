import logging
import math
import time
from typing import Any

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

MAX_RETRIES = 3
INITIAL_BACKOFF = 1.0


class EmbeddingError(RuntimeError):
    """Raised when embedding configuration is invalid or embedding generation fails."""


def validate_embedding_config() -> None:
    """Validate that required embedding settings are configured."""
    if not (settings.gemini_api_key or "").strip():
        raise EmbeddingError("GEMINI_API_KEY is not configured; cannot generate embeddings.")
    if not (settings.gemini_embedding_model or "").strip():
        raise EmbeddingError("GEMINI_EMBEDDING_MODEL is not configured.")
    if settings.embedding_dimension <= 0:
        raise EmbeddingError("EMBEDDING_DIMENSION must be a positive integer.")


def _validate_single_vector(vec: Any, expected_dim: int) -> list[float]:
    if not isinstance(vec, list) or len(vec) != expected_dim:
        actual = len(vec) if isinstance(vec, list) else type(vec).__name__
        raise EmbeddingError(
            f"Malformed embedding vector: expected dimension {expected_dim}, got {actual}."
        )
    normalized: list[float] = []
    for val in vec:
        if isinstance(val, bool) or not isinstance(val, (int, float)):
            raise EmbeddingError("Malformed embedding vector: non-numeric value encountered.")
        fval = float(val)
        if not math.isfinite(fval):
            raise EmbeddingError("Malformed embedding vector: non-finite value encountered.")
        normalized.append(fval)
    if all(v == 0.0 for v in normalized):
        raise EmbeddingError("Malformed embedding vector: received all-zero vector.")
    return normalized


def _validate_vectors(vectors: Any, expected_count: int, expected_dim: int) -> list[list[float]]:
    if not isinstance(vectors, list) or len(vectors) != expected_count:
        actual = len(vectors) if isinstance(vectors, list) else type(vectors).__name__
        raise EmbeddingError(
            f"Malformed embedding batch: expected {expected_count} vectors, got {actual}."
        )
    return [_validate_single_vector(v, expected_dim) for v in vectors]


def _embed_single_with_retry(
    client: httpx.Client,
    text: str,
    model: str,
    dimensions: int,
    api_key: str,
    base_url: str,
) -> list[float]:
    """Generate a single embedding with exponential backoff on HTTP 429."""
    url = f"{base_url}/models/{model}:embedContent?key={api_key}"
    payload = {
        "model": f"models/{model}",
        "content": {"parts": [{"text": text}]},
        "outputDimensionality": dimensions,
    }

    backoff = INITIAL_BACKOFF
    for attempt in range(MAX_RETRIES + 1):
        try:
            response = client.post(url, json=payload)
            if response.status_code == 429:
                if attempt < MAX_RETRIES:
                    logger.warning(
                        "Gemini embedding rate limit 429 hit, retrying in %.1fs (attempt %d/%d)",
                        backoff,
                        attempt + 1,
                        MAX_RETRIES,
                    )
                    time.sleep(backoff)
                    backoff *= 2
                    continue
                response.raise_for_status()

            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict) or "embedding" not in data or not isinstance(data["embedding"], dict):
                raise EmbeddingError("Malformed Gemini embedding response: missing 'embedding' object.")
            return _validate_single_vector(data["embedding"].get("values"), dimensions)
        except httpx.HTTPStatusError as exc:
            if attempt == MAX_RETRIES:
                raise EmbeddingError(
                    f"Gemini embedding API returned HTTP {exc.response.status_code}."
                ) from exc
            time.sleep(backoff)
            backoff *= 2
        except httpx.RequestError as exc:
            if attempt == MAX_RETRIES:
                raise EmbeddingError(
                    f"Gemini embedding API request failed: {type(exc).__name__}."
                ) from exc
            time.sleep(backoff)
            backoff *= 2
        except ValueError as exc:
            raise EmbeddingError("Malformed JSON in Gemini embedding response.") from exc

    raise EmbeddingError("Failed to generate embedding after retries.")


def generate_embeddings(texts: list[str]) -> list[list[float]]:
    """Compute 768-dimensional dense vector embeddings using Google Gemini gemini-embedding-2.

    Attempts batchEmbedContents first; falls back to individual embedContent with
    exponential backoff retry on HTTP 429 rate limits.
    """
    if not texts:
        return []

    validate_embedding_config()

    model = settings.gemini_embedding_model
    dimensions = settings.embedding_dimension
    api_key = settings.gemini_api_key.strip()
    base_url = settings.gemini_api_base_url

    batch_url = f"{base_url}/models/{model}:batchEmbedContents?key={api_key}"
    batch_payload = {
        "requests": [
            {
                "model": f"models/{model}",
                "content": {"parts": [{"text": text}]},
                "outputDimensionality": dimensions,
            }
            for text in texts
        ]
    }

    with httpx.Client(timeout=30.0) as client:
        # Try batch endpoint first
        try:
            response = client.post(batch_url, json=batch_payload)
            if response.status_code == 200:
                data = response.json()
                raw_items = data["embeddings"] if isinstance(data, dict) else None
                if not isinstance(raw_items, list):
                    raise EmbeddingError("Malformed batch embedding response: missing 'embeddings' list.")
                raw_vectors = [
                    item.get("values") if isinstance(item, dict) else None
                    for item in raw_items
                ]
                return _validate_vectors(raw_vectors, len(texts), dimensions)
            logger.info(
                "Batch embedding returned status %d; falling back to individual calls.",
                response.status_code,
            )
        except (httpx.HTTPError, KeyError, TypeError, ValueError, EmbeddingError) as exc:
            logger.info("Batch embedding failed (%s); falling back to individual calls.", type(exc).__name__)

        # Fallback: process individually with retry & backoff
        results: list[list[float]] = []
        for text in texts:
            vec = _embed_single_with_retry(
                client=client,
                text=text,
                model=model,
                dimensions=dimensions,
                api_key=api_key,
                base_url=base_url,
            )
            results.append(vec)
        return results
