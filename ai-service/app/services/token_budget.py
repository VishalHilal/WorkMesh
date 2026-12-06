"""Token-budget helpers: keep every LLM request as small as possible."""

from __future__ import annotations

import re

from app.schemas.chat import ChatMessage

# Output caps per call type (a cap only bites when the model would ramble).
ROUTER_MAX_OUTPUT_TOKENS = 128
MCP_SELECTOR_MAX_OUTPUT_TOKENS = 512
FOLLOWUP_MAX_OUTPUT_TOKENS = 512
RAG_MAX_OUTPUT_TOKENS = 1024

# Input caps.
HISTORY_MAX_MESSAGES = 6
HISTORY_USER_CHARS = 400
HISTORY_ASSISTANT_CHARS = 700
FOLLOWUP_SOURCE_CHARS = 1800
CHUNK_MAX_CHARS = 1500
ROUTER_QUERY_MAX_CHARS = 500


def _clip(text: str, limit: int) -> str:
    text = text.strip()
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def trim_history(history: list[ChatMessage] | None) -> list[ChatMessage]:
    """Keep only the last few turns, each clipped, and never start on an assistant turn."""
    if not history:
        return []
    trimmed: list[ChatMessage] = []
    for msg in history[-HISTORY_MAX_MESSAGES:]:
        limit = HISTORY_ASSISTANT_CHARS if msg.role == "assistant" else HISTORY_USER_CHARS
        content = _clip(msg.content, limit)
        if content:
            trimmed.append(ChatMessage(role=msg.role, content=content))
    while trimmed and trimmed[0].role == "assistant":
        trimmed.pop(0)
    return trimmed


def clip_chunk(text: str) -> str:
    """Clip one retrieved chunk before it goes into the prompt."""
    return _clip(text, CHUNK_MAX_CHARS)


def last_assistant_answer(history: list[ChatMessage] | None) -> str:
    """Most recent assistant reply (clipped), used by reformat follow-ups."""
    for msg in reversed(history or []):
        if msg.role == "assistant" and msg.content.strip():
            return _clip(msg.content, FOLLOWUP_SOURCE_CHARS)
    return ""


_FOLLOWUP_START_RE = re.compile(
    r"^(?:and|but|also|what about|how about|what if|and for|for|same for)\b", re.IGNORECASE
)


def contextual_retrieval_query(query: str, history: list[ChatMessage] | None) -> str:
    """Give a short, subject-less follow-up ("what about contractors?") its topic for retrieval.

    Pure string work: no LLM call. The user-facing question sent to the model is unchanged.
    """
    q = query.strip()
    if not history or len(q.split()) > 8 or not _FOLLOWUP_START_RE.match(q):
        return q
    for msg in reversed(history):
        if msg.role == "user" and msg.content.strip() and msg.content.strip() != q:
            return f"{_clip(msg.content, 200)} {q}"
    return q
