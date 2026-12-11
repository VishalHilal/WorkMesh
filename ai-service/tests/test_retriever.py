from unittest.mock import MagicMock, patch

from sqlalchemy.exc import SQLAlchemyError

from app.models.chunk import DocumentChunk
from app.schemas.retrieve import ChunkMatch
from app.services.retriever import (
    reciprocal_rank_fusion,
    rerank_matches,
    retrieve_relevant_chunks,
)


def test_retrieve_relevant_chunks_success():
    mock_session = MagicMock()

    chunk1 = DocumentChunk(
        id="chunk_1",
        document_id="doc_1",
        company_id="company_test",
        chunk_index=0,
        content="Leave policy: Employees receive 20 days paid vacation.",
        token_count=10,
        embedding=[0.1] * 768,
    )
    chunk2 = DocumentChunk(
        id="chunk_2",
        document_id="doc_1",
        company_id="company_test",
        chunk_index=1,
        content="Sick leave: Up to 10 days annual sick leave.",
        token_count=10,
        embedding=[0.2] * 768,
    )

    # session.execute().all() returns tuples of (DocumentChunk, similarity)
    mock_session.execute.return_value.all.return_value = [
        (chunk1, 0.89123),
        (chunk2, 0.75432),
    ]

    with patch(
        "app.services.retriever.generate_embeddings",
        return_value=[[0.05] * 768],
    ):
        matches = retrieve_relevant_chunks(
            session=mock_session,
            company_id="company_test",
            query="vacation days",
            top_k=5,
            threshold=0.3,
        )

    assert len(matches) == 2
    assert matches[0].chunk_id == "chunk_1"
    assert matches[0].similarity_score == 0.8912
    assert (
        matches[0].content == "Leave policy: Employees receive 20 days paid vacation."
    )
    assert matches[1].chunk_id == "chunk_2"
    assert matches[1].similarity_score == 0.7543


def test_retrieve_relevant_chunks_empty_inputs():
    mock_session = MagicMock()

    assert retrieve_relevant_chunks(mock_session, "", "query") == []
    assert retrieve_relevant_chunks(mock_session, "company_1", "") == []
    assert retrieve_relevant_chunks(mock_session, "   ", "   ") == []
    mock_session.execute.assert_not_called()


def test_retrieve_relevant_chunks_with_document_ids():
    mock_session = MagicMock()
    mock_session.execute.return_value.all.return_value = []

    with patch(
        "app.services.retriever.generate_embeddings",
        return_value=[[0.1] * 768],
    ):
        matches = retrieve_relevant_chunks(
            session=mock_session,
            company_id="company_test",
            query="test",
            top_k=3,
            threshold=0.5,
            document_ids=["doc_100", "doc_200"],
        )

    assert matches == []
    assert mock_session.execute.called


def test_reciprocal_rank_fusion_merges_and_deduplicates():
    dense = [
        ChunkMatch(chunk_id="c1", document_id="d1", chunk_index=0, content="a", token_count=5, similarity_score=0.8),
        ChunkMatch(chunk_id="c2", document_id="d1", chunk_index=1, content="b", token_count=5, similarity_score=0.7),
    ]
    lexical = [
        ChunkMatch(chunk_id="c2", document_id="d1", chunk_index=1, content="b", token_count=5, similarity_score=0.6),
        ChunkMatch(chunk_id="c3", document_id="d2", chunk_index=0, content="c", token_count=5, similarity_score=0.5),
    ]

    fused = reciprocal_rank_fusion(dense, lexical, k=60, top_k=3)
    assert [m.chunk_id for m in fused] == ["c2", "c1", "c3"]
    assert fused[0].similarity_score == 0.7


def test_hybrid_retrieval_rescues_exact_keyword_missed_by_dense():
    mock_session = MagicMock()
    keyword_chunk = DocumentChunk(
        id="chunk_kw",
        document_id="doc_sec",
        company_id="company_test",
        chunk_index=0,
        content="Policy POL-SEC-204 mandates hardware MFA.",
        token_count=8,
        embedding=[0.1] * 768,
    )
    mock_session.execute.return_value.all.side_effect = [
        [],  # dense misses exact keyword
        [(keyword_chunk, 0.42)],  # lexical FTS hits exact keyword
    ]

    with patch("app.services.retriever.generate_embeddings", return_value=[[0.05] * 768]):
        hybrid_matches = retrieve_relevant_chunks(
            session=mock_session,
            company_id="company_test",
            query="POL-SEC-204",
            top_k=5,
            hybrid=True,
        )

    assert len(hybrid_matches) == 1
    assert hybrid_matches[0].chunk_id == "chunk_kw"


def test_rerank_matches_boosts_exact_phrase_and_keyword_overlap():
    c_generic = ChunkMatch(
        chunk_id="c_gen",
        document_id="d1",
        chunk_index=0,
        content="General IT access guidelines for employees.",
        token_count=6,
        similarity_score=0.85,
    )
    c_exact = ChunkMatch(
        chunk_id="c_exact",
        document_id="d1",
        chunk_index=1,
        content="POL-SEC-204 VPN access requires hardware MFA.",
        token_count=8,
        similarity_score=0.60,
    )

    reranked = rerank_matches("POL-SEC-204 VPN access", [c_generic, c_exact], top_k=2)
    assert [m.chunk_id for m in reranked] == ["c_exact", "c_gen"]


def test_hybrid_retrieval_falls_back_to_dense_on_lexical_db_error():
    mock_session = MagicMock()
    chunk = DocumentChunk(
        id="chunk_dense",
        document_id="doc_1",
        company_id="company_test",
        chunk_index=0,
        content="Vacation policy details.",
        token_count=5,
        embedding=[0.1] * 768,
    )
    mock_session.execute.return_value.all.side_effect = [
        [(chunk, 0.88)],
        SQLAlchemyError("FTS unsupported"),
    ]

    with patch("app.services.retriever.generate_embeddings", return_value=[[0.05] * 768]):
        matches = retrieve_relevant_chunks(
            session=mock_session,
            company_id="company_test",
            query="vacation",
            top_k=5,
            hybrid=True,
        )

    assert len(matches) == 1
    assert matches[0].chunk_id == "chunk_dense"
