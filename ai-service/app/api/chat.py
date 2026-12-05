import json
import logging
from collections.abc import Iterator

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.schemas.chat import ChatRequest, ChatResponse
from app.services.mcp_client import select_and_execute_mcp_tool
from app.services.rag import run_rag_pipeline, stream_rag_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(tags=["chat"])


@router.post("/chat", response_model=ChatResponse, status_code=status.HTTP_200_OK)
def chat_with_knowledge_base(payload: ChatRequest) -> ChatResponse:
    """Answer employee questions using Google Gemini Flash RAG synthesis over company documents."""
    engine = get_engine()

    try:
        if payload.mcp_servers:
            mcp_result = select_and_execute_mcp_tool(
                payload.query,
                payload.mcp_servers,
                [msg.model_dump() for msg in payload.chat_history],
            )
            if mcp_result:
                answer, details = mcp_result
                return ChatResponse(success=True, data={
                    "query": payload.query,
                    "answer": answer,
                    "citations": [],
                    "model": "mcp",
                    "grounded": False,
                    "agent_steps": [{
                        "step": "mcp_tool",
                        "label": f"{details['server_name']} · {details['tool_name']}",
                        "status": "passed",
                        "detail": "Remote MCP tool executed successfully.",
                    }],
                })
        with Session(engine) as session:
            chat_data = run_rag_pipeline(
                session=session,
                company_id=payload.company_id,
                query=payload.query,
                chat_history=payload.chat_history,
                top_k=payload.top_k,
                threshold=payload.threshold,
                document_ids=payload.document_ids,
                user_memories=payload.user_memories,
            )

        return ChatResponse(success=True, data=chat_data)
    except Exception as exc:
        logger.exception(
            "RAG chat pipeline failed for company '%s'", payload.company_id
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"RAG chat pipeline failed: {exc}",
        ) from exc


def _format_sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@router.post("/chat/stream")
def stream_chat_with_knowledge_base(payload: ChatRequest) -> StreamingResponse:
    """Stream RAG steps and Gemini tokens over Server-Sent Events."""

    def event_stream() -> Iterator[str]:
        mcp_steps: list[dict] = []
        if payload.mcp_servers:
            router_step = {
                "step": "mcp_router",
                "label": "Remote MCP Tool Router",
                "status": "running",
                "detail": "Checking enabled company tools for a matching action…",
            }
            mcp_steps.append(router_step)
            yield _format_sse("step", router_step)
            try:
                mcp_result = select_and_execute_mcp_tool(
                    payload.query,
                    payload.mcp_servers,
                    [msg.model_dump() for msg in payload.chat_history],
                )
                if mcp_result:
                    router_step = {
                        **router_step,
                        "status": "passed",
                        "detail": "Selected a matching tool from the enabled company connectors.",
                    }
                    mcp_steps[0] = router_step
                    yield _format_sse("step", router_step)
                    answer, details = mcp_result
                    tool_step = {
                        "step": "mcp_tool",
                        "label": f"{details['server_name']} · {details['tool_name']}",
                        "status": "passed",
                        "detail": "Remote MCP tool executed successfully.",
                    }
                    mcp_steps.append(tool_step)
                    yield _format_sse("step", tool_step)
                    for word in answer.split(" "):
                        yield _format_sse("token", {"text": word + " "})
                    yield _format_sse("done", {
                        "query": payload.query,
                        "answer": answer,
                        "citations": [],
                        "model": "mcp",
                        "grounded": False,
                        "agent_steps": mcp_steps,
                    })
                    return

                router_step = {
                    **router_step,
                    "status": "passed",
                    "detail": "No connected MCP tool matched this request; continuing with document search.",
                }
                mcp_steps[0] = router_step
                yield _format_sse("step", router_step)
            except Exception:
                logger.exception("MCP tool execution failed for company '%s'", payload.company_id)
                router_step = {
                    **router_step,
                    "status": "error",
                    "detail": "Unable to route or execute a connected MCP tool; continuing with document search.",
                }
                mcp_steps[0] = router_step
                yield _format_sse("step", router_step)
                tool_error_step = {
                    "step": "mcp_tool",
                    "label": "Remote MCP Tool",
                    "status": "error",
                    "detail": "The connected MCP tool could not be executed. Check the server connection and credentials.",
                }
                mcp_steps.append(tool_error_step)
                yield _format_sse("step", tool_error_step)

        engine = get_engine()
        with Session(engine) as session:
            for event_name, event_data in stream_rag_pipeline(
                session=session,
                company_id=payload.company_id,
                query=payload.query,
                chat_history=payload.chat_history,
                top_k=payload.top_k,
                threshold=payload.threshold,
                document_ids=payload.document_ids,
                user_memories=payload.user_memories,
            ):
                if event_name == "done" and mcp_steps:
                    event_data = {
                        **event_data,
                        "agent_steps": [
                            *mcp_steps,
                            *(event_data.get("agent_steps") or []),
                        ],
                    }
                yield _format_sse(event_name, event_data)

    return StreamingResponse(event_stream(), media_type="text/event-stream")
