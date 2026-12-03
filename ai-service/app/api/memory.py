"""FastAPI endpoint for extracting durable user memories."""

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field

from app.core.auth import verify_internal_key
from app.services.memory import extract_user_memories

router = APIRouter(tags=["memories"])


class MemoryExtractRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=4000)


class ExtractedMemoryItem(BaseModel):
    category: str
    content: str


class MemoryExtractResponse(BaseModel):
    success: bool = True
    data: list[ExtractedMemoryItem]


@router.post(
    "/memories/extract",
    response_model=MemoryExtractResponse,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(verify_internal_key)],
)
def extract_memories_endpoint(payload: MemoryExtractRequest) -> MemoryExtractResponse:
    """Extract PII-redacted long-term memories from a user message."""
    items = extract_user_memories(payload.query)
    return MemoryExtractResponse(
        success=True,
        data=[ExtractedMemoryItem(**m) for m in items],
    )
