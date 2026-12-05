"""FastAPI endpoint for live Remote MCP Server tool discovery."""

from __future__ import annotations

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.auth import verify_internal_key
from app.services.mcp_client import discover_remote_tools

logger = logging.getLogger(__name__)
router = APIRouter(tags=["mcp"])


class McpDiscoverRequest(BaseModel):
    server_url: str = Field(..., min_length=1, max_length=2048)
    transport: Literal["streamable_http", "sse"] = Field(default="streamable_http")
    auth_token: str | None = Field(default=None, max_length=2048)


@router.post(
    "/mcp/discover",
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(verify_internal_key)],
)
def discover_mcp_tools_endpoint(payload: McpDiscoverRequest) -> dict:
    """Connect to a remote HTTPS MCP server and return its tools/list catalog."""
    try:
        tools = discover_remote_tools(
            server_url=payload.server_url,
            transport=payload.transport,
            auth_token=payload.auth_token,
        )
        return {"success": True, "data": {"tools": tools}}
    except Exception as exc:
        logger.warning("MCP discovery failed for '%s': %s", payload.server_url, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Failed to discover tools from MCP server: {exc}",
        ) from exc
