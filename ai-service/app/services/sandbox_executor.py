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


_CHART_SCRIPT_TEMPLATE = '''
import json, struct, zlib

spec = json.loads(open("chart_spec.json", encoding="utf-8").read())
labels = spec.get("labels", [])[:12]
values = [float(v) for v in spec.get("values", [])[:12]]
title = str(spec.get("title", "Chart"))
chart_type = str(spec.get("chart_type", "bar")).lower()

try:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(7.2, 4.2), dpi=140)
    if chart_type == "line":
        ax.plot(labels, values, marker="o", color="#4f46e5", linewidth=2.4)
        ax.fill_between(range(len(labels)), values, color="#eef2ff", alpha=0.7)
    elif chart_type == "pie" and all(v >= 0 for v in values) and sum(values) > 0:
        ax.pie(values, labels=labels, autopct="%1.1f%%", startangle=140)
    else:
        bars = ax.bar(labels, values, color="#4f46e5", width=0.55)
        ax.bar_label(bars, fmt="%.1f", padding=3, fontsize=8)
    ax.set_title(title, fontsize=12, fontweight="bold", pad=12)
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    plt.xticks(rotation=20, ha="right", fontsize=8)
    plt.tight_layout()
    fig.savefig("chart.png", format="png")
    plt.close(fig)
except Exception:
    # Pure-Python RGBA PNG bar-chart renderer fallback when matplotlib is unavailable
    w, h = 640, 360
    buf = bytearray([255, 255, 255, 255] * (w * h))

    def fill_rect(x0, y0, x1, y1, r, g, b):
        for y in range(max(0, y0), min(h, y1)):
            row_off = y * w * 4
            for x in range(max(0, x0), min(w, x1)):
                idx = row_off + x * 4
                buf[idx] = r
                buf[idx + 1] = g
                buf[idx + 2] = b
                buf[idx + 3] = 255

    # Plot baseline & left axis
    fill_rect(56, 300, 600, 302, 148, 163, 184)
    fill_rect(56, 40, 58, 302, 148, 163, 184)
    n = max(1, len(values))
    max_v = max([abs(v) for v in values] + [1.0])
    slot = (520) // n
    bar_w = max(14, int(slot * 0.6))
    for i, val in enumerate(values):
        bh = int((max(0.0, val) / max_v) * 230)
        x0 = 72 + i * slot
        fill_rect(x0, 300 - bh, x0 + bar_w, 300, 79, 70, 229)

    def chunk(tag, data):
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw_rows = bytearray()
    for y in range(h):
        raw_rows.append(0)
        raw_rows.extend(buf[y * w * 4:(y + 1) * w * 4])

    png = (
        b"\\x89PNG\\r\\n\\x1a\\n"
        + chunk(b"IHDR", struct.pack("!IIBBBBB", w, h, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(raw_rows), level=6))
        + chunk(b"IEND", b"")
    )
    open("chart.png", "wb").write(png)

open("chart_b64.txt", "w", encoding="ascii").write(
    __import__("base64").b64encode(open("chart.png", "rb").read()).decode("ascii")
)
print("CHART_OK")
'''


def generate_chart_in_sandbox(
    title: str,
    labels: list[str],
    values: list[float],
    chart_type: str = "bar",
) -> tuple[bytes, SandboxExecutionResult]:
    """Generate a PNG chart inside the isolated sandbox and return PNG bytes."""
    import base64
    import json

    spec_bytes = json.dumps(
        {
            "title": title,
            "labels": labels,
            "values": values,
            "chart_type": chart_type,
        }
    ).encode("utf-8")

    # Note: we allow base64 in the sandbox via a small wrapper that prints base64 stdout
    script = (
        "import base64\n"
        + _CHART_SCRIPT_TEMPLATE.replace(
            'open("chart_b64.txt", "w", encoding="ascii").write(\n'
            '    __import__("base64").b64encode(open("chart.png", "rb").read()).decode("ascii")\n'
            ')\n'
            'print("CHART_OK")',
            'print(base64.b64encode(open("chart.png", "rb").read()).decode("ascii"))',
        )
    )
    res = execute_python_in_sandbox(code=script, files={"chart_spec.json": spec_bytes})
    if not res.success or not res.stdout:
        return b"", res
    png_bytes = base64.b64decode(res.stdout.splitlines()[-1].strip())
    return png_bytes, res

