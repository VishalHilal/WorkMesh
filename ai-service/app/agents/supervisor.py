"""Supervisor agent node for dynamic intent classification and loop-bounded routing."""

import logging
from typing import Any

from app.agents.state import AgentState, RouteOption
from app.services.fast_paths import (
    OFF_TOPIC_REPLY,
    classify_fast_path,
    is_reformat_followup,
)
from app.services.llm import call_gemini_api
from app.services.token_budget import ROUTER_MAX_OUTPUT_TOKENS, ROUTER_QUERY_MAX_CHARS

logger = logging.getLogger(__name__)

MAX_SUPERVISOR_ITERATIONS = 3

# Compact on purpose: this prompt is sent on every non-trivial message.
SUPERVISOR_SYSTEM_PROMPT = """Route the user message to exactly one label. Reply with the label only.
knowledge_agent: questions about company policies, procedures, projects, people, handbook, or uploaded documents.
office_agent: drafting emails/memos/announcements/meeting summaries/action items; creating CSV, Excel, PDF or charts; editing or analysing uploaded spreadsheets.
FINISH: anything unrelated to work or the company (chit-chat, entertainment, shopping, general knowledge)."""


def parse_supervisor_route(llm_output: str) -> RouteOption:
    """Safely extract the chosen route from raw model output."""
    cleaned = llm_output.strip().lower()

    if "knowledge_agent" in cleaned or "knowledge" in cleaned or "search" in cleaned:
        return "knowledge_agent"
    if "office_agent" in cleaned or "office" in cleaned or "draft" in cleaned:
        return "office_agent"
    if "finish" in cleaned:
        return "FINISH"

    # Default fallback: If query involves asking a question, default to knowledge retrieval
    return "knowledge_agent"


def supervisor_node(state: AgentState) -> dict[str, Any]:
    """Execute supervisor routing logic with cycle bounding and intent classification."""
    iteration = state.get("iteration_count", 0)
    agent_path = list(state.get("agent_path", []))
    agent_path.append("supervisor")
    agent_steps = list(state.get("agent_steps") or [])

    # Cycle Limit Guardrail: Prevent unbounded execution loops
    if iteration >= MAX_SUPERVISOR_ITERATIONS:
        logger.warning(
            "Supervisor reached maximum iteration limit (%d). Forcing FINISH.",
            MAX_SUPERVISOR_ITERATIONS,
        )
        fallback_msg = (
            state.get("final_response")
            or "I have processed your request to the maximum allowable steps. Please let me know if you need more details."
        )
        return {
            "current_agent": "supervisor",
            "route": "FINISH",
            "iteration_count": iteration + 1,
            "agent_path": agent_path,
            "final_response": fallback_msg,
        }

    # If an answer has already been synthesized by a worker, finish
    if state.get("final_response"):
        return {
            "current_agent": "supervisor",
            "route": "FINISH",
            "iteration_count": iteration + 1,
            "agent_path": agent_path,
        }

    query = state.get("query", "").strip()
    has_attached_docs = bool(state.get("document_ids"))
    has_history = bool(state.get("messages"))

    # Zero-LLM fast paths: greetings, thanks, date/time, off-topic, unsafe, vague.
    fast = classify_fast_path(query, has_history=has_history, has_docs=has_attached_docs)
    if fast:
        agent_steps.append(
            {
                "step": "supervisor",
                "label": "Supervisor Router",
                "status": "passed",
                "detail": fast.detail,
            }
        )
        return {
            "current_agent": "supervisor",
            "route": "FINISH",
            "iteration_count": iteration + 1,
            "agent_path": agent_path,
            "agent_steps": agent_steps,
            "final_response": fast.answer,
        }

    # "Explain that simpler", "as bullet points": reshape the last answer, no router call.
    if is_reformat_followup(query, has_history):
        agent_steps.append(
            {
                "step": "supervisor",
                "label": "Supervisor Router",
                "status": "passed",
                "detail": "Follow-up on the previous answer (route: knowledge_agent, no router call)",
            }
        )
        return {
            "current_agent": "supervisor",
            "route": "knowledge_agent",
            "iteration_count": iteration + 1,
            "agent_path": agent_path,
            "agent_steps": agent_steps,
        }

    # Invoke Gemini router (short prompt, tiny output cap)
    user_prompt = (
        f"Docs attached: {'yes' if has_attached_docs else 'no'}\n"
        f"Message: {query[:ROUTER_QUERY_MAX_CHARS]}"
    )
    try:
        raw_decision = call_gemini_api(
            system_prompt=SUPERVISOR_SYSTEM_PROMPT,
            user_prompt=user_prompt,
            max_output_tokens=ROUTER_MAX_OUTPUT_TOKENS,
        )
        chosen_route = parse_supervisor_route(raw_decision)
    except Exception as exc:  # noqa: BLE001
        logger.error("Supervisor routing error: %s. Defaulting to knowledge_agent", exc)
        chosen_route = "knowledge_agent"

    # Never short-circuit to FINISH when documents are explicitly attached/scoped
    if has_attached_docs and chosen_route == "FINISH":
        chosen_route = "knowledge_agent"

    logger.info("Supervisor decided next route: %s for query: %s", chosen_route, query[:50])

    # The router judged this unrelated to work: one common short reply, no further LLM calls.
    if chosen_route == "FINISH":
        agent_steps.append(
            {
                "step": "supervisor",
                "label": "Supervisor Router",
                "status": "passed",
                "detail": "Off-topic request answered with the standard short reply (route: FINISH)",
            }
        )
        return {
            "current_agent": "supervisor",
            "route": "FINISH",
            "iteration_count": iteration + 1,
            "agent_path": agent_path,
            "agent_steps": agent_steps,
            "final_response": OFF_TOPIC_REPLY,
        }

    agent_steps.append(
        {
            "step": "supervisor",
            "label": "Supervisor Router",
            "status": "passed",
            "detail": f"Classified intent and routed to {chosen_route}",
        }
    )

    return {
        "current_agent": "supervisor",
        "route": chosen_route,
        "iteration_count": iteration + 1,
        "agent_path": agent_path,
        "agent_steps": agent_steps,
    }
