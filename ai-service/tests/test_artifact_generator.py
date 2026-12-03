"""Tests for MCP artifact schemas and CSV/XLSX/PDF generation."""

import base64
import io
import zipfile

from app.mcp.artifact_tools import ArtifactGenerateInput
from app.services.artifact_generator import generate_artifact


def test_generate_csv_artifact() -> None:
    spec = ArtifactGenerateInput(
        title="Q3 Onboarding Checklist",
        format="csv",
        headers=["Task", "Owner", "Status"],
        rows=[["Laptop Setup", "IT", "Done"], ["Security Training", "HR", "Pending"]],
    )
    result = generate_artifact(spec)

    assert result.file_name == "q3-onboarding-checklist.csv"
    assert result.format == "csv"
    assert result.file_size > 0

    decoded = base64.b64decode(result.content_base64).decode("utf-8")
    assert "Task,Owner,Status" in decoded
    assert "Laptop Setup,IT,Done" in decoded


def test_generate_xlsx_artifact() -> None:
    spec = ArtifactGenerateInput(
        title="Expense Summary",
        format="xlsx",
        headers=["Category", "Amount"],
        rows=[["Travel", "1200"], ["Software", "450"]],
    )
    result = generate_artifact(spec)

    assert result.file_name == "expense-summary.xlsx"
    assert result.format == "xlsx"
    raw = base64.b64decode(result.content_base64)
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        names = zf.namelist()
        assert "[Content_Types].xml" in names
        assert "xl/worksheets/sheet1.xml" in names
        sheet = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
        assert "Travel" in sheet
        assert "1200" in sheet


def test_generate_pdf_artifact() -> None:
    spec = ArtifactGenerateInput(
        title="Leave Policy Brief",
        format="pdf",
        body_markdown="Employees receive 20 days of annual leave.",
    )
    result = generate_artifact(spec)

    assert result.file_name == "leave-policy-brief.pdf"
    assert result.format == "pdf"
    raw = base64.b64decode(result.content_base64)
    assert raw.startswith(b"%PDF-1.4")
