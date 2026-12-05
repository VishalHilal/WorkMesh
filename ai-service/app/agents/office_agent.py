"""Office Agent node: specialized prompt and execution for safe enterprise drafting."""

import base64
import json
import logging
import re
from pathlib import Path
from typing import Any

from sqlalchemy import bindparam, text
from sqlalchemy.orm import Session

from app.agents.state import AgentState
from app.core.database import get_engine
from app.mcp.artifact_tools import ArtifactFormat, ArtifactGenerateInput
from app.schemas.chat import ChatMessage
from app.services.artifact_generator import generate_artifact
from app.services.llm import call_gemini_api
from app.services.memory import build_memory_system_suffix
from app.services.parser import parse_document
from app.services.retriever import retrieve_relevant_chunks
from app.services.sandbox_executor import (
    analyze_tabular_data,
    generate_chart_in_sandbox,
    transform_tabular_data,
)
from app.services.storage import download_object

logger = logging.getLogger(__name__)

_EMAIL_INTENT_RE = re.compile(
    r"\b(e-?mail|mail|send\s+(?:a\s+)?(?:note|message|email)|write\s+to|reply\s+to)\b",
    re.IGNORECASE,
)
_ARTIFACT_INTENT_RE = re.compile(
    r"\b(?:create|generate|make|export|build|prepare|download)\b.*\b(?:csv|xlsx|excel|spreadsheet|pdf)\b|\b(?:csv|xlsx|excel|spreadsheet)\b",
    re.IGNORECASE,
)
_DATA_ANALYSIS_INTENT_RE = re.compile(
    r"\b(?:calculate|sum|total|average|mean|median|count|group\s+by|top\s+\d+|highest|lowest|compare|breakdown|analyze|analyse)\b",
    re.IGNORECASE,
)
_CHART_INTENT_RE = re.compile(
    r"\b(?:chart|plot|graph|bar\s+chart|line\s+chart|pie\s+chart|visuali[sz]e)\b",
    re.IGNORECASE,
)
_DIAGRAM_INTENT_RE = re.compile(
    r"\b(?:flowchart|flow\s+chart|mermaid|sequence\s+diagram|architecture\s+diagram|org\s+chart|er\s+diagram|state\s+diagram|mindmap|diagram)\b",
    re.IGNORECASE,
)
_TRANSFORM_INTENT_RE = re.compile(
    r"\b(?:remove\s+duplicates|deduplicate|filter|sort|add\s+(?:a\s+)?column|rename\s+column|clean|transform|edit|modify|update)\b.*\b(?:csv|xlsx|excel|spreadsheet|file|rows?|columns?)\b|\b(?:re-?export)\b",
    re.IGNORECASE,
)
_JSON_BLOCK_RE = re.compile(r"```(?:json)?\s*(\{.*?\})\s*```", re.DOTALL)


def _find_tabular_document(
    company_id: str,
    document_ids: list[str] | None,
) -> tuple[str, str] | None:
    """Return (fileName, storageKey) for the scoped or latest READY CSV/XLSX document."""
    if not company_id:
        return None
    doc_ids = [d for d in (document_ids or []) if isinstance(d, str) and d.strip()]
    try:
        with Session(get_engine()) as db_session:
            row = None
            if doc_ids:
                scoped_stmt = text(
                    'SELECT "fileName", "storageKey" FROM "Document" '
                    'WHERE "companyId" = :cid AND "id" IN :doc_ids '
                    'AND ("fileName" ILIKE \'%.csv\' OR "fileName" ILIKE \'%.xlsx\') '
                    'ORDER BY "createdAt" DESC LIMIT 1'
                ).bindparams(bindparam("doc_ids", expanding=True))
                row = db_session.execute(
                    scoped_stmt,
                    {"cid": company_id, "doc_ids": doc_ids},
                ).first()
            if not row:
                row = db_session.execute(
                    text(
                        'SELECT "fileName", "storageKey" FROM "Document" '
                        'WHERE "companyId" = :cid AND "status" = \'READY\' '
                        'AND ("fileName" ILIKE \'%.csv\' OR "fileName" ILIKE \'%.xlsx\') '
                        'ORDER BY "createdAt" DESC LIMIT 1'
                    ),
                    {"cid": company_id},
                ).first()
            if row:
                return (row[0], row[1])
    except Exception as db_exc:  # noqa: BLE001
        logger.debug("Tabular document lookup skipped: %s", db_exc)
    return None

OFFICE_AGENT_SYSTEM_PROMPT = """You are WorkMesh Office Agent, an enterprise administrative workflow assistant for WorkMesh Technologies Pvt. Ltd.
Your job is to assist employees with internal office workflows: drafting professional memos, executive announcements, meeting summaries, follow-up emails, and structured action-item checklists.

Strict Enterprise Safety Guardrails:
1. Human-in-the-Loop Safe Execution:
   - When drafting emails, announcements, or notifications, always structure them clearly with explicit metadata placeholders:
     * Subject: [Subject Line]
     * Audience / To: [Target Team or Department]
     * Summary / Body: [Professional, well-structured content]
     * Action Items & Next Steps: [Checklist with checkboxes '- [ ]', assignees, and deadlines if applicable]
   - Always append an operational safety notice at the end:
     "> ⚠️ **WorkMesh Safe Execution Notice**: This is a generated draft. Please review and approve before distributing or sending externally."
2. Prohibited Actions:
   - Do NOT attempt to execute external network requests, schedule live meetings, or transmit communications directly. All output is strictly draft-only for employee review.
3. Tone and Style:
   - Maintain a crisp, professional, enterprise-grade executive tone.
   - Use clean Markdown headers, bullet points, and callouts for readability.
4. Diagrams and Flowcharts:
   - When the user asks for a flowchart, sequence diagram, architecture diagram, org chart, ER diagram, or state diagram, output a valid fenced ```mermaid code block so the UI renders it interactively with SVG/PNG export.
"""

EMAIL_DRAFT_JSON_PROMPT = """You are WorkMesh Office Agent drafting an email for human-in-the-loop approval.
Return ONLY a valid JSON object (no surrounding markdown or prose) with these exact keys:
{
  "to": "recipient@company.com",
  "subject": "Concise professional subject line",
  "body": "Well-structured professional email body",
  "cc": []
}
If no specific recipient email is mentioned, use "team@workmesh.com".
Never include secrets or claim the email has already been sent.
"""


def _extract_email_payload(raw_text: str) -> dict[str, Any] | None:
    """Parse structured email draft JSON from LLM output if present."""
    candidate = raw_text.strip()
    block_match = _JSON_BLOCK_RE.search(candidate)
    if block_match:
        candidate = block_match.group(1).strip()

    try:
        parsed = json.loads(candidate)
    except json.JSONDecodeError:
        return None

    if not isinstance(parsed, dict):
        return None

    to_val = str(parsed.get("to") or "").strip()
    subject_val = str(parsed.get("subject") or "").strip()
    body_val = str(parsed.get("body") or "").strip()
    raw_cc = parsed.get("cc") or []
    cc_val = [str(addr).strip() for addr in raw_cc if str(addr).strip()] if isinstance(raw_cc, list) else []

    if not (to_val and subject_val and body_val):
        return None

    return {
        "to": to_val,
        "subject": subject_val,
        "body": body_val,
        "cc": cc_val,
    }


def _extract_chart_spec(raw_text: str) -> dict[str, Any]:
    """Parse structured chart spec JSON from LLM output with safe defaults."""
    candidate = raw_text.strip()
    block_match = _JSON_BLOCK_RE.search(candidate)
    if block_match:
        candidate = block_match.group(1).strip()

    try:
        parsed = json.loads(candidate)
    except json.JSONDecodeError:
        parsed = {}
    if not isinstance(parsed, dict):
        parsed = {}

    title = str(parsed.get("title") or "WorkMesh Chart").strip()
    chart_type = str(parsed.get("chart_type") or "bar").lower()
    if chart_type not in {"bar", "line", "pie"}:
        chart_type = "bar"
    raw_labels = parsed.get("labels") or ["Series A", "Series B"]
    raw_values = parsed.get("values") or [1.0, 2.0]
    labels = [str(x) for x in raw_labels][:12]
    values: list[float] = []
    for v in raw_values[: len(labels)]:
        try:
            values.append(float(v))
        except (TypeError, ValueError):
            values.append(0.0)
    if not labels or not values:
        labels, values = ["No Data"], [0.0]
    return {
        "title": title,
        "chart_type": chart_type,
        "labels": labels[: len(values)],
        "values": values,
    }


def generate_email_draft_payload(
    instruction: str,
    context: str | None = None,
) -> dict[str, Any]:
    """Generate a structured email draft dict from an instruction and optional context."""
    user_prompt = f"Email Instruction: {instruction}"
    if context and context.strip():
        user_prompt = f"{user_prompt}\n\nAdditional Context:\n{context.strip()}"

    raw_output = call_gemini_api(
        system_prompt=EMAIL_DRAFT_JSON_PROMPT,
        user_prompt=user_prompt,
        chat_history=[],
    )

    payload = _extract_email_payload(raw_output)
    if payload is not None:
        return payload

    # Safe fallback if the model returned prose instead of strict JSON
    return {
        "to": "team@workmesh.com",
        "subject": instruction[:80].strip() or "WorkMesh Email Draft",
        "body": raw_output.strip(),
        "cc": [],
    }


ARTIFACT_JSON_PROMPT = """You are WorkMesh Office Agent generating a structured, data-rich file artifact (CSV, XLSX, or PDF).
Return ONLY a valid JSON object (no surrounding markdown or prose) with these exact keys:
{
  "title": "Short descriptive file title",
  "format": "csv",
  "headers": ["Column 1", "Column 2", "Column 3"],
  "rows": [
    ["Value 1", "Value 2", "Value 3"]
  ],
  "body_markdown": "Detailed Markdown content (headings, bullet points, concrete facts) — required when format is pdf"
}
Rules:
- Allowed format values: "csv", "xlsx", "pdf". Pick "xlsx" if the user mentions Excel or spreadsheet, "pdf" if they mention PDF, otherwise "csv".
- Ground every fact, policy rule, metric, or item in the provided Company Document Context and Conversation History when available.
- When format is "pdf", "body_markdown" MUST be comprehensive and well-structured with all key details.
- When format is "csv" or "xlsx", "headers" and "rows" MUST contain concrete, structured rows (never empty arrays or generic placeholders).
"""


def _detect_requested_format(instruction: str) -> ArtifactFormat:
    lower = instruction.lower()
    if "xlsx" in lower or "excel" in lower or "spreadsheet" in lower:
        return "xlsx"
    if "pdf" in lower:
        return "pdf"
    return "csv"


def _fetch_artifact_context(
    company_id: str,
    query: str,
    document_ids: list[str] | None = None,
) -> str:
    """Retrieve tenant-scoped company document chunks to ground generated artifacts."""
    if not company_id.strip():
        return ""
    try:
        engine = get_engine()
        with Session(engine) as session:
            chunks = retrieve_relevant_chunks(
                session=session,
                company_id=company_id,
                query=query,
                top_k=6,
                threshold=0.25,
                document_ids=document_ids,
            )
        if not chunks:
            return ""
        return "\n\n".join(
            f"[Document {c.document_id} | Chunk #{c.chunk_index + 1}]\n{c.content.strip()}"
            for c in chunks
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Artifact context retrieval skipped: %s", exc)
        return ""


def generate_artifact_payload(
    instruction: str,
    company_id: str = "",
    chat_history: list[ChatMessage] | None = None,
    document_ids: list[str] | None = None,
    user_memories: list[str] | None = None,
) -> dict[str, Any]:
    """Generate a structured, RAG-grounded file artifact via Gemini + MCP artifact generator."""
    requested_fmt = _detect_requested_format(instruction)
    doc_context = _fetch_artifact_context(
        company_id=company_id,
        query=instruction,
        document_ids=document_ids,
    )

    user_prompt = f"Artifact Request: {instruction}"
    if doc_context:
        user_prompt += f"\n\nCompany Document Context:\n{doc_context}"

    effective_prompt = ARTIFACT_JSON_PROMPT + build_memory_system_suffix(user_memories)
    raw_output = call_gemini_api(
        system_prompt=effective_prompt,
        user_prompt=user_prompt,
        chat_history=chat_history or [],
    )
    candidate = raw_output.strip()
    block_match = _JSON_BLOCK_RE.search(candidate)
    if block_match:
        candidate = block_match.group(1).strip()

    parsed: dict[str, Any] | None = None
    try:
        obj = json.loads(candidate)
        if isinstance(obj, dict):
            parsed = obj
    except json.JSONDecodeError:
        parsed = None

    if parsed:
        fmt_raw = str(parsed.get("format") or requested_fmt).lower().strip()
        fmt: ArtifactFormat = fmt_raw if fmt_raw in ("csv", "xlsx", "pdf") else requested_fmt  # type: ignore[assignment]
        title = str(parsed.get("title") or instruction[:60]).strip() or "WorkMesh Export"
        headers = [str(h) for h in (parsed.get("headers") or [])] if isinstance(parsed.get("headers"), list) else []
        rows = [
            [str(cell) for cell in row]
            for row in (parsed.get("rows") or [])
            if isinstance(row, list)
        ] if isinstance(parsed.get("rows"), list) else []
        body_md = str(parsed.get("body_markdown") or "").strip()
    else:
        fmt = requested_fmt
        title = instruction[:60].strip() or "WorkMesh Export"
        headers = ["Item", "Details"]
        rows = [["Summary", raw_output.strip() or instruction]]
        body_md = raw_output.strip() or instruction

    spec = ArtifactGenerateInput(
        title=title,
        format=fmt,
        headers=headers,
        rows=rows,
        body_markdown=body_md,
    )
    return generate_artifact(spec).model_dump()


def office_agent_node(state: AgentState) -> dict[str, Any]:
    """Execute enterprise office workflow drafting and action item structuring."""
    query = state.get("query", "")
    agent_path = list(state.get("agent_path") or [])
    agent_path.append("office_agent")
    agent_steps = list(state.get("agent_steps") or [])

    raw_history = state.get("messages") or []
    chat_history = [
        ChatMessage(role=msg.get("role", "user"), content=msg.get("content", ""))
        for msg in raw_history
        if isinstance(msg, dict) and msg.get("content")
    ]

    is_email = bool(_EMAIL_INTENT_RE.search(query))
    is_diagram = not is_email and bool(_DIAGRAM_INTENT_RE.search(query))
    is_chart = not is_email and not is_diagram and bool(_CHART_INTENT_RE.search(query))
    is_transform = not is_email and not is_chart and bool(_TRANSFORM_INTENT_RE.search(query))
    is_artifact = not is_email and not is_chart and not is_transform and bool(_ARTIFACT_INTENT_RE.search(query))
    is_analysis = (
        not is_email
        and not is_chart
        and not is_transform
        and not is_artifact
        and bool(_DATA_ANALYSIS_INTENT_RE.search(query))
    )
    draft_payload: dict[str, Any] | None = None
    artifact_payload: dict[str, Any] | None = None
    analysis_ran = False

    try:
        if is_email:
            draft_payload = generate_email_draft_payload(instruction=query)
            cc_line = f"\n* **CC:** {', '.join(draft_payload['cc'])}" if draft_payload["cc"] else ""
            draft = (
                f"I have prepared an email draft for your review:\n\n"
                f"* **To:** {draft_payload['to']}{cc_line}\n"
                f"* **Subject:** {draft_payload['subject']}\n\n"
                f"{draft_payload['body']}\n\n"
                "> ⚠️ **WorkMesh Safe Execution Notice**: This draft is awaiting your explicit approval before sending."
            )
        elif is_chart:
            chart_prompt = (
                f"Extract chart data for this request as JSON ONLY with keys "
                f'"title" (string), "chart_type" ("bar"|"line"|"pie"), "labels" (list of strings), '
                f'and "values" (list of numbers).\nRequest: {query}'
            )
            raw_spec = call_gemini_api(
                system_prompt="Return ONLY valid JSON for chart plotting.",
                user_prompt=chart_prompt,
                chat_history=chat_history,
            )
            spec = _extract_chart_spec(raw_spec)
            png_bytes, chart_res = generate_chart_in_sandbox(
                title=spec["title"],
                labels=spec["labels"],
                values=spec["values"],
                chart_type=spec["chart_type"],
            )
            if chart_res.success and png_bytes:
                slug = re.sub(r"[^a-z0-9]+", "-", spec["title"].lower()).strip("-")[:48] or "chart"
                artifact_payload = {
                    "file_name": f"{slug}.png",
                    "mime_type": "image/png",
                    "format": "png",
                    "file_size": len(png_bytes),
                    "content_base64": base64.b64encode(png_bytes).decode("ascii"),
                }
                draft = f"I generated your **{spec['chart_type']}** chart (`{artifact_payload['file_name']}`) in the sandbox."
            else:
                draft = "I could not generate the chart image in the sandbox. Please check your data and try again."
        elif is_transform:
            tabular_doc = _find_tabular_document(
                state.get("company_id", ""),
                state.get("document_ids"),
            )
            if tabular_doc:
                file_name, storage_key = tabular_doc
                file_bytes = download_object(storage_key)
                preview_text = parse_document(file_name, file_bytes)
                target_format: str | None = None
                if re.search(r"\b(?:xlsx|excel)\b", query, re.IGNORECASE):
                    target_format = "xlsx"
                elif re.search(r"\bcsv\b", query, re.IGNORECASE):
                    target_format = "csv"

                export_name, output_bytes, exec_res = transform_tabular_data(
                    file_name=file_name,
                    file_bytes=file_bytes,
                    instruction=query,
                    preview_text=preview_text,
                    target_format=target_format,
                )
                if exec_res.success and output_bytes:
                    inferred_ext = Path(file_name).suffix.lstrip(".").lower()
                    out_ext = "xlsx" if (target_format or inferred_ext) == "xlsx" else "csv"
                    mime_type = (
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        if out_ext == "xlsx"
                        else "text/csv"
                    )
                    artifact_payload = {
                        "file_name": export_name,
                        "mime_type": mime_type,
                        "format": out_ext,
                        "file_size": len(output_bytes),
                        "content_base64": base64.b64encode(output_bytes).decode("ascii"),
                    }
                    summary = exec_res.stdout or "Transformation completed cleanly."
                    draft = (
                        f"I edited `{file_name}` in the sandbox and exported `{export_name}`.\n\n"
                        f"{summary}"
                    )
                else:
                    draft = (
                        f"I attempted to transform `{file_name}` in the sandbox, but the script did not complete cleanly: "
                        f"{exec_res.stderr or 'No output file produced.'}"
                    )
            else:
                draft = (
                    "I could not find an uploaded CSV or Excel spreadsheet in your workspace to edit. "
                    "Please upload or attach a `.csv` or `.xlsx` file and try again."
                )
        elif is_artifact:
            artifact_payload = generate_artifact_payload(
                instruction=query,
                company_id=state.get("company_id", ""),
                chat_history=chat_history,
                document_ids=state.get("document_ids"),
                user_memories=state.get("user_memories"),
            )
            draft = (
                f"I have generated your **{artifact_payload['format'].upper()}** file "
                f"(`{artifact_payload['file_name']}`). Use the download card below to save it."
            )
        elif is_analysis:
            tabular_doc = _find_tabular_document(
                state.get("company_id", ""),
                state.get("document_ids"),
            )

            if tabular_doc:
                file_name, storage_key = tabular_doc
                file_bytes = download_object(storage_key)
                preview_text = parse_document(file_name, file_bytes)
                _, exec_res = analyze_tabular_data(
                    file_name=file_name,
                    file_bytes=file_bytes,
                    question=query,
                    preview_text=preview_text,
                )
                analysis_ran = True
                if exec_res.success and exec_res.stdout:
                    draft = (
                        f"### Analysis of `{file_name}`\n\n"
                        f"{exec_res.stdout}"
                    )
                else:
                    draft = (
                        f"I attempted to analyze `{file_name}` in the sandbox, but the script did not complete cleanly: "
                        f"{exec_res.stderr or 'No output produced.'}"
                    )
            else:
                effective_prompt = OFFICE_AGENT_SYSTEM_PROMPT + build_memory_system_suffix(
                    state.get("user_memories")
                )
                draft = call_gemini_api(
                    system_prompt=effective_prompt,
                    user_prompt=f"Office Task Request: {query}",
                    chat_history=chat_history,
                )
        else:
            effective_prompt = OFFICE_AGENT_SYSTEM_PROMPT + build_memory_system_suffix(
                state.get("user_memories")
            )
            draft = call_gemini_api(
                system_prompt=effective_prompt,
                user_prompt=f"Office Task Request: {query}",
                chat_history=chat_history,
            )
    except Exception as exc:  # noqa: BLE001
        logger.error("Office agent drafting error: %s", exc)
        draft = (
            "I encountered an issue preparing this office draft. "
            "Please refine your prompt or try again."
        )
        draft_payload = None
        artifact_payload = None

    if draft_payload is not None:
        agent_steps.append(
            {
                "step": "office_agent",
                "label": "Office Agent (MCP Email Draft)",
                "status": "passed",
                "detail": f"Prepared structured email draft for {draft_payload.get('to', 'recipient')}",
            }
        )
    elif artifact_payload is not None:
        agent_steps.append(
            {
                "step": "office_agent",
                "label": "Office Agent (MCP Artifact Tool)",
                "status": "passed",
                "detail": f"Generated {artifact_payload['format'].upper()} artifact: {artifact_payload['file_name']}",
            }
        )
    elif analysis_ran:
        agent_steps.append(
            {
                "step": "sandbox_analyst",
                "label": "Sandboxed Data Analyst",
                "status": "passed",
                "detail": "Executed isolated Python analysis on uploaded spreadsheet",
            }
        )
    else:
        agent_steps.append(
            {
                "step": "office_agent",
                "label": "Office Agent",
                "status": "passed",
                "detail": "Generated structured office memo / action checklist",
            }
        )

    result: dict[str, Any] = {
        "current_agent": "office_agent",
        "route": "FINISH",
        "final_response": draft,
        "citations": [],
        "agent_path": agent_path,
        "agent_steps": agent_steps,
    }
    if draft_payload is not None:
        result["draft_payload"] = draft_payload
    if artifact_payload is not None:
        result["artifact_payload"] = artifact_payload

    return result
