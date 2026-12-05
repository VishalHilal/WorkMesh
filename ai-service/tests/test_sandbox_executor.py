"""Unit tests for isolated Python sandbox executor and tabular data analyst."""

from __future__ import annotations

from unittest.mock import patch

import pytest

from app.services.sandbox_executor import (
    analyze_tabular_data,
    execute_python_in_sandbox,
    validate_sandbox_code,
)


def test_execute_python_in_sandbox_computes_csv_aggregation() -> None:
    """Sandbox executes valid CSV aggregation and returns exact stdout."""
    csv_bytes = b"department,amount\nEngineering,1200\nHR,300\nEngineering,800\n"
    code = (
        "import csv\n"
        "from collections import defaultdict\n"
        "totals = defaultdict(float)\n"
        "with open('data.csv', encoding='utf-8-sig') as f:\n"
        "    for row in csv.DictReader(f):\n"
        "        totals[row['department']] += float(row['amount'])\n"
        "print(f'Engineering={totals[\"Engineering\"]:.0f}, HR={totals[\"HR\"]:.0f}')\n"
    )
    res = execute_python_in_sandbox(code=code, files={"data.csv": csv_bytes})
    assert res.success is True
    assert res.exit_code == 0
    assert "Engineering=2000, HR=300" in res.stdout


def test_sandbox_blocks_disallowed_operations() -> None:
    """validate_sandbox_code rejects subprocess, socket, and os.environ access."""
    with pytest.raises(ValueError, match="Disallowed operation"):
        validate_sandbox_code("import os\nprint(os.environ)")
    with pytest.raises(ValueError, match="Disallowed operation"):
        validate_sandbox_code("import subprocess\nsubprocess.run(['ls'])")
    with pytest.raises(ValueError, match="Disallowed operation"):
        validate_sandbox_code("import socket\nsocket.socket()")


def test_sandbox_enforces_timeout() -> None:
    """execute_python_in_sandbox terminates runaway scripts on timeout."""
    res = execute_python_in_sandbox(
        code="while True:\n    pass\n",
        timeout_seconds=1,
    )
    assert res.success is False
    assert res.timed_out is True
    assert "timed out" in res.stderr.lower()


def test_analyze_tabular_data_uses_generated_script() -> None:
    """analyze_tabular_data executes mocked LLM-generated script over CSV bytes."""
    csv_bytes = b"item,cost\nLaptop,1500\nMonitor,400\n"
    mock_script = (
        "```python\n"
        "import csv\n"
        "with open('data.csv', encoding='utf-8-sig') as f:\n"
        "    total = sum(float(r['cost']) for r in csv.DictReader(f))\n"
        "print(f'Total Cost: ${total:.2f}')\n"
        "```"
    )
    with patch("app.services.sandbox_executor.call_gemini_api", return_value=mock_script):
        _, res = analyze_tabular_data(
            file_name="expenses.csv",
            file_bytes=csv_bytes,
            question="What is the total cost?",
            preview_text="item, cost",
        )
    assert res.success is True
    assert "Total Cost: $1900.00" in res.stdout


def test_generate_chart_in_sandbox_produces_valid_png() -> None:
    """generate_chart_in_sandbox returns valid PNG bytes inside the isolated sandbox."""
    from app.services.sandbox_executor import generate_chart_in_sandbox

    png_bytes, res = generate_chart_in_sandbox(
        title="Department Spend",
        labels=["Engineering", "HR", "Marketing"],
        values=[12000.0, 4500.0, 7800.0],
        chart_type="bar",
    )
    assert res.success is True
    assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    assert len(png_bytes) > 100
