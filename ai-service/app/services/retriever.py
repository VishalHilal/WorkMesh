import logging
import re

from langsmith import traceable
from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.chunk import DocumentChunk
from app.schemas.retrieve import ChunkMatch
from app.services.embeddings import generate_embeddings

logger = logging.getLogger(__name__)

_TOKEN_RE = re.compile(r"[a-z0-9_-]+", re.IGNORECASE)


def reciprocal_rank_fusion(
    dense_matches: list[ChunkMatch],
    lexical_matches: list[ChunkMatch],
    k: int = 60,
    top_k: int = 5,
) -> list[ChunkMatch]:
    """Fuse dense vector and lexical keyword rankings via Reciprocal Rank Fusion (RRF)."""
    if not dense_matches and not lexical_matches:
        return []
    if not lexical_matches:
        return dense_matches[:top_k]
    if not dense_matches:
        return lexical_matches[:top_k]

    rrf_scores: dict[str, float] = {}
    best_match: dict[str, ChunkMatch] = {}

    for rank, match in enumerate(dense_matches, start=1):
        rrf_scores[match.chunk_id] = rrf_scores.get(match.chunk_id, 0.0) + 1.0 / (k + rank)
        best_match[match.chunk_id] = match

    for rank, match in enumerate(lexical_matches, start=1):
        rrf_scores[match.chunk_id] = rrf_scores.get(match.chunk_id, 0.0) + 1.0 / (k + rank)
        if match.chunk_id not in best_match:
            best_match[match.chunk_id] = match

    ranked_ids = sorted(
        rrf_scores.keys(),
        key=lambda cid: (rrf_scores[cid], best_match[cid].similarity_score),
        reverse=True,
    )
    return [best_match[cid] for cid in ranked_ids[:top_k]]


def rerank_matches(query: str, matches: list[ChunkMatch], top_k: int = 5) -> list[ChunkMatch]:
    """Optional lightweight lexical/phrase reranker over fused candidates."""
    if len(matches) <= 1:
        return matches[:top_k]

    query_lower = query.strip().lower()
    query_tokens = set(_TOKEN_RE.findall(query_lower))
    if not query_tokens:
        return matches[:top_k]

    scored: list[tuple[float, int, ChunkMatch]] = []
    for idx, match in enumerate(matches):
        content_lower = match.content.lower()
        content_tokens = set(_TOKEN_RE.findall(content_lower))
        overlap = len(query_tokens & content_tokens) / len(query_tokens)
        phrase_bonus = 0.25 if query_lower in content_lower else 0.0
        rrf_prior = 1.0 / (1.0 + idx)
        combined = 0.5 * overlap + phrase_bonus + 0.25 * rrf_prior
        scored.append((combined, -idx, match))

    scored.sort(reverse=True)
    return [item[2] for item in scored[:top_k]]


def _retrieve_dense(
    session: Session,
    clean_company_id: str,
    clean_query: str,
    candidate_k: int,
    threshold: float,
    document_ids: list[str] | None,
) -> list[ChunkMatch]:
    query_embeddings = generate_embeddings([clean_query])
    if not query_embeddings:
        return []
    query_vector = query_embeddings[0]

    distance_expr = DocumentChunk.embedding.cosine_distance(query_vector)
    similarity_expr = (1.0 - distance_expr).label("similarity")

    stmt = select(DocumentChunk, similarity_expr).where(
        DocumentChunk.company_id == clean_company_id
    )
    if document_ids:
        stmt = stmt.where(DocumentChunk.document_id.in_(document_ids))

    filtered_stmt = (
        stmt.where((1.0 - distance_expr) >= threshold)
        .order_by(distance_expr.asc())
        .limit(candidate_k)
    )
    rows = session.execute(filtered_stmt).all()

    if not rows and document_ids:
        fallback_stmt = stmt.order_by(distance_expr.asc()).limit(candidate_k)
        rows = session.execute(fallback_stmt).all()

    return [
        ChunkMatch(
            chunk_id=chunk.id,
            document_id=chunk.document_id,
            chunk_index=chunk.chunk_index,
            content=chunk.content,
            token_count=chunk.token_count,
            similarity_score=round(float(similarity), 4),
        )
        for chunk, similarity in rows
    ]


def _retrieve_lexical(
    session: Session,
    clean_company_id: str,
    clean_query: str,
    candidate_k: int,
    document_ids: list[str] | None,
) -> list[ChunkMatch]:
    ts_vector = func.to_tsvector("english", DocumentChunk.content)
    ts_query = func.plainto_tsquery("english", clean_query)
    rank_expr = func.ts_rank_cd(ts_vector, ts_query).label("rank")

    stmt = select(DocumentChunk, rank_expr).where(
        DocumentChunk.company_id == clean_company_id,
        ts_vector.op("@@")(ts_query),
    )
    if document_ids:
        stmt = stmt.where(DocumentChunk.document_id.in_(document_ids))

    rows = session.execute(stmt.order_by(rank_expr.desc()).limit(candidate_k)).all()
    return [
        ChunkMatch(
            chunk_id=chunk.id,
            document_id=chunk.document_id,
            chunk_index=chunk.chunk_index,
            content=chunk.content,
            token_count=chunk.token_count,
            similarity_score=round(min(1.0, max(0.0, float(rank))), 4),
        )
        for chunk, rank in rows
    ]


@traceable(run_type="retriever", name="pgvector_retrieve")
def retrieve_relevant_chunks(
    session: Session,
    company_id: str,
    query: str,
    top_k: int = 5,
    threshold: float = 0.3,
    document_ids: list[str] | None = None,
    hybrid: bool | None = None,
    rerank: bool | None = None,
) -> list[ChunkMatch]:
    """Retrieve ranked document chunks via hybrid (pgvector + PostgreSQL FTS + RRF) search.

    Enforces strict multi-tenant isolation by filtering by company_id.
    """
    clean_query = query.strip()
    clean_company_id = company_id.strip()

    if not clean_query or not clean_company_id:
        return []

    use_hybrid = settings.hybrid_search_enabled if hybrid is None else hybrid
    use_rerank = settings.rerank_enabled if rerank is None else rerank
    candidate_k = max(top_k * 2, top_k) if (use_hybrid or use_rerank) else top_k

    dense_matches = _retrieve_dense(
        session=session,
        clean_company_id=clean_company_id,
        clean_query=clean_query,
        candidate_k=candidate_k,
        threshold=threshold,
        document_ids=document_ids,
    )

    if use_hybrid:
        try:
            lexical_matches = _retrieve_lexical(
                session=session,
                clean_company_id=clean_company_id,
                clean_query=clean_query,
                candidate_k=candidate_k,
                document_ids=document_ids,
            )
        except SQLAlchemyError as exc:
            logger.warning("Lexical retrieval failed (%s); using dense results only.", exc)
            lexical_matches = []

        matches = reciprocal_rank_fusion(
            dense_matches=dense_matches,
            lexical_matches=lexical_matches,
            k=settings.rrf_k,
            top_k=candidate_k if use_rerank else top_k,
        )
    else:
        matches = dense_matches[: (candidate_k if use_rerank else top_k)]

    if use_rerank and matches:
        matches = rerank_matches(clean_query, matches, top_k=top_k)
    else:
        matches = matches[:top_k]

    logger.info(
        "Retrieved %d chunks for company '%s' (query: '%s', top_k=%d, hybrid=%s, rerank=%s)",
        len(matches),
        clean_company_id,
        clean_query[:50],
        top_k,
        use_hybrid,
        use_rerank,
    )
    return matches
