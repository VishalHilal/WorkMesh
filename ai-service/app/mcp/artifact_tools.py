"""MCP artifact generation tool schemas for CSV, XLSX, and PDF outputs."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

ArtifactFormat = Literal["csv", "xlsx", "pdf", "png"]


class ArtifactGenerateInput(BaseModel):
    """Input schema for generating a structured downloadable file artifact."""

    title: str = Field(..., min_length=1, max_length=120, description="Document or sheet title.")
    format: ArtifactFormat = Field(default="csv", description="Output format: csv | xlsx | pdf.")
    headers: list[str] = Field(
        default_factory=list,
        description="Column headers for tabular artifacts (csv/xlsx).",
    )
    rows: list[list[str]] = Field(
        default_factory=list,
        description="Data rows matching the headers.",
    )
    body_markdown: str = Field(
        default="",
        description="Optional narrative markdown for PDF reports or summaries.",
    )

    @field_validator("title", mode="before")
    @classmethod
    def strip_title(cls, v: str) -> str:
        cleaned = str(v).strip()
        if not cleaned:
            msg = "Artifact title must not be empty."
            raise ValueError(msg)
        return cleaned


class ArtifactPayload(BaseModel):
    """Base64-encoded downloadable artifact returned to the backend/UI."""

    file_name: str
    mime_type: str
    format: ArtifactFormat
    file_size: int
    content_base64: str


MCP_ARTIFACT_TOOLS: dict[str, dict[str, type[BaseModel]]] = {
    "artifact_generate": {"input": ArtifactGenerateInput, "output": ArtifactPayload},
}
