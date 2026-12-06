import logging
from collections.abc import Iterator
from typing import Any

from sqlalchemy.orm import Session

from app.core.config import settings
from app.schemas.chat import AgentStep, ChatData, ChatMessage, Citation
from app.schemas.retrieve import ChunkMatch
from app.services.fast_paths import is_reformat_followup
from app.services.guardrails import (
    SAFE_REFUSAL_MESSAGE,
    StreamingRedactor,
    redact_sensitive_output,
    validate_user_input,
)
from app.services.llm import call_gemini_api, stream_gemini_api
from app.services.memory import build_memory_system_suffix
from app.services.retriever import retrieve_relevant_chunks
from app.services.token_budget import (
    FOLLOWUP_MAX_OUTPUT_TOKENS,
    RAG_MAX_OUTPUT_TOKENS,
    clip_chunk,
    contextual_retrieval_query,
    last_assistant_answer,
    trim_history,
)

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = """You are WorkMesh AI, an assistant for WorkMesh Technologies Pvt. Ltd. Answer employee questions using ONLY the provided context chunks.
Rules:
1. Use only facts stated in the chunks. If the answer is not there, say: "I could not find information regarding this in the uploaded company documents." Never guess.
2. Cite each fact with [Source: <chunk_id>].
3. Be concise: lead with the direct answer, then at most a few bullets. Expand only if the user asks for detail.
4. Reply in the user's language.
5. If part of the question is unrelated to company documents, answer only the company part and add one short line saying you cannot help with the rest.
6. Never list personal data (salaries, IDs, contact details) of many individuals; share only policy-level or role-level information.
7. For evaluation/comparison questions: one-line verdict first, then short bold-headed bullets (Strengths, Gaps / Not found, Next steps)."""

FOLLOWUP_SYSTEM_PROMPT = (
    "Rewrite the previous assistant answer exactly as the user asks (simpler, shorter, bullets, "
    "translated, etc.). Use only information in that answer and keep its [Source: ...] tags. Be concise."
)

NO_RESULTS_MESSAGE = (
    "I could not find any relevant information in your company documents for this question. "
    "Please check that the relevant document is uploaded to the Document Hub."
)


def build_user_prompt(query: str, chunks: list[ChunkMatch]) -> str:
    """Format user query and context chunks into an augmented prompt."""
    context_str = "\n".join(
        f"[ID: {chunk.chunk_id}]\n{clip_chunk(chunk.content)}\n" for chunk in chunks
    )
    return f"Context chunks:\n{context_str}\nQuestion: {query}"


def build_citations(chunks: list[ChunkMatch], answer: str) -> list[Citation]:
    """Map retrieved chunks to structured citations if referenced or in top matches."""
    citations: list[Citation] = []
    for chunk in chunks:
        # Include if explicitly cited in text or top relevant chunk
        snippet = (
            chunk.content[:200] + "..." if len(chunk.content) > 200 else chunk.content
        )
        citations.append(
            Citation(
                chunk_id=chunk.chunk_id,
                document_id=chunk.document_id,
                chunk_index=chunk.chunk_index,
                snippet=snippet,
                similarity_score=chunk.similarity_score,
            )
        )
    return citations


def run_rag_pipeline(
    session: Session,
    company_id: str,
    query: str,
    chat_history: list[ChatMessage] | None = None,
    top_k: int = 5,
    threshold: float = 0.3,
    document_ids: list[str] | None = None,
    user_memories: list[str] | None = None,
) -> ChatData:
    """Run full RAG pipeline: multi-tenant retrieval, prompt augmentation, and Gemini LLM synthesis."""
    # 0. Pre-LLM input guardrail
    guard = validate_user_input(query)
    if not guard.allowed:
        refusal = guard.user_message or SAFE_REFUSAL_MESSAGE
        logger.warning(
            "RAG input guardrail triggered for company '%s' (rule=%s)",
            company_id,
            guard.rule,
        )
        return ChatData(
            query=query,
            answer=refusal,
            citations=[],
            model=settings.gemini_model,
            grounded=False,
            agent_steps=[
                AgentStep(
                    step="guardrail",
                    label="Input Guardrail",
                    status="blocked",
                    detail=f"Blocked by rule: {guard.rule}",
                )
            ],
        )

    agent_steps: list[AgentStep] = [
        AgentStep(
            step="guardrail",
            label="Input Guardrail",
            status="passed",
            detail="Query validated (no prompt injection detected)",
        )
    ]

    # 0b. Reformat follow-up ("explain that simply", "as bullets"): rewrite last answer, no retrieval
    history = trim_history(chat_history)
    if is_reformat_followup(query, bool(history)):
        previous = last_assistant_answer(chat_history)
        if previous:
            raw = call_gemini_api(
                system_prompt=FOLLOWUP_SYSTEM_PROMPT,
                user_prompt=f"Previous answer:\n{previous}\n\nRequest: {query}",
                max_output_tokens=FOLLOWUP_MAX_OUTPUT_TOKENS,
            )
            followup_answer, _ = redact_sensitive_output(raw)
            agent_steps.append(
                AgentStep(
                    step="followup_rewrite",
                    label="Follow-up Rewrite",
                    status="passed",
                    detail="Reshaped the previous answer without retrieval",
                )
            )
            return ChatData(
                query=query,
                answer=followup_answer,
                citations=[],
                model=settings.gemini_model,
                grounded=False,
                agent_steps=agent_steps,
            )

    # 1. Retrieve top-k relevant document chunks for the company
    chunks = retrieve_relevant_chunks(
        session=session,
        company_id=company_id,
        query=contextual_retrieval_query(query, chat_history),
        top_k=top_k,
        threshold=threshold,
        document_ids=document_ids,
    )

    # 2. Anti-hallucination guardrail: No chunks found
    if not chunks:
        logger.info(
            "No matching chunks found for company '%s' (query: '%s')",
            company_id,
            query[:40],
        )
        agent_steps.append(
            AgentStep(
                step="pgvector_retrieve",
                label="Semantic Retrieval",
                status="empty",
                detail="No document chunks met the similarity threshold",
            )
        )
        return ChatData(
            query=query,
            answer=NO_RESULTS_MESSAGE,
            citations=[],
            model=settings.gemini_model,
            grounded=False,
            agent_steps=agent_steps,
        )

    top_score = max(c.similarity_score for c in chunks)
    agent_steps.append(
        AgentStep(
            step="pgvector_retrieve",
            label="Semantic Retrieval",
            status="passed",
            detail=f"Retrieved {len(chunks)} matching chunks (top score: {top_score:.2f})",
        )
    )

    # 3. Assemble prompt with context chunks
    user_prompt = build_user_prompt(query, chunks)

    # 4. Invoke Google Gemini Flash
    effective_system_prompt = SYSTEM_PROMPT + build_memory_system_suffix(user_memories)
    raw_answer = call_gemini_api(
        system_prompt=effective_system_prompt,
        user_prompt=user_prompt,
        chat_history=history,
        max_output_tokens=RAG_MAX_OUTPUT_TOKENS,
    )
    agent_steps.append(
        AgentStep(
            step="gemini_synthesis",
            label="Grounded Synthesis",
            status="passed",
            detail=f"Synthesized cited response with {settings.gemini_model}",
        )
    )

    answer, redacted_rules = redact_sensitive_output(raw_answer)
    if redacted_rules:
        logger.warning(
            "Redacted sensitive output in RAG response for company '%s' (rules=%s)",
            company_id,
            redacted_rules,
        )
        agent_steps.append(
            AgentStep(
                step="output_guardrail",
                label="PII & Secret Guardrail",
                status="redacted",
                detail=f"Redacted sensitive patterns: {', '.join(redacted_rules)}",
            )
        )
    else:
        agent_steps.append(
            AgentStep(
                step="output_guardrail",
                label="PII & Secret Guardrail",
                status="passed",
                detail="No sensitive secrets or PII detected",
            )
        )

    # 5. Build structured citations
    citations = build_citations(chunks, answer)

    return ChatData(
        query=query,
        answer=answer,
        citations=citations,
        model=settings.gemini_model,
        grounded=True,
        agent_steps=agent_steps,
    )


def stream_rag_pipeline(
    session: Session,
    company_id: str,
    query: str,
    chat_history: list[ChatMessage] | None = None,
    top_k: int = 5,
    threshold: float = 0.3,
    document_ids: list[str] | None = None,
    user_memories: list[str] | None = None,
) -> Iterator[tuple[str, dict[str, Any]]]:
    """Yield SSE events ('step', 'token', 'done') for live RAG streaming."""
    guard = validate_user_input(query)
    if not guard.allowed:
        refusal = guard.user_message or SAFE_REFUSAL_MESSAGE
        blocked_step = {
            "step": "guardrail",
            "label": "Input Guardrail",
            "status": "blocked",
            "detail": f"Blocked by rule: {guard.rule}",
        }
        yield ("step", blocked_step)
        yield ("token", {"text": refusal})
        yield (
            "done",
            {
                "query": query,
                "answer": refusal,
                "citations": [],
                "model": settings.gemini_model,
                "grounded": False,
                "agent_steps": [blocked_step],
            },
        )
        return

    steps: list[dict[str, Any]] = [
        {
            "step": "guardrail",
            "label": "Input Guardrail",
            "status": "passed",
            "detail": "Query validated (no prompt injection detected)",
        }
    ]
    yield ("step", steps[-1])

    if user_memories:
        steps.append(
            {
                "step": "long_term_memory",
                "label": "Long-Term Memory",
                "status": "passed",
                "detail": f"Loaded {len(user_memories)} saved user preference(s)",
            }
        )
        yield ("step", steps[-1])

    history = trim_history(chat_history)
    if is_reformat_followup(query, bool(history)):
        previous = last_assistant_answer(chat_history)
        if previous:
            raw_parts_fu: list[str] = []
            redactor_fu = StreamingRedactor()
            for text_chunk in stream_gemini_api(
                system_prompt=FOLLOWUP_SYSTEM_PROMPT,
                user_prompt=f"Previous answer:\n{previous}\n\nRequest: {query}",
                max_output_tokens=FOLLOWUP_MAX_OUTPUT_TOKENS,
            ):
                raw_parts_fu.append(text_chunk)
                safe_text = redactor_fu.feed(text_chunk)
                if safe_text:
                    yield ("token", {"text": safe_text})
            tail_fu = redactor_fu.flush()
            if tail_fu:
                yield ("token", {"text": tail_fu})
            fu_answer, _ = redact_sensitive_output("".join(raw_parts_fu).strip())
            steps.append(
                {
                    "step": "followup_rewrite",
                    "label": "Follow-up Rewrite",
                    "status": "passed",
                    "detail": "Reshaped the previous answer without retrieval",
                }
            )
            yield ("step", steps[-1])
            yield (
                "done",
                {
                    "query": query,
                    "answer": fu_answer,
                    "citations": [],
                    "model": settings.gemini_model,
                    "grounded": False,
                    "agent_steps": steps,
                },
            )
            return

    yield (
        "step",
        {
            "step": "pgvector_retrieve",
            "label": "Semantic Retrieval",
            "status": "running",
            "detail": "Searching company documents…",
        },
    )
    chunks = retrieve_relevant_chunks(
        session=session,
        company_id=company_id,
        query=contextual_retrieval_query(query, chat_history),
        top_k=top_k,
        threshold=threshold,
        document_ids=document_ids,
    )

    if not chunks:
        empty_msg = NO_RESULTS_MESSAGE
        steps.append(
            {
                "step": "pgvector_retrieve",
                "label": "Semantic Retrieval",
                "status": "empty",
                "detail": "No document chunks met the similarity threshold",
            }
        )
        yield ("step", steps[-1])
        yield ("token", {"text": empty_msg})
        yield (
            "done",
            {
                "query": query,
                "answer": empty_msg,
                "citations": [],
                "model": settings.gemini_model,
                "grounded": False,
                "agent_steps": steps,
            },
        )
        return

    top_score = max(c.similarity_score for c in chunks)
    steps.append(
        {
            "step": "pgvector_retrieve",
            "label": "Semantic Retrieval",
            "status": "passed",
            "detail": f"Retrieved {len(chunks)} matching chunks (top score: {top_score:.2f})",
        }
    )
    yield ("step", steps[-1])

    user_prompt = build_user_prompt(query, chunks)
    effective_system_prompt = SYSTEM_PROMPT + build_memory_system_suffix(user_memories)

    yield (
        "step",
        {
            "step": "gemini_synthesis",
            "label": "Grounded Synthesis",
            "status": "running",
            "detail": f"Writing answer with {settings.gemini_model}…",
        },
    )

    raw_parts: list[str] = []
    redactor = StreamingRedactor()
    for text_chunk in stream_gemini_api(
        system_prompt=effective_system_prompt,
        user_prompt=user_prompt,
        chat_history=history,
        max_output_tokens=RAG_MAX_OUTPUT_TOKENS,
    ):
        raw_parts.append(text_chunk)
        safe_text = redactor.feed(text_chunk)
        if safe_text:
            yield ("token", {"text": safe_text})
    tail_text = redactor.flush()
    if tail_text:
        yield ("token", {"text": tail_text})

    raw_answer = "".join(raw_parts).strip() or "I was unable to synthesize a response."
    steps.append(
        {
            "step": "gemini_synthesis",
            "label": "Grounded Synthesis",
            "status": "passed",
            "detail": f"Synthesized cited response with {settings.gemini_model}",
        }
    )
    yield ("step", steps[-1])

    answer, redacted_rules = redact_sensitive_output(raw_answer)
    if redacted_rules:
        steps.append(
            {
                "step": "output_guardrail",
                "label": "PII & Secret Guardrail",
                "status": "redacted",
                "detail": f"Redacted sensitive patterns: {', '.join(redacted_rules)}",
            }
        )
    else:
        steps.append(
            {
                "step": "output_guardrail",
                "label": "PII & Secret Guardrail",
                "status": "passed",
                "detail": "No sensitive secrets or PII detected",
            }
        )
    yield ("step", steps[-1])

    citations = [c.model_dump() for c in build_citations(chunks, answer)]
    yield (
        "done",
        {
            "query": query,
            "answer": answer,
            "citations": citations,
            "model": settings.gemini_model,
            "grounded": True,
            "agent_steps": steps,
        },
    )
