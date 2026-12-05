import csv
import io
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from docx import Document as DocxDocument
from pypdf import PdfReader


def extract_text_from_pdf(content: bytes) -> str:
    """Extract plain text from PDF bytes using pypdf."""
    reader = PdfReader(io.BytesIO(content))
    pages_text = []
    for page in reader.pages:
        text = page.extract_text()
        if text:
            pages_text.append(text.strip())
    return "\n\n".join(pages_text)


def extract_text_from_docx(content: bytes) -> str:
    """Extract plain text from Word DOCX bytes using python-docx."""
    doc = DocxDocument(io.BytesIO(content))
    paragraphs = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
    return "\n\n".join(paragraphs)


def extract_text_from_txt(content: bytes) -> str:
    """Decode raw bytes as UTF-8 string with fallback."""
    return content.decode("utf-8", errors="replace").strip()


def extract_text_from_csv(content: bytes, max_rows: int = 200) -> str:
    """Extract structured header and row summary text from CSV bytes."""
    decoded = content.decode("utf-8", errors="replace")
    rows = list(csv.reader(io.StringIO(decoded)))
    if not rows:
        return ""
    header = rows[0]
    lines = [
        f"Spreadsheet (CSV) | Columns ({len(header)}): {', '.join(header)} | Total data rows: {max(0, len(rows) - 1)}"
    ]
    for idx, row in enumerate(rows[: max_rows + 1]):
        lines.append(f"Row {idx}: " + " | ".join(str(cell).strip() for cell in row))
    return "\n".join(lines)


def _extract_xlsx_via_stdlib(content: bytes, max_rows: int = 200) -> str:
    """Lightweight fallback XLSX parser using zipfile + XML when openpyxl is unavailable."""
    with zipfile.ZipFile(io.BytesIO(content)) as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}t") or si.tag == "t":
                    shared_strings.append(si.text or "")

        sheet_names = sorted(
            n for n in zf.namelist() if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
        )
        if not sheet_names:
            return ""
        sheet_root = ET.fromstring(zf.read(sheet_names[0]))
        rows: list[list[str]] = []
        for row_el in sheet_root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            row_vals: list[str] = []
            for cell in row_el:
                cell_type = cell.attrib.get("t", "")
                val = ""
                for child in cell:
                    if child.tag.endswith("}v") or child.tag == "v":
                        raw = child.text or ""
                        if cell_type == "s" and raw.isdigit() and int(raw) < len(shared_strings):
                            val = shared_strings[int(raw)]
                        else:
                            val = raw
                row_vals.append(val)
            if any(v.strip() for v in row_vals):
                rows.append(row_vals)
            if len(rows) > max_rows:
                break

    if not rows:
        return ""
    header = rows[0]
    lines = [
        f"Spreadsheet (XLSX) | Columns ({len(header)}): {', '.join(header)} | Rows indexed: {max(0, len(rows) - 1)}"
    ]
    for idx, r in enumerate(rows):
        lines.append(f"Row {idx}: " + " | ".join(r))
    return "\n".join(lines)


def extract_text_from_xlsx(content: bytes, max_rows: int = 200) -> str:
    """Extract structured sheet text from Excel XLSX bytes."""
    try:
        import openpyxl  # type: ignore[import-untyped]
    except ImportError:
        return _extract_xlsx_via_stdlib(content, max_rows=max_rows)

    wb = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    parts: list[str] = []
    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        rows: list[list[str]] = []
        for row in ws.iter_rows(values_only=True):
            str_row = ["" if v is None else str(v).strip() for v in row]
            if any(str_row):
                rows.append(str_row)
            if len(rows) > max_rows:
                break
        if not rows:
            continue
        header = rows[0]
        parts.append(
            f"Sheet '{sheet_name}' (XLSX) | Columns ({len(header)}): {', '.join(header)} | Rows indexed: {max(0, len(rows) - 1)}"
        )
        for idx, r in enumerate(rows):
            parts.append(f"Row {idx}: " + " | ".join(r))
    wb.close()
    return "\n".join(parts)


def parse_document(file_name: str, content: bytes) -> str:
    """Parse document bytes into extracted text based on file extension."""
    ext = Path(file_name).suffix.lower()

    if ext == ".pdf":
        return extract_text_from_pdf(content)
    if ext == ".docx":
        return extract_text_from_docx(content)
    if ext == ".txt":
        return extract_text_from_txt(content)
    if ext == ".csv":
        return extract_text_from_csv(content)
    if ext == ".xlsx":
        return extract_text_from_xlsx(content)
    raise ValueError(
        f"Unsupported file type: {ext}. Only PDF, DOCX, TXT, CSV, and XLSX are supported."
    )
