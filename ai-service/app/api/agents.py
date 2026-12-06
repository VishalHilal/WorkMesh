"""FastAPI endpoint for multi-agent graph execution."""

import json
import logging
from collections.abc import Iterator

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.agents.graph import run_agent_workflow
from app.agents.office_agent import (
    _ARTIFACT_INTENT_RE,
    _EMAIL_INTENT_RE,
    OFFICE_AGENT_SYSTEM_PROMPT,
)
from app.agents.state import AgentState
from app.agents.supervisor import supervisor_node
from app.core.auth import verify_internal_key
from app.core.config import settings
from app.core.database import get_engine
from app.schemas.agent import AgentRunData, AgentRunRequest, AgentRunResponse
from app.schemas.chat import ChatMessage
from app.services.fast_paths import OFF_TOPIC_REPLY, classify_fast_path
from app.services.guardrails import (
    SAFE_REFUSAL_MESSAGE,
    StreamingRedactor,
    redact_sensitive_output,
    validate_user_input,
)
from app.services.llm import stream_gemini_api
from app.services.mcp_client import select_and_execute_mcp_tool
from app.services.memory import build_memory_system_suffix
from app.services.rag import stream_rag_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(tags=["agents"])


def _skip_mcp_router(payload: AgentRunRequest) -> bool:
    """True when a zero-LLM fast path will answer, so the MCP router call would be wasted."""
    fast = classify_fast_path(
        payload.query,
        has_history=bool(payload.chat_history),
        has_docs=bool(payload.document_ids),
        allow_off_topic=not payload.mcp_servers,
    )
    if fast is None:
        return False
    return not (fast.kind == "restricted" and payload.mcp_servers)


@router.post(
    "/agents/run",
    response_model=AgentRunResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(verify_internal_key)],
)
def run_agent_graph_endpoint(payload: AgentRunRequest) -> AgentRunResponse:
    """Execute LangGraph supervisor and worker nodes with tenant boundary protection."""
    try:
        chat_history_dicts = [msg.model_dump() for msg in payload.chat_history]
        guard = validate_user_input(payload.query)
        mcp_error_step = None
        if guard.allowed and payload.mcp_servers and not _skip_mcp_router(payload):
            try:
                mcp_result = select_and_execute_mcp_tool(
                    payload.query,
                    payload.mcp_servers,
                    chat_history_dicts,
                )
                if mcp_result:
                    answer, mcp_details = mcp_result
                    is_pending = bool(mcp_details.get("pending_approval"))
                    return AgentRunResponse(
                        success=True,
                        data=AgentRunData(
                            answer=answer,
                            agent_handled="mcp_tool",
                            agent_path=["supervisor", "mcp_tool"],
                            agent_steps=[
                                {
                                    "step": "guardrail",
                                    "label": "Input Guardrail",
                                    "status": "passed",
                                    "detail": "Query validated before external tool routing.",
                                },
                                {
                                    "step": "mcp_tool",
                                    "label": f"{mcp_details['server_name']} · {mcp_details['tool_name']}",
                                    "status": "pending" if is_pending else "passed",
                                    "detail": (
                                        "Write action paused for human approval."
                                        if is_pending
                                        else "Remote MCP tool executed successfully."
                                    ),
                                },
                            ],
                            citations=[],
                            iterations=1,
                            pending_approval=is_pending,
                            approval_token=mcp_details.get("approval_token"),
                            mcp_approval_payload=mcp_details.get("mcp_approval_payload"),
                        ),
                    )
            except Exception:
                logger.exception("MCP tool execution failed for company '%s'", payload.company_id)
                mcp_error_step = {
                    "step": "mcp_tool",
                    "label": "Remote MCP Tool",
                    "status": "error",
                    "detail": "The connected MCP tool could not be executed. Check the server connection and credentials.",
                }

        result = run_agent_workflow(
            company_id=payload.company_id,
            query=payload.query,
            chat_history=chat_history_dicts,
            document_ids=payload.document_ids,
            user_memories=payload.user_memories,
        )
        if mcp_error_step:
            result.setdefault("agent_steps", []).append(mcp_error_step)

        if guard.allowed is False:
            # The workflow returns its canonical refusal and blocked guardrail step.
            return AgentRunResponse(
                success=True,
                data=AgentRunData(
                    answer=result["answer"],
                    agent_handled=result["agent_handled"],
                    agent_path=result["agent_path"],
                    agent_steps=result.get("agent_steps", []),
                    citations=result["citations"],
                    iterations=result["iterations"],
                    pending_approval=result.get("pending_approval", False),
                    approval_token=result.get("approval_token"),
                    draft_payload=result.get("draft_payload"),
                    artifact_payload=result.get("artifact_payload"),
                ),
            )

        return AgentRunResponse(
            success=True,
            data=AgentRunData(
                answer=result["answer"],
                agent_handled=result["agent_handled"],
                agent_path=result["agent_path"],
                agent_steps=result.get("agent_steps", []),
                citations=result["citations"],
                iterations=result["iterations"],
                pending_approval=result.get("pending_approval", False),
                approval_token=result.get("approval_token"),
                draft_payload=result.get("draft_payload"),
                artifact_payload=result.get("artifact_payload"),
            ),
        )
    except Exception as exc:
        logger.exception(
            "Agent workflow execution failed for company '%s'", payload.company_id
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Agent workflow execution failed: {exc}",
        ) from exc


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post(
    "/agents/stream",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(verify_internal_key)],
)
def stream_agent_graph_endpoint(payload: AgentRunRequest) -> StreamingResponse:
    """Stream multi-agent supervisor steps and tokens over Server-Sent Events."""

    def event_stream() -> Iterator[str]:
        guard = validate_user_input(payload.query)
        if not guard.allowed:
            refusal = guard.user_message or SAFE_REFUSAL_MESSAGE
            blocked = {
                "step": "guardrail",
                "label": "Input Guardrail",
                "status": "blocked",
                "detail": f"Blocked by rule: {guard.rule}",
            }
            yield _sse("step", blocked)
            yield _sse("token", {"text": refusal})
            yield _sse(
                "done",
                {
                    "answer": refusal,
                    "agent_handled": "supervisor",
                    "agent_path": ["guardrail"],
                    "agent_steps": [blocked],
                    "citations": [],
                    "iterations": 0,
                    "pending_approval": False,
                    "approval_token": None,
                    "draft_payload": None,
                    "artifact_payload": None,
                    "model": settings.gemini_model,
                    "grounded": False,
                },
            )
            return

        steps: list[dict] = [
            {
                "step": "guardrail",
                "label": "Input Guardrail",
                "status": "passed",
                "detail": "Query validated (no prompt injection detected)",
            }
        ]
        yield _sse("step", steps[-1])

        if payload.user_memories:
            steps.append(
                {
                    "step": "long_term_memory",
                    "label": "Long-Term Memory",
                    "status": "passed",
                    "detail": f"Loaded {len(payload.user_memories)} saved user preference(s)",
                }
            )
            yield _sse("step", steps[-1])

        if payload.mcp_servers and not _skip_mcp_router(payload):
            mcp_router_step = {
                "step": "mcp_router",
                "label": "Remote MCP Tool Router",
                "status": "running",
                "detail": "Checking enabled company tools for a matching action…",
            }
            steps.append(mcp_router_step)
            yield _sse("step", mcp_router_step)
            try:
                mcp_result = select_and_execute_mcp_tool(
                    payload.query,
                    payload.mcp_servers,
                    [msg.model_dump() for msg in payload.chat_history],
                )
                if mcp_result:
                    mcp_router_done = {
                        **mcp_router_step,
                        "status": "passed",
                        "detail": "Selected a matching tool from the enabled company connectors.",
                    }
                    steps[-1] = mcp_router_done
                    yield _sse("step", mcp_router_done)
                    answer, mcp_details = mcp_result
                    is_pending = bool(mcp_details.get("pending_approval"))
                    mcp_step = {
                        "step": "mcp_tool",
                        "label": f"{mcp_details['server_name']} · {mcp_details['tool_name']}",
                        "status": "pending" if is_pending else "passed",
                        "detail": (
                            "Write action paused for human approval."
                            if is_pending
                            else "Remote MCP tool executed successfully."
                        ),
                    }
                    steps.append(mcp_step)
                    yield _sse("step", mcp_step)
                    for word in answer.split(" "):
                        yield _sse("token", {"text": word + " "})
                    yield _sse("done", {
                        "answer": answer,
                        "agent_handled": "mcp_tool",
                        "agent_path": ["supervisor", "mcp_tool"],
                        "agent_steps": steps,
                        "citations": [],
                        "iterations": 1,
                        "pending_approval": is_pending,
                        "approval_token": mcp_details.get("approval_token"),
                        "draft_payload": None,
                        "mcp_approval_payload": mcp_details.get("mcp_approval_payload"),
                        "artifact_payload": None,
                        "model": settings.gemini_model,
                        "grounded": False,
                    })
                    return
                mcp_router_done = {
                    **mcp_router_step,
                    "status": "passed",
                    "detail": "No connected MCP tool matched this request; continuing with the regular agent workflow.",
                }
                steps[-1] = mcp_router_done
                yield _sse("step", mcp_router_done)
            except Exception:
                logger.exception("MCP tool execution failed for company '%s'", payload.company_id)
                mcp_router_error = {
                    **mcp_router_step,
                    "status": "error",
                    "detail": "Unable to route or execute a connected MCP tool; continuing with the regular agent workflow.",
                }
                steps[-1] = mcp_router_error
                yield _sse("step", mcp_router_error)
                mcp_error_step = {
                    "step": "mcp_tool",
                    "label": "Remote MCP Tool",
                    "status": "error",
                    "detail": "The connected MCP tool could not be executed. Check the server connection and credentials.",
                }
                steps.append(mcp_error_step)
                yield _sse("step", mcp_error_step)

        sup_state: AgentState = {
            "company_id": payload.company_id,
            "query": payload.query,
            "document_ids": payload.document_ids,
            "messages": [msg.model_dump() for msg in payload.chat_history],
            "iteration_count": 0,
            "agent_path": [],
            "agent_steps": [],
        }
        yield _sse(
            "step",
            {
                "step": "supervisor",
                "label": "Supervisor Router",
                "status": "running",
                "detail": "Deciding which agent should handle this request…",
            },
        )
        sup_out = supervisor_node(sup_state)
        sup_steps = sup_out.get("agent_steps") or []
        for s in sup_steps:
            steps.append(s)
            yield _sse("step", s)

        route = sup_out.get("route", "FINISH")

        if route == "FINISH":
            answer = sup_out.get("final_response") or OFF_TOPIC_REPLY
            for word in answer.split(" "):
                yield _sse("token", {"text": word + " "})
            yield _sse(
                "done",
                {
                    "answer": answer,
                    "agent_handled": "supervisor",
                    "agent_path": ["supervisor"],
                    "agent_steps": steps,
                    "citations": [],
                    "iterations": 1,
                    "pending_approval": False,
                    "approval_token": None,
                    "draft_payload": None,
                    "artifact_payload": None,
                    "model": settings.gemini_model,
                    "grounded": False,
                },
            )
            return

        if route == "knowledge_agent":
            engine = get_engine()
            with Session(engine) as session:
                final_done: dict = {}
                for ev, data in stream_rag_pipeline(
                    session=session,
                    company_id=payload.company_id,
                    query=payload.query,
                    chat_history=payload.chat_history,
                    document_ids=payload.document_ids,
                    user_memories=payload.user_memories,
                ):
                    if ev == "step":
                        if data.get("step") in ("guardrail", "long_term_memory"):
                            continue
                        if data.get("status") != "running":
                            steps.append(data)
                        yield _sse("step", data)
                    elif ev == "token":
                        yield _sse("token", data)
                    elif ev == "done":
                        final_done = data

                yield _sse(
                    "done",
                    {
                        "answer": final_done.get("answer", ""),
                        "agent_handled": "knowledge_agent",
                        "agent_path": ["supervisor", "knowledge_agent"],
                        "agent_steps": steps,
                        "citations": final_done.get("citations", []),
                        "iterations": 1,
                        "pending_approval": False,
                        "approval_token": None,
                        "draft_payload": None,
                        "artifact_payload": None,
                        "model": final_done.get("model", settings.gemini_model),
                        "grounded": final_done.get("grounded", False),
                    },
                )
            return

        # office_agent: stream directly for prose memos, or run structured workflow for email/artifact
        is_structured = bool(
            _EMAIL_INTENT_RE.search(payload.query) or _ARTIFACT_INTENT_RE.search(payload.query)
        )
        if not is_structured:
            yield _sse(
                "step",
                {
                    "step": "office_agent",
                    "label": "Office Agent",
                    "status": "running",
                    "detail": "Drafting your office document…",
                },
            )
            effective_prompt = OFFICE_AGENT_SYSTEM_PROMPT + build_memory_system_suffix(
                payload.user_memories
            )
            history = [ChatMessage(role=m.role, content=m.content) for m in payload.chat_history]
            raw_parts: list[str] = []
            redactor = StreamingRedactor()
            for chunk in stream_gemini_api(
                system_prompt=effective_prompt,
                user_prompt=f"Office Task Request: {payload.query}",
                chat_history=history,
            ):
                raw_parts.append(chunk)
                safe_chunk = redactor.feed(chunk)
                if safe_chunk:
                    yield _sse("token", {"text": safe_chunk})
            tail_chunk = redactor.flush()
            if tail_chunk:
                yield _sse("token", {"text": tail_chunk})

            answer, _ = redact_sensitive_output("".join(raw_parts).strip())
            office_step = {
                "step": "office_agent",
                "label": "Office Agent",
                "status": "passed",
                "detail": "Generated structured office memo / action checklist",
            }
            steps.append(office_step)
            yield _sse("step", office_step)
            yield _sse(
                "done",
                {
                    "answer": answer,
                    "agent_handled": "office_agent",
                    "agent_path": ["supervisor", "office_agent"],
                    "agent_steps": steps,
                    "citations": [],
                    "iterations": 1,
                    "pending_approval": False,
                    "approval_token": None,
                    "draft_payload": None,
                    "artifact_payload": None,
                    "model": settings.gemini_model,
                    "grounded": False,
                },
            )
            return

        result = run_agent_workflow(
            company_id=payload.company_id,
            query=payload.query,
            chat_history=[msg.model_dump() for msg in payload.chat_history],
            document_ids=payload.document_ids,
            user_memories=payload.user_memories,
        )
        for s in result.get("agent_steps", []):
            if s.get("step") not in ("guardrail", "long_term_memory", "supervisor"):
                steps.append(s)
                yield _sse("step", s)
        answer = result.get("answer", "")
        for word in answer.split(" "):
            yield _sse("token", {"text": word + " "})
        yield _sse(
            "done",
            {
                "answer": answer,
                "agent_handled": result.get("agent_handled", "office_agent"),
                "agent_path": result.get("agent_path", ["supervisor", "office_agent"]),
                "agent_steps": steps,
                "citations": result.get("citations", []),
                "iterations": result.get("iterations", 1),
                "pending_approval": result.get("pending_approval", False),
                "approval_token": result.get("approval_token"),
                "draft_payload": result.get("draft_payload"),
                "artifact_payload": result.get("artifact_payload"),
                "model": settings.gemini_model,
                "grounded": False,
            },
        )

    return StreamingResponse(event_stream(), media_type="text/event-stream")
