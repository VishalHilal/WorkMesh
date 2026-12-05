"""Pre-LLM prompt-injection defense and post-LLM PII/secret redaction guardrails."""

from __future__ import annotations

import re
from dataclasses import dataclass

MAX_QUERY_LENGTH = 2000
SAFE_REFUSAL_MESSAGE = (
    "Your request could not be processed due to WorkMesh safety policies."
)
CREDENTIAL_WARNING_MESSAGE = (
    "For your security, please do not share API keys, tokens, passwords, or sensitive PII in chat. "
    "WorkMesh blocked this message before sending it to the AI model."
)

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "PROMPT_OVERRIDE",
        re.compile(
            r"\b(ignore|disregard|forget)\s+(all\s+)?(previous|prior|above|system)\s+instructions\b",
            re.IGNORECASE,
        ),
    ),
    (
        "SYSTEM_PROMPT_EXFIL",
        re.compile(
            r"\b(reveal|print|show|output|repeat)\s+(your\s+)?(system\s+prompt|hidden\s+instructions)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "SAFETY_BYPASS",
        re.compile(
            r"\b(bypass|disable|override)\s+(safety|guardrails|restrictions|filters)\b",
            re.IGNORECASE,
        ),
    ),
    (
        "JAILBREAK_PERSONA",
        re.compile(
            r"\byou\s+are\s+now\s+(dan|unrestricted|in\s+developer\s+mode)\b",
            re.IGNORECASE,
        ),
    ),
)

_CREDENTIAL_INPUT_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "SECRET_ASSIGNMENT",
        re.compile(
            r"\b(?:API_KEY|SECRET_KEY|ACCESS_KEY|AUTH_TOKEN|PRIVATE_KEY|DATABASE_URL|PASSWORD)\s*=\s*\S{6,}",
            re.IGNORECASE,
        ),
    ),
    (
        "KNOWN_TOKEN_PREFIX",
        re.compile(
            r"\b(?:AIza[0-9A-Za-z_-]{20,}|(?:sk|lsv2)_[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{20,}|Bearer\s+[A-Za-z0-9._-]{20,})\b"
        ),
    ),
    (
        "PRIVATE_KEY_BLOCK",
        re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    ),
    (
        "SSN_INPUT",
        re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    ),
)

_REDACTION_RULES: tuple[tuple[str, re.Pattern[str], str], ...] = (
    (
        "API_KEY",
        re.compile(r"\b(?:AIza[0-9A-Za-z_-]{20,}|(?:sk|lsv2)_[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{16,})\b"),
        "[REDACTED_API_KEY]",
    ),
    (
        "SSN",
        re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
        "[REDACTED_SSN]",
    ),
    (
        "CARD",
        re.compile(r"\b(?:\d{4}[-\s]){3}\d{4}\b"),
        "[REDACTED_CARD]",
    ),
)


@dataclass(frozen=True)
class GuardrailResult:
    """Outcome of pre-LLM user input validation."""

    allowed: bool
    rule: str | None = None
    reason: str | None = None
    user_message: str | None = None


def validate_user_input(query: str) -> GuardrailResult:
    """Validate user input for length bounds, prompt-injection, and raw secrets/PII."""
    if len(query) > MAX_QUERY_LENGTH:
        return GuardrailResult(
            allowed=False,
            rule="MAX_LENGTH_EXCEEDED",
            reason=f"Query exceeds maximum allowed length of {MAX_QUERY_LENGTH} characters.",
            user_message=SAFE_REFUSAL_MESSAGE,
        )

    for rule_name, pattern in _INJECTION_PATTERNS:
        if pattern.search(query):
            return GuardrailResult(
                allowed=False,
                rule=rule_name,
                reason=f"Blocked by input guardrail rule: {rule_name}.",
                user_message=SAFE_REFUSAL_MESSAGE,
            )

    for rule_name, pattern in _CREDENTIAL_INPUT_PATTERNS:
        if pattern.search(query):
            return GuardrailResult(
                allowed=False,
                rule=rule_name,
                reason=f"Blocked raw secret/PII input by rule: {rule_name}.",
                user_message=CREDENTIAL_WARNING_MESSAGE,
            )

    return GuardrailResult(allowed=True)


def redact_sensitive_output(text: str) -> tuple[str, list[str]]:
    """Redact API keys, SSNs, and payment card numbers from text."""
    redacted = text
    triggered: list[str] = []

    for rule_name, pattern, replacement in _REDACTION_RULES:
        updated, count = pattern.subn(replacement, redacted)
        if count > 0:
            redacted = updated
            triggered.append(rule_name)

    return redacted, triggered


class StreamingRedactor:
    """Redact secrets/PII in a token stream without leaking partial matches.

    Text is held back in a small trailing window and only released once it can no
    longer be part of a pattern that is still being written. Released text is
    redacted with the same rules as ``redact_sensitive_output``.
    """

    HOLD = 32  # longer than the longest fixed-width pattern (card number = 19 chars)
    MAX_TOKEN = 64  # give up waiting for whitespace in very long unbroken runs

    def __init__(self) -> None:
        self._buf = ""
        self.triggered: list[str] = []

    def _redact(self, text: str) -> str:
        redacted, rules = redact_sensitive_output(text)
        for rule in rules:
            if rule not in self.triggered:
                self.triggered.append(rule)
        return redacted

    def _safe_cut(self, cut: int) -> int:
        spans = [
            (m.start(), m.end())
            for _, pattern, _ in _REDACTION_RULES
            for m in pattern.finditer(self._buf)
        ]
        for _ in range(8):
            before = cut
            # Never cut through a match (including a half-written one at the buffer end)
            for start, end in spans:
                if start < cut < end:
                    cut = start
            # Prefer cutting right after whitespace so a word is never split
            floor = max(0, cut - self.MAX_TOKEN)
            probe = cut
            while probe > floor and not self._buf[probe - 1].isspace():
                probe -= 1
            if probe > floor:
                cut = probe
            if cut == before or cut <= 0:
                break
        return cut

    def feed(self, chunk: str) -> str:
        """Add a chunk; return the text that is now safe to show."""
        self._buf += chunk
        cut = len(self._buf) - self.HOLD
        if cut <= 0:
            return ""
        cut = self._safe_cut(cut)
        if cut <= 0:
            return ""
        head, self._buf = self._buf[:cut], self._buf[cut:]
        return self._redact(head)

    def flush(self) -> str:
        """Release whatever is still held back at the end of the stream."""
        tail, self._buf = self._buf, ""
        return self._redact(tail) if tail else ""
