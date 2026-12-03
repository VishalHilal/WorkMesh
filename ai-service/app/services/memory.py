"""Long-term user memory extraction and prompt-injection helpers."""

from __future__ import annotations

import json
import logging
import re

from app.services.guardrails import redact_sensitive_output, validate_user_input
from app.services.llm import call_gemini_api

logger = logging.getLogger(__name__)

_JSON_ARRAY_RE = re.compile(r"\[.*\]", re.DOTALL)
_MEMORY_HINT_RE = re.compile(
    r"\b(remember|prefer|always|never|my\s+(?:role|title|name|team|email|sign-?off)|i\s+am\s+(?:a|an|the)|i'm\s+(?:a|an|the)|working\s+on)\b",
    re.IGNORECASE,
)

MEMORY_EXTRACT_PROMPT = """You extract durable long-term user memories from a single user message.
Only extract preferences, user role/team, communication style, or ongoing goals that would help personalize future conversations.
Do NOT extract one-off questions, secrets, passwords, API keys, or sensitive personal numbers.

Respond ONLY with a JSON array of objects (or [] if nothing worth remembering):
[{"category": "preference" | "fact" | "goal", "content": "Concise 1-sentence memory"}]
"""


def build_memory_system_suffix(user_memories: list[str] | None) -> str:
    """Format saved user memories into a safe system-prompt suffix."""
    if not user_memories:
        return ""
    cleaned = [m.strip() for m in user_memories if m and m.strip()]
    if not cleaned:
        return ""
    bullets = "\n".join(f"- {item}" for item in cleaned[:15])
    return f"\n\nSaved User Preferences & Context (personalize style/context accordingly):\n{bullets}"


def extract_user_memories(query: str) -> list[dict[str, str]]:
    """Extract durable, PII-redacted memories from a user query when relevant."""
    clean_query = query.strip()
    if not clean_query or not validate_user_input(clean_query).allowed:
        return []

    if not _MEMORY_HINT_RE.search(clean_query):
        return []

    try:
        raw = call_gemini_api(
            system_prompt=MEMORY_EXTRACT_PROMPT,
            user_prompt=f"User Message: {clean_query}",
            chat_history=[],
        )
        candidate = raw.strip()
        match = _JSON_ARRAY_RE.search(candidate)
        if match:
            candidate = match.group(0)

        parsed = json.loads(candidate)
        if not isinstance(parsed, list):
            return []

        memories: list[dict[str, str]] = []
        for item in parsed[:3]:
            if not isinstance(item, dict):
                continue
            raw_content = str(item.get("content") or "").strip()
            if not raw_content:
                continue
            redacted_content, _ = redact_sensitive_output(raw_content)
            category = str(item.get("category") or "preference").lower().strip()
            if category not in ("preference", "fact", "goal"):
                category = "preference"
            memories.append({"category": category, "content": redacted_content[:240]})
        return memories
    except Exception as exc:  # noqa: BLE001
        logger.warning("Memory extraction skipped due to error: %s", exc)
        return []
