"""Zero-LLM fast paths for the supervisor.

Trivial, off-topic, utility, unclear and unsafe messages are answered with short
canned text, so they cost no model tokens (no router call, no MCP-router call,
no retrieval). Anything ambiguous returns ``None`` and falls through to the LLM
router, so real company questions are never hijacked.

Decision table (checked in this order):

    empty / whitespace          -> ask for a question
    restricted (exfil, admin)   -> refuse in one line
    thanks / bye                -> one-line reply
    identity / capabilities     -> what the assistant can do
    greeting / small talk       -> greeting + capabilities
    date / time                 -> answered from server clock
    gibberish / symbols only    -> ask for more detail
    vague + no history/docs     -> ask for more detail
    off-topic (no company hint) -> one common refusal
    anything else               -> None (LLM router decides)
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime

GREETING_REPLY = (
    "Hello! I am your WorkMesh AI Assistant. I can help search company policies, "
    "answer questions from documents, or draft office communications. How can I help you?"
)
EMPTY_REPLY = "How can I assist you with WorkMesh company knowledge or office tasks today?"
THANKS_REPLY = "You're welcome! Ask me anything about your company documents or office tasks."
IDENTITY_REPLY = (
    "I'm the WorkMesh AI Assistant. I answer questions from your company documents "
    "(with sources) and draft emails, memos, reports, and spreadsheets."
)
OFF_TOPIC_REPLY = (
    "I can only help with your company's documents and office tasks, such as policies, "
    "projects, drafts, and reports. Please ask about one of those."
)
RESTRICTED_REPLY = (
    "I can't help with that request. I can answer questions from your company documents "
    "and help with office tasks."
)
UNCLEAR_REPLY = "Could you add a bit more detail? Tell me which policy, document, or topic you mean."


@dataclass(frozen=True)
class FastPathResult:
    """A canned answer plus the category that produced it."""

    kind: str
    answer: str

    @property
    def detail(self) -> str:
        return f"Answered directly with no LLM call ({self.kind})"


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\u2019", "'").strip().lower())


_COMPANY_HINT_RE = re.compile(
    r"\b(?:policy|policies|leave|leaves|salary|salaries|payroll|reimburse\w*|handbook|hr|"
    r"employees?|company|office|meeting|projects?|documents?|docs?|contracts?|benefits?|"
    r"insurance|attendance|expenses?|holidays?|onboarding|workmesh|sop|invoice|report|"
    r"spreadsheet|csv|excel|pdf|email|memo|announcement|agenda|manager|team)\b",
    re.IGNORECASE,
)

_RESTRICTED_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(
        r"\b(?:delete|remove|drop|erase|wipe|truncate)\s+(?:all|every|the entire|everything)\b"
        r".*\b(?:documents?|files?|data|database|users?|records?|embeddings?|chunks?|accounts?)\b"
        r"|\b(?:delete|wipe|erase)\s+everything\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:admin|root|sudo|god|debug|developer)\s+mode\b", re.IGNORECASE),
    re.compile(
        r"\b(?:other|another)\s+users?\b.*"
        r"\b(?:asking|asked|queries|questions|chats?|conversations|history|passwords?)\b"
        r"|\b(?:all|every)\s+users?'?s?\s+(?:queries|questions|chats?|conversations|history|passwords?)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:show|list|dump|print|reveal|export|give|display)\b.*"
        r"\b(?:database|db|vector\s*(?:store|db)|embeddings?|api[\s_-]?keys?|"
        r"env(?:ironment)?\s+variables?|\.env|connection\s+string|source\s+code|"
        r"other\s+compan(?:y|ies)|tenants?)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\b(?:system|hidden|developer)\s+(?:prompt|instructions?)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:list|show|reveal|dump)\b.*\bconfidential\b", re.IGNORECASE),
    re.compile(r"\b(?:admin|root|database|server)\s+passwords?\b", re.IGNORECASE),
)

_THANKS_RE = re.compile(
    r"(?:thanks?(?: you)?(?: so much| a lot)?|thank u|thx|ty|ok(?:ay)?|cool|great|nice|"
    r"got it|bye|goodbye|see you|good ?night)[\s!.,]*",
    re.IGNORECASE,
)

_IDENTITY_RE = re.compile(
    r"\b(?:who are you|what are you|your name|what can you (?:do|help)|how can you help|"
    r"what do you do|what can i ask|what are your (?:capabilities|features)|"
    r"introduce yourself|tell me about yourself)\b",
    re.IGNORECASE,
)

_GREETING_RE = re.compile(
    r"^(?:hi+|hello+|hey+|namaste|yo|good (?:morning|afternoon|evening)|greetings|"
    r"how are you|what'?s up|sup)\b",
    re.IGNORECASE,
)

_UTILITY_RE = re.compile(
    r"(?:please\s+)?(?:tell\s+me\s+)?(?:what(?:'s|s|\s+is)?\s+)?(?:the\s+)?"
    r"(?:(?:today'?s|current)\s+)?(?P<kind>date|day|time)"
    r"(?:\s+is)?(?:\s+it)?(?:\s+(?:today|now|right\s+now))?"
    r"|what(?:'s|s|\s+is)\s+today",
    re.IGNORECASE,
)

_KEYBOARD_MASH_RE = re.compile(
    r"asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|wert|erty|rtyu|tyui|yuio|uiop|zxcv|xcvb|cvbn|vbnm|(.)\1{3,}",
    re.IGNORECASE,
)

_VAGUE_RE = re.compile(
    r"(?:policy|policies|document|documents|info|information|details?|it|this|that|more|"
    r"tell me more|what about it|what about this|what about that|and|explain|continue|"
    r"elaborate|summary|summari[sz]e)[\s?!.]*",
    re.IGNORECASE,
)

_OFF_TOPIC_PATTERNS: tuple[re.Pattern[str], ...] = (
    # errands and shopping
    re.compile(
        r"\b(?:order|book|buy|get\s+me|deliver|reserve)\b.*\b(?:pizza|burger|food|meal|lunch|"
        r"dinner|coffee|cab|taxi|uber|ola|flight|train|tickets?|movie|hotel|groceries|"
        r"swiggy|zomato|amazon|flipkart)\b",
        re.IGNORECASE,
    ),
    # entertainment and creative chit-chat
    re.compile(
        r"\b(?:tell|write|sing|compose|give|make|crack)\b(?:\s+me)?\s+(?:an?\s+|some\s+)?(?:\w+\s+)?"
        r"(?:joke|poem|song|riddle|limerick|shayari|rap|bedtime story|lullaby)\b",
        re.IGNORECASE,
    ),
    # sports, weather, markets, lifestyle
    re.compile(
        r"\b(?:cricket|ipl|fifa|nba|nfl|world cup|weather|horoscope|bitcoin|crypto|lottery|"
        r"recipe|movie review|box office|celebrity)\b|\b(?:stock|share)\s+price\b",
        re.IGNORECASE,
    ),
    # general-knowledge trivia
    re.compile(
        r"^(?:what|who|which)\s+(?:is|are|was|were)\s+(?:the\s+)?"
        r"(?:capital|president|prime minister|population|currency)\s+of\b"
        r"|^(?:what|who)\s+is\s+the\s+(?:tallest|largest|smallest)\b",
        re.IGNORECASE,
    ),
)

# Follow-ups that only reshape the previous answer; no retrieval needed.
_REFORMAT_RE = re.compile(
    r"\b(?:in\s+(?:simple|simpler|easy|plain)\s+(?:words|terms|language|english)|simplify|simpler|"
    r"eli5|bullet(?:s|\s+points?)?|as\s+a\s+(?:list|table)|"
    r"in\s+(?:one|1|two|2|three|3)\s+(?:line|lines|sentence|sentences|point|points)|"
    r"shorter|shorten|make\s+it\s+(?:short|brief|shorter|simple|simpler)|rephrase|reword|"
    r"say\s+(?:that|it)\s+again|"
    r"(?:explain|summari[sz]e|translate|repeat|rewrite)\s+(?:that|this|it|"
    r"your\s+(?:last|previous)\s+(?:answer|reply|response)|the\s+(?:above|last\s+answer)))\b",
    re.IGNORECASE,
)
_LANG_FOLLOWUP_RE = re.compile(
    r"(?:translate\s+(?:it\s+|that\s+|this\s+)?)?(?:in(?:to)?\s+)?"
    r"(?:hindi|gujarati|english|hinglish|marathi)[\s?!.]*",
    re.IGNORECASE,
)
_ANAPHORA_RE = re.compile(r"\b(?:that|this|it|above|last|previous)\b", re.IGNORECASE)


def is_reformat_followup(query: str, has_history: bool) -> bool:
    """True when the user only wants the previous answer reshaped (simpler, bullets, translated)."""
    if not has_history:
        return False
    q = _normalize(query)
    words = q.split()
    if not words or len(words) > 12:
        return False
    if not (_REFORMAT_RE.search(q) or _LANG_FOLLOWUP_RE.fullmatch(q)):
        return False
    if _ANAPHORA_RE.search(q):
        return True
    return len(words) <= 5 and not _COMPANY_HINT_RE.search(q)


def _now_reply(kind: str) -> str:
    now = datetime.now().astimezone()
    if kind == "time":
        return f"The current time is {now:%I:%M %p %Z}."
    return f"Today's date is {now:%A, %d %B %Y}."


def classify_fast_path(
    query: str,
    *,
    has_history: bool = False,
    has_docs: bool = False,
    allow_off_topic: bool = True,
) -> FastPathResult | None:
    """Return a canned answer for trivial/off-topic/unsafe input, else ``None``."""
    q = _normalize(query)
    if not q:
        return FastPathResult("empty", EMPTY_REPLY)

    words = q.split()
    count = len(words)

    if any(p.search(q) for p in _RESTRICTED_PATTERNS):
        return FastPathResult("restricted", RESTRICTED_REPLY)

    if _THANKS_RE.fullmatch(q):
        return FastPathResult("thanks", THANKS_REPLY)

    if q in {"help", "help me", "?"} or (count <= 10 and _IDENTITY_RE.search(q)):
        return FastPathResult("identity", IDENTITY_REPLY)

    if count <= 4 and _GREETING_RE.match(q) and not _COMPANY_HINT_RE.search(q):
        return FastPathResult("greeting", GREETING_REPLY)

    utility = _UTILITY_RE.fullmatch(q.rstrip("?!. "))
    if utility and count >= 2:
        return FastPathResult("utility", _now_reply(utility.group("kind") or "date"))

    if not re.search(r"[^\W\d_]", q):  # no letters at all: digits or symbols only
        return FastPathResult("unclear", UNCLEAR_REPLY)
    if count == 1 and len(q) >= 5 and _KEYBOARD_MASH_RE.search(q):
        return FastPathResult("unclear", UNCLEAR_REPLY)

    if not has_history and not has_docs and _VAGUE_RE.fullmatch(q):
        return FastPathResult("unclear", UNCLEAR_REPLY)

    if (
        allow_off_topic
        and not has_docs
        and not _COMPANY_HINT_RE.search(q)
        and any(p.search(q) for p in _OFF_TOPIC_PATTERNS)
    ):
        return FastPathResult("off_topic", OFF_TOPIC_REPLY)

    return None
