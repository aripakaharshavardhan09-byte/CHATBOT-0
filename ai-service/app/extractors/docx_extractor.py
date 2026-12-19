from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable, List, Optional, Tuple
from zipfile import BadZipFile

from app.config import get_settings
from app.extractors.pdf_extractor import build_extraction_report
from app.extractors.text_cleaner import (
    count_words,
    normalize_whitespace,
    table_to_markdown,
)
from app.ocr.ocr_engine import get_ocr_engine
from app.schemas import ExtractionReport, PageResult

logger = logging.getLogger(__name__)


def _iter_block_items(doc):
    """Yield paragraphs and tables in the exact order they appear in the DOCX XML body."""
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    body = doc.element.body
    for child in body.iterchildren():
        if isinstance(child, CT_P):
            yield Paragraph(child, doc)
        elif isinstance(child, CT_Tbl):
            yield Table(child, doc)


def _has_explicit_page_break(paragraph) -> bool:
    """Detect explicit page breaks embedded inside DOCX XML runs."""
    xml = paragraph._p.xml or ""
    return 'w:type="page"' in xml or "lastRenderedPageBreak" in xml


def extract_docx(
    file_path: Path,
    max_pages: Optional[int] = None,
    progress_callback: Optional[Callable[[int, int, str], None]] = None,
) -> Tuple[List[PageResult], ExtractionReport]:
    """
    Extract headings, paragraphs, lists, tables, and section/page metadata from a DOCX file.
    Groups content into logical pages using explicit breaks or ~450-word section estimates
    so page citations remain reliable even when Word XML omits rendered page breaks.
    """
    from docx import Document as DocxDocument
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    settings = get_settings()
    page_limit = max_pages or settings.max_pages
    ocr_engine = get_ocr_engine()

    if not file_path.exists():
        raise FileNotFoundError(f"DOCX file not found: {file_path}")
    if file_path.stat().st_size == 0:
        raise ValueError("Uploaded DOCX file is empty (0 bytes).")

    try:
        doc = DocxDocument(str(file_path))
    except (BadZipFile, Exception) as exc:
        raise ValueError(f"Corrupted or unreadable DOCX file: {exc}") from exc

    pages: List[PageResult] = []
    warnings: List[str] = []
    current_lines: List[str] = []
    current_heading: Optional[str] = None
    current_tables = 0
    current_words = 0
    page_num = 1
    saw_real_breaks = False
    approx_words_per_page = 450

    def flush_page(force: bool = False) -> None:
        nonlocal current_lines, current_tables, current_words, page_num
        joined = normalize_whitespace("\n\n".join(current_lines))
        if not joined and not force:
            return
        words = count_words(joined)
        is_blank = words == 0
        pages.append(
            PageResult(
                pageNumber=page_num,
                text=joined,
                rawChars=len(joined),
                wordCount=words,
                sectionHeading=current_heading,
                extractionMethod="blank" if is_blank else "python-docx",
                isBlank=is_blank,
                hasTables=current_tables > 0,
                tableCount=current_tables,
            )
        )
        page_num += 1
        current_lines = []
        current_tables = 0
        current_words = 0

    for item in _iter_block_items(doc):
        if isinstance(item, Paragraph):
            text = (item.text or "").strip()
            style_name = (item.style.name if item.style else "") or ""

            if _has_explicit_page_break(item) and current_lines:
                saw_real_breaks = True
                flush_page()

            if not text:
                continue

            if style_name.lower().startswith("heading"):
                level_digits = "".join(ch for ch in style_name if ch.isdigit())
                level = int(level_digits) if level_digits else 2
                prefix = "#" * min(max(level, 1), 4)
                current_heading = text[:120]
                current_lines.append(f"{prefix} {text}")
            elif "list" in style_name.lower():
                current_lines.append(f"- {text}")
            else:
                current_lines.append(text)

            current_words += count_words(text)
            if not saw_real_breaks and current_words >= approx_words_per_page:
                flush_page()

        elif isinstance(item, Table):
            rows: List[List[Optional[str]]] = []
            for row in item.rows:
                rows.append([cell.text for cell in row.cells])
            md = table_to_markdown(rows)
            if md:
                current_tables += 1
                current_lines.append(md)
                current_words += count_words(md)
                if not saw_real_breaks and current_words >= approx_words_per_page + 120:
                    flush_page()

    if current_lines or not pages:
        flush_page(force=not pages)

    if len(pages) > page_limit:
        raise ValueError(
            f"DOCX contains approximately {len(pages)} pages, exceeding the configured maximum of {page_limit} pages."
        )

    if progress_callback:
        progress_callback(len(pages), len(pages), f"Extracted {len(pages)} section/page(s) from DOCX")

    if not saw_real_breaks and len(pages) > 1:
        warnings.append(
            "DOCX file did not contain explicit rendered page breaks; pages are logically estimated (~450 words/page) for citation navigation."
        )

    report = build_extraction_report(
        pages=pages,
        total_pages=len(pages),
        ocr_available=ocr_engine.is_available,
        warnings=warnings,
    )
    return pages, report
