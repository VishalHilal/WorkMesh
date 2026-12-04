import json
import logging
from collections.abc import Iterator

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.database import get_engine
from app.schemas.chat import ChatRequest, ChatResponse
from app.services.rag import run_rag_pipeline, stream_rag_pipeline

logger = logging.getLogger(__name__)
router = APIRouter(tags=["chat"])


@router.post("/chat", response_model=ChatResponse, status_code=status.HTTP_200_OK)
def chat_with_knowledge_base(payload: ChatRequest) -> ChatResponse:
    """Answer employee questions using Google Gemini Flash RAG synthesis over company documents."""
    engine = get_engine()

    try:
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
                yield _format_sse(event_name, event_data)

    return StreamingResponse(event_stream(), media_type="text/event-stream")
