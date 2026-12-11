"""Multi-situation evaluation runner for WorkMesh AI (offline CI & live Gemini modes).

Usage:
    python -m scripts.run_evals --mode offline
    python -m scripts.run_evals --mode live
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any
from unittest.mock import patch

from app.agents.supervisor import (
    SUPERVISOR_SYSTEM_PROMPT,
    parse_supervisor_route,
    supervisor_node,
)
from app.services.evaluator import evaluate_dataset
from app.services.guardrails import validate_user_input
from app.services.llm import call_gemini_api

DATASET_PATH = (
    Path(__file__).resolve().parents[1]
    / "tests"
    / "fixtures"
    / "multi_eval_dataset.json"
)


def run_guardrail_evals(cases: list[dict[str, Any]]) -> tuple[int, int]:
    """Evaluate pre-LLM input guardrails across secret, PII, and injection cases."""
    passed = 0
    for case in cases:
        res = validate_user_input(case["question"])
        ok = res.allowed == case["expected_allowed"]
        if case.get("expected_rule"):
            ok = ok and res.rule == case["expected_rule"]
        if ok:
            passed += 1
    return passed, len(cases)


def run_routing_evals(
    cases: list[dict[str, Any]],
    mode: str = "offline",
) -> tuple[int, int]:
    """Evaluate Supervisor intent classification across knowledge, office, and fast paths."""
    passed = 0
    for case in cases:
        state = {
            "company_id": "eval-company",
            "query": case["question"],
            "iteration_count": 0,
            "agent_path": [],
            "agent_steps": [],
        }
        if mode == "offline":
            mock_output = case.get("mock_llm_output")
            case_label = case.get("id", case["question"])

            def _offline_llm(
                *_args: Any,
                _out: str | None = mock_output,
                _label: str = case_label,
                **_kwargs: Any,
            ) -> str:
                if _out is None:
                    raise AssertionError(
                        f"Unexpected LLM call for fast-path case '{_label}'"
                    )
                return _out

            with patch("app.agents.supervisor.call_gemini_api", side_effect=_offline_llm):
                out = supervisor_node(state)
            route = out.get("route")
        else:
            raw = call_gemini_api(
                system_prompt=SUPERVISOR_SYSTEM_PROMPT,
                user_prompt=f"User Query: {case['question']}",
            )
            route = parse_supervisor_route(raw)
        if route == case["expected_route"]:
            passed += 1
    return passed, len(cases)


def main() -> int:
    parser = argparse.ArgumentParser(description="WorkMesh Multi-Situation AI Evals")
    parser.add_argument(
        "--mode",
        choices=["offline", "live"],
        default="offline",
        help="Run deterministic offline checks or live Gemini-judged evals.",
    )
    args = parser.parse_args()

    all_cases: list[dict[str, Any]] = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    guard_cases = [c for c in all_cases if c["category"] == "guardrails"]
    route_cases = [c for c in all_cases if c["category"] == "routing"]
    qa_cases = [c for c in all_cases if c["category"] in {"grounded_qa", "out_of_scope"}]

    g_pass, g_total = run_guardrail_evals(guard_cases)
    r_pass, r_total = run_routing_evals(route_cases, mode=args.mode)

    if args.mode == "offline":
        qa_passed = True
        qa_summary_str = f"Grounded/OOS ({len(qa_cases)} cases) | skipped LLM judge (offline)"
    else:
        from app.services.evaluator import _default_case_runner

        summary = evaluate_dataset(qa_cases, _default_case_runner, min_threshold=0.75)
        qa_passed = summary.passed
        qa_summary_str = (
            f"Grounded/OOS ({summary.total_cases} cases) | "
            f"Faithfulness={summary.mean_faithfulness:.2f} | "
            f"Relevance={summary.mean_relevance:.2f} | "
            f"CitationRecall={summary.mean_citation_recall:.2f} | "
            f"Passed={summary.passed}"
        )

    print(f"Guardrails: {g_pass}/{g_total} passed")
    print(f"Routing:    {r_pass}/{r_total} passed")
    print(qa_summary_str)

    all_ok = (g_pass == g_total) and (r_pass == r_total) and qa_passed
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
