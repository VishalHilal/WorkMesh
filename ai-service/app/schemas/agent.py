"""Pydantic schemas for multi-agent graph execution endpoints."""

from typing import Any

from pydantic import BaseModel, Field

from app.schemas.chat import AgentStep, ChatMessage, Citation


class AgentRunRequest(BaseModel):
    company_id: str = Field(
        ..., min_length=1, description="Tenant company ID for strict scoping"
    )
    query: str = Field(..., min_length=1, description="Employee prompt or request")
    chat_history: list[ChatMessage] = Field(
        default_factory=list,
        description="Optional preceding conversation turns",
    )
    document_ids: list[str] | None = Field(
        default=None,
        description="Optional list of document IDs to scope retrieval",
    )
    user_memories: list[str] = Field(
        default_factory=list,
        description="Optional saved long-term user memories",
    )
    mcp_servers: list[dict[str, Any]] = Field(
        default_factory=list,
        description="Optional active remote MCP servers for this tenant",
    )


class AgentRunData(BaseModel):
    answer: str
    agent_handled: str
    agent_path: list[str]
    agent_steps: list[AgentStep] = Field(default_factory=list)
    citations: list[Citation] = Field(default_factory=list)
    iterations: int = 1
    pending_approval: bool = False
    approval_token: str | None = None
    draft_payload: dict[str, Any] | None = None
    mcp_approval_payload: dict[str, Any] | None = None
    artifact_payload: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None


class AgentRunResponse(BaseModel):
    success: bool = True
    data: AgentRunData
