"""Isolated Python sandbox executor for safe CSV/XLSX data analysis."""

from __future__ import annotations

import logging
import os
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

from app.services.llm import call_gemini_api

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_SECONDS = 10
MAX_OUTPUT_CHARS = 8000

_DISALLOWED_CODE_RE = re.compile(
    r"\b(?:subprocess|socket|urllib|requests|httpx|eval|exec|__import__|os\.environ|os\.system|popen)\b"
)
_CODE_FENCE_RE = re.compile(r"```(?:python)?\s*(.*?)```", re.DOTALL | re.IGNORECASE)

DATA_ANALYST_SYSTEM_PROMPT = """You are a Python data analysis code generator.
Given a user question and the column headers / sample rows of a spreadsheet file saved in the current working directory as `data_file` (`data.csv` or `data.xlsx`), write a short, self-contained Python 3 script that computes the exact answer and prints a clear, concise summary to stdout.

Rules:
1. Only use Python standard library modules (`csv`, `json`, `math`, `statistics`, `collections`, `datetime`) and `openpyxl` (if reading `.xlsx`). Do NOT use `pandas`, `subprocess`, `socket`, `urllib`, `requests`, or `os.environ`.
2. Read from `data.csv` (using `csv.DictReader` with `encoding="utf-8-sig"`) or `data.xlsx` (using `openpyxl.load_workbook("data.xlsx", read_only=True, data_only=True)`).
3. Handle numeric parsing safely (strip `$`, `,`, whitespace; skip blank/invalid cells).
4. Print clear, human-readable results (Markdown bullet points or a small Markdown table) to stdout.
5. Output ONLY the Python code. No explanations outside code.
"""


@dataclass(frozen=True)
class SandboxExecutionResult:
    """Result from executing a Python script inside the isolated sandbox."""

    success: bool
    stdout: str
    stderr: str
    exit_code: int
    timed_out: bool = False


def validate_sandbox_code(code: str) -> None:
    """Reject obviously dangerous imports or system/network calls before execution."""
    match = _DISALLOWED_CODE_RE.search(code)
    if match:
        raise ValueError(f"Disallowed operation in sandbox script: {match.group(0)}")


def extract_python_code(raw_output: str) -> str:
    """Strip markdown fences from LLM-generated Python code."""
    match = _CODE_FENCE_RE.search(raw_output)
    return (match.group(1) if match else raw_output).strip()


def execute_python_in_sandbox(
    code: str,
    files: dict[str, bytes] | None = None,
    timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS,
) -> SandboxExecutionResult:
    """Execute Python code in an isolated temp directory with scrubbed environment."""
    validate_sandbox_code(code)

    with tempfile.TemporaryDirectory(prefix="workmesh_sandbox_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        for rel_name, content in (files or {}).items():
            safe_name = Path(rel_name).name
            (tmp_path / safe_name).write_bytes(content)

        script_path = tmp_path / "analyze.py"
        script_path.write_text(code, encoding="utf-8")

        # Scrub all application secrets (DATABASE_URL, GEMINI_API_KEY, AWS_*, etc.)
        scrubbed_env = {
            "PATH": os.environ.get("PATH", ""),
            "PYTHONIOENCODING": "utf-8",
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        if "SYSTEMROOT" in os.environ:
            scrubbed_env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]

        try:
            proc = subprocess.run(
                [sys.executable, "-I", str(script_path)],
                cwd=str(tmp_path),
                env=scrubbed_env,
                capture_output=True,
                text=True,
                timeout=timeout_seconds,
                check=False,
            )
            return SandboxExecutionResult(
                success=proc.returncode == 0,
                stdout=(proc.stdout or "")[:MAX_OUTPUT_CHARS].strip(),
                stderr=(proc.stderr or "")[:MAX_OUTPUT_CHARS].strip(),
                exit_code=proc.returncode,
                timed_out=False,
            )
        except subprocess.TimeoutExpired:
            return SandboxExecutionResult(
                success=False,
                stdout="",
                stderr=f"Sandbox execution timed out after {timeout_seconds}s.",
                exit_code=-1,
                timed_out=True,
            )


def analyze_tabular_data(
    file_name: str,
    file_bytes: bytes,
    question: str,
    preview_text: str = "",
) -> tuple[str, SandboxExecutionResult]:
    """Generate and run a sandboxed Python analysis script over CSV/XLSX bytes."""
    ext = Path(file_name).suffix.lower()
    target_name = "data.xlsx" if ext == ".xlsx" else "data.csv"

    user_prompt = (
        f"File name: {file_name} (saved as `{target_name}`)\n"
        f"Question: {question}\n\n"
        f"Schema & sample rows:\n{preview_text[:3000]}"
    )
    raw_code = call_gemini_api(
        system_prompt=DATA_ANALYST_SYSTEM_PROMPT,
        user_prompt=user_prompt,
        chat_history=[],
    )
    code = extract_python_code(raw_code)
    result = execute_python_in_sandbox(code=code, files={target_name: file_bytes})
    return code, result
