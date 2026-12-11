"""Unit tests for golden RAG evaluation dataset and LLM-as-a-judge scoring.

Covers Issue #91 — Phase 15 AI Observability, Guardrails & Evaluation.
"""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

from app.services.evaluator import (
    compute_citation_recall,
    evaluate_dataset,
    judge_rag_response,
)


def test_citation_recall_exact_and_partial() -> None:
    """compute_citation_recall handles exact, partial, empty, and zero matches."""
    assert compute_citation_recall(["c1", "c2"], ["c1", "c2", "c3"]) == 1.0
    assert compute_citation_recall(["c1", "c2"], ["c1"]) == 0.5
    assert compute_citation_recall(["c1"], ["c9"]) == 0.0
    assert compute_citation_recall([], ["c1"]) == 1.0


def test_judge_rag_response_parses_structured_scores() -> None:
    """judge_rag_response parses JSON faithfulness, relevance, and reasoning."""
    mock_json = (
        '```json\n'
        '{"faithfulness": 0.95, "relevance": 0.9, "reasoning": "Grounded in context."}\n'
        '```'
    )
    with patch("app.services.evaluator.call_gemini_api", return_value=mock_json):
        scores = judge_rag_response(
            question="How many sick days?",
            context="12 paid sick days.",
            answer="You receive 12 paid sick days.",
            expected_answer="12 paid sick days.",
        )

    assert scores.faithfulness == 0.95
    assert scores.relevance == 0.9
    assert scores.reasoning == "Grounded in context."


def test_judge_rag_response_handles_malformed_json_gracefully() -> None:
    """judge_rag_response returns safe zero fallback on invalid JSON output."""
    with patch("app.services.evaluator.call_gemini_api", return_value="not valid json"):
        scores = judge_rag_response(
            question="q",
            context="c",
            answer="a",
            expected_answer="e",
        )

    assert scores.faithfulness == 0.0
    assert scores.relevance == 0.0
    assert "Failed to parse" in scores.reasoning


def test_evaluate_dataset_aggregates_golden_fixtures() -> None:
    """evaluate_dataset loads golden JSON fixtures and computes aggregate means."""
    fixture_path = (
        Path(__file__).resolve().parent / "fixtures" / "rag_eval_dataset.json"
    )
    cases = json.loads(fixture_path.read_text(encoding="utf-8"))
    assert len(cases) >= 5

    def fake_runner(case: dict) -> tuple[str, list[str]]:
        return case["expected_answer"], list(case["expected_chunk_ids"])

    judge_json = '{"faithfulness": 0.9, "relevance": 0.85, "reasoning": "Accurate."}'
    with patch("app.services.evaluator.call_gemini_api", return_value=judge_json):
        summary = evaluate_dataset(cases, fake_runner, min_threshold=0.7)

    assert summary.total_cases == len(cases)
    assert summary.mean_faithfulness == 0.9
    assert summary.mean_relevance == 0.85
    assert summary.mean_citation_recall == 1.0
    assert summary.passed is True


def test_multi_situation_eval_dataset_guardrails_and_structure() -> None:
    """multi_eval_dataset.json covers all 4 categories and passes guardrail checks."""
    from scripts.run_evals import run_guardrail_evals

    fixture_path = (
        Path(__file__).resolve().parent / "fixtures" / "multi_eval_dataset.json"
    )
    cases = json.loads(fixture_path.read_text(encoding="utf-8"))
    categories = {c["category"] for c in cases}
    assert categories == {"grounded_qa", "routing", "guardrails", "out_of_scope"}

    guard_cases = [c for c in cases if c["category"] == "guardrails"]
    passed, total = run_guardrail_evals(guard_cases)
    assert passed == total


def test_evaluate_dataset_fails_when_citation_recall_below_threshold() -> None:
    """evaluate_dataset enforces min_threshold on mean_citation_recall as well."""
    cases = [
        {
            "question": "What is the leave policy?",
            "context_chunks": [{"chunk_id": "c1", "content": "12 days"}],
            "expected_answer": "12 days",
            "expected_chunk_ids": ["c1"],
        }
    ]

    def missing_citations_runner(_case: dict) -> tuple[str, list[str]]:
        return "12 days", []

    judge_json = '{"faithfulness": 1.0, "relevance": 1.0, "reasoning": "Accurate."}'
    with patch("app.services.evaluator.call_gemini_api", return_value=judge_json):
        summary = evaluate_dataset(cases, missing_citations_runner, min_threshold=0.75)

    assert summary.mean_faithfulness == 1.0
    assert summary.mean_relevance == 1.0
    assert summary.mean_citation_recall == 0.0
    assert summary.passed is False


def test_offline_routing_evals_execute_real_supervisor_logic() -> None:
    """run_routing_evals in offline mode runs supervisor_node instead of copying expected_route."""
    from scripts.run_evals import run_routing_evals

    fixture_path = (
        Path(__file__).resolve().parent / "fixtures" / "multi_eval_dataset.json"
    )
    cases = json.loads(fixture_path.read_text(encoding="utf-8"))
    route_cases = [c for c in cases if c["category"] == "routing"]

    passed, total = run_routing_evals(route_cases, mode="offline")
    assert total >= 5
    assert passed == total

    # A wrong expected_route must actually fail in offline mode
    bad_case = [
        {
            "id": "bad_route",
            "question": "Hello! Good morning.",
            "expected_route": "knowledge_agent",
        }
    ]
    bad_passed, bad_total = run_routing_evals(bad_case, mode="offline")
    assert bad_total == 1
    assert bad_passed == 0

