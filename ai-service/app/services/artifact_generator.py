"""Zero-dependency CSV, XLSX (OOXML), and PDF artifact generator."""

from __future__ import annotations

import base64
import csv
import io
import re
import zipfile
from xml.sax.saxutils import escape

from app.mcp.artifact_tools import (
    ArtifactFormat,
    ArtifactGenerateInput,
    ArtifactPayload,
)
from app.services.report_generator import _render_pdf_bytes

_MIME_TYPES: dict[ArtifactFormat, str] = {
    "csv": "text/csv;charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
}


def _slugify(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    return slug[:60] or "workmesh-artifact"


def _col_letter(index: int) -> str:
    """Convert 1-based column index (1 -> A, 27 -> AA) to Excel column letters."""
    result = ""
    while index > 0:
        index, rem = divmod(index - 1, 26)
        result = chr(65 + rem) + result
    return result


def _render_csv_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    if headers:
        writer.writerow(headers)
    for row in rows:
        writer.writerow(row)
    return buf.getvalue().encode("utf-8")


def _render_xlsx_bytes(headers: list[str], rows: list[list[str]]) -> bytes:
    """Build a minimal valid OOXML .xlsx workbook using Python stdlib only."""
    all_rows: list[list[str]] = []
    if headers:
        all_rows.append(headers)
    all_rows.extend(rows)
    if not all_rows:
        all_rows = [["No data"]]

    sheet_rows_xml: list[str] = []
    for r_idx, row in enumerate(all_rows, start=1):
        cells_xml: list[str] = []
        for c_idx, val in enumerate(row, start=1):
            ref = f"{_col_letter(c_idx)}{r_idx}"
            safe_val = escape(str(val))
            cells_xml.append(
                f'<c r="{ref}" t="inlineStr"><is><t>{safe_val}</t></is></c>'
            )
        sheet_rows_xml.append(f'<row r="{r_idx}">{"".join(cells_xml)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetData>{"".join(sheet_rows_xml)}</sheetData>'
        "</worksheet>"
    )

    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    )

    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/>'
        "</Relationships>"
    )

    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>'
        "</workbook>"
    )

    workbook_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        "</Relationships>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", rels_xml)
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", workbook_rels_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


def generate_artifact(spec: ArtifactGenerateInput) -> ArtifactPayload:
    """Render CSV, XLSX, or PDF bytes and wrap in a base64 ArtifactPayload."""
    headers = list(spec.headers)
    rows = list(spec.rows)

    if spec.format in ("csv", "xlsx") and not rows and spec.body_markdown.strip():
        headers = headers or ["Item", "Details"]
        rows = [
            [str(idx), line.strip().lstrip("-*# ").strip()]
            for idx, line in enumerate(spec.body_markdown.splitlines(), start=1)
            if line.strip()
        ]

    if spec.format == "csv":
        raw_bytes = _render_csv_bytes(headers, rows)
    elif spec.format == "xlsx":
        raw_bytes = _render_xlsx_bytes(headers, rows)
    else:
        body = spec.body_markdown.strip()
        if not body and (headers or rows):
            lines = []
            if headers:
                lines.append(" | ".join(headers))
            for r in rows:
                lines.append(" | ".join(r))
            body = "\n".join(lines)
        raw_bytes = _render_pdf_bytes(
            title=spec.title,
            template="executive_summary",
            body_markdown=body or spec.title,
            citations=[],
        )

    file_name = f"{_slugify(spec.title)}.{spec.format}"
    return ArtifactPayload(
        file_name=file_name,
        mime_type=_MIME_TYPES[spec.format],
        format=spec.format,
        file_size=len(raw_bytes),
        content_base64=base64.b64encode(raw_bytes).decode("ascii"),
    )
