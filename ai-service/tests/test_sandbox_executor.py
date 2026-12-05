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


def test_transform_tabular_data_edits_and_exports_csv() -> None:
    """transform_tabular_data executes generated csv code and returns edited CSV bytes."""
    from unittest.mock import patch

    from app.services.sandbox_executor import transform_tabular_data

    csv_bytes = b"name,dept,salary\nAlice,Eng,100\nAlice,Eng,100\nBob,HR,80\n"
    fake_code = (
        "```python\n"
        "import csv\n"
        "with open('data.csv', newline='', encoding='utf-8') as f:\n"
        "    rows = list(csv.reader(f))\n"
        "header, body = rows[0], rows[1:]\n"
        "seen = []\n"
        "for r in body:\n"
        "    if r not in seen:\n"
        "        seen.append(r)\n"
        "with open('output.csv', 'w', newline='', encoding='utf-8') as f:\n"
        "    writer = csv.writer(f)\n"
        "    writer.writerow(header)\n"
        "    writer.writerows(seen)\n"
        "print(f'Exported {len(seen)} unique rows')\n"
        "```"
    )
    with patch("app.services.sandbox_executor.call_gemini_api", return_value=fake_code):
        _, out_bytes, res = transform_tabular_data(
            file_name="salaries.csv",
            file_bytes=csv_bytes,
            instruction="Remove duplicate rows and export CSV",
            preview_text="name,dept,salary",
            target_format="csv",
        )
    assert res.success is True
    assert "Exported 2 unique rows" in res.stdout
    decoded = out_bytes.decode("utf-8")
    assert decoded.count("Alice") == 1
    assert "Bob" in decoded


def test_transform_tabular_data_exports_xlsx() -> None:
    """transform_tabular_data can re-export an edited spreadsheet as XLSX."""
    from unittest.mock import patch

    from app.services.sandbox_executor import transform_tabular_data

    csv_bytes = b"item,qty\nPen,10\nNotebook,5\n"
    fake_code = (
        "```python\n"
        "import csv\n"
        "with open('data.csv', newline='', encoding='utf-8') as f:\n"
        "    rows = list(csv.reader(f))\n"
        "out_rows = [rows[0] + ['double_qty']]\n"
        "for r in rows[1:]:\n"
        "    out_rows.append(r + [str(int(r[1]) * 2)])\n"
        "with open('output.csv', 'w', newline='', encoding='utf-8') as f:\n"
        "    csv.writer(f).writerows(out_rows)\n"
        "print('Added double_qty column')\n"
        "```"
    )
    with patch("app.services.sandbox_executor.call_gemini_api", return_value=fake_code):
        _, out_bytes, res = transform_tabular_data(
            file_name="inventory.csv",
            file_bytes=csv_bytes,
            instruction="Add double_qty column and export as xlsx",
            preview_text="item,qty",
            target_format="xlsx",
        )
    assert res.success is True
    assert "Added double_qty column" in res.stdout
    # XLSX files are ZIP archives starting with PK\x03\x04
    assert out_bytes.startswith(b"PK\x03\x04")
