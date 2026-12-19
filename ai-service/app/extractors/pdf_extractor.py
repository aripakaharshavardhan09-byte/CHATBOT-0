from __future__ import annotations

import logging
from pathlib import Path
from typing import Callable, List, Optional, Set, Tuple

from app.config import get_settings
from app.extractors.text_cleaner import (
    count_words,
    detect_repeated_headers_footers,
    infer_section_heading,
    normalize_whitespace,
    strip_headers_footers,
    table_to_markdown,
)
from app.ocr.ocr_engine import get_ocr_engine
from app.schemas import ExtractionReport, PageResult

logger = logging.getLogger(__name__)


def _extract_tables_with_pdfplumber(
    plumber_doc, page_index: int
) -> Tuple[str, int, str]:
    """Use pdfplumber as secondary extractor for tables and sparse/multi-column pages."""
    if plumber_doc is None or page_index >= len(plumber_doc.pages):
        return "", 0, ""
    try:
        p_page = plumber_doc.pages[page_index]
        tables_md: List[str] = []
        raw_tables = p_page.extract_tables() or []
        for tbl in raw_tables:
            md = table_to_markdown(tbl)
            if md:
                tables_md.append(md)
        fallback_text = p_page.extract_text(layout=False) or ""
        return "\n\n".join(tables_md), len(tables_md), fallback_text
    except Exception as exc:
        logger.debug("pdfplumber fallback error on page %s: %s", page_index + 1, exc)
        return "", 0, ""


def _order_blocks_reading_order(page) -> str:
    """
    Extract text from a PyMuPDF page while respecting multi-column reading order.
    Uses sort=False with block clustering: left column top-to-bottom, then right column.
    """
    try:
        blocks = page.get_text("blocks") or []
    except Exception:
        return page.get_text("text") or ""

    text_blocks = [b for b in blocks if len(b) >= 7 and b[6] == 0 and (b[4] or "").strip()]
    if not text_blocks:
        return page.get_text("text") or ""

    page_width = float(page.rect.width or 1.0)
    mid_x = page_width / 2.0

    # Heuristic: detect genuine two-column layout
    left_narrow = [b for b in text_blocks if b[2] <= mid_x + 12 and (b[2] - b[0]) < page_width * 0.55]
    right_narrow = [b for b in text_blocks if b[0] >= mid_x - 12 and (b[2] - b[0]) < page_width * 0.55]
    is_two_column = len(left_narrow) >= 3 and len(right_narrow) >= 3

    if not is_two_column:
        ordered = sorted(text_blocks, key=lambda b: (round(b[1], 1), round(b[0], 1)))
        return "\n\n".join(b[4].strip() for b in ordered)

    # Wide/full-width blocks stay above/below columns by y-position; columns grouped cleanly
    wide_blocks = [b for b in text_blocks if b not in left_narrow and b not in right_narrow]
    top_wide = [b for b in wide_blocks if b[1] < min(lb[1] for lb in left_narrow)]
    bottom_wide = [b for b in wide_blocks if b not in top_wide]

    top_wide.sort(key=lambda b: (b[1], b[0]))
    left_narrow.sort(key=lambda b: (b[1], b[0]))
    right_narrow.sort(key=lambda b: (b[1], b[0]))
    bottom_wide.sort(key=lambda b: (b[1], b[0]))

    ordered = top_wide + left_narrow + right_narrow + bottom_wide
    return "\n\n".join(b[4].strip() for b in ordered)


def extract_pdf(
    file_path: Path,
    max_pages: Optional[int] = None,
    force_ocr: bool = False,
    only_pages: Optional[List[int]] = None,
    progress_callback: Optional[Callable[[int, int, str], None]] = None,
) -> Tuple[List[PageResult], ExtractionReport]:
    """
    Extract every page sequentially from a PDF document using:
    - PyMuPDF as primary parser (multi-column aware)
    - pdfplumber as secondary parser (tables & fallback)
    - Tesseract OCR fallback for scanned / image-only pages
    """
    import fitz  # PyMuPDF

    settings = get_settings()
    page_limit = max_pages or settings.max_pages
    ocr_engine = get_ocr_engine()
    min_chars = settings.ocr_min_text_chars
    only_set: Optional[Set[int]] = set(only_pages) if only_pages else None

    if not file_path.exists():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    if file_path.stat().st_size == 0:
        raise ValueError("Uploaded PDF file is empty (0 bytes).")

    try:
        doc = fitz.open(str(file_path))
    except Exception as exc:
        raise ValueError(f"Corrupted or unreadable PDF file: {exc}") from exc

    if doc.is_encrypted:
        doc.close()
        raise ValueError("PDF is password-protected/encrypted and cannot be extracted.")

    total_pages = doc.page_count
    if total_pages == 0:
        doc.close()
        return [], ExtractionReport(
            totalPages=0,
            extractedPages=0,
            isComplete=False,
            ocrAvailable=ocr_engine.is_available,
            warnings=["PDF contains 0 pages."],
        )

    if total_pages > page_limit:
        doc.close()
        raise ValueError(
            f"Document has {total_pages} pages, exceeding the configured maximum of {page_limit} pages."
        )

    plumber_doc = None
    try:
        import pdfplumber  # type: ignore

        plumber_doc = pdfplumber.open(str(file_path))
    except Exception as exc:
        logger.warning("pdfplumber could not open PDF (continuing with PyMuPDF): %s", exc)

    raw_pages: List[PageResult] = []
    warnings: List[str] = []

    try:
        for idx in range(total_pages):
            page_num = idx + 1
            if only_set is not None and page_num not in only_set:
                continue

            if progress_callback:
                progress_callback(page_num, total_pages, f"Extracting page {page_num} of {total_pages}")

            page_result = PageResult(pageNumber=page_num)
            try:
                page = doc.load_page(idx)
                text = _order_blocks_reading_order(page)
                images = page.get_images(full=False) or []
                has_images = len(images) > 0

                # Secondary extraction via pdfplumber for tables or very sparse text
                table_md, table_count, plumber_text = _extract_tables_with_pdfplumber(
                    plumber_doc, idx
                )
                if table_count > 0:
                    page_result.hasTables = True
                    page_result.tableCount = table_count

                cleaned_primary = normalize_whitespace(text)
                cleaned_plumber = normalize_whitespace(plumber_text)

                if len(cleaned_primary) < min_chars and len(cleaned_plumber) > len(cleaned_primary):
                    chosen_text = cleaned_plumber
                    page_result.extractionMethod = "pdfplumber"
                else:
                    chosen_text = cleaned_primary
                    page_result.extractionMethod = "pymupdf"

                if table_md and table_md not in chosen_text:
                    # Append structured markdown table representation to preserve table relationships
                    chosen_text = f"{chosen_text}\n\n[Extracted Tables]\n{table_md}".strip()

                # Detect blank vs image-only page
                if len(chosen_text) == 0 and not has_images:
                    page_result.isBlank = True
                    page_result.extractionMethod = "blank"
                    page_result.text = ""
                    raw_pages.append(page_result)
                    continue

                needs_ocr = (
                    (force_ocr and ocr_engine.is_available)
                    or (has_images and len(chosen_text) < min_chars)
                )
                if needs_ocr:
                    page_result.isImageOnly = has_images and len(chosen_text) < min_chars
                    page_result.ocrRequired = True
                    if progress_callback:
                        progress_callback(
                            page_num,
                            total_pages,
                            f"Running OCR on page {page_num} of {total_pages}",
                        )
                    pix = page.get_pixmap(dpi=settings.ocr_dpi, colorspace=fitz.csGRAY)
                    ocr_text, ocr_err = ocr_engine.extract_text_from_image_bytes(
                        pix.tobytes("png")
                    )
                    ocr_text = normalize_whitespace(ocr_text)
                    if ocr_text and len(ocr_text) >= len(chosen_text):
                        chosen_text = (
                            f"{ocr_text}\n\n[Extracted Tables]\n{table_md}".strip()
                            if table_md and table_md not in ocr_text
                            else ocr_text
                        )
                        page_result.ocrSucceeded = True
                        page_result.extractionMethod = "ocr"
                    elif ocr_text:
                        # OCR returned less than native text; keep native text and mark OCR succeeded
                        page_result.ocrSucceeded = True
                    elif ocr_err:
                        page_result.error = ocr_err
                        if not chosen_text:
                            page_result.extractionMethod = "failed"
                        warnings.append(f"Page {page_num}: {ocr_err}")

                page_result.text = chosen_text
                page_result.rawChars = len(chosen_text)
                page_result.wordCount = count_words(chosen_text)
            except Exception as exc:
                logger.error("Failed extracting page %s: %s", page_num, exc)
                page_result.extractionMethod = "failed"
                page_result.error = str(exc)
                warnings.append(f"Page {page_num} extraction failed: {exc}")

            raw_pages.append(page_result)
    finally:
        if plumber_doc is not None:
            try:
                plumber_doc.close()
            except Exception:
                pass
        doc.close()

    # Carefully remove repeated headers/footers across multi-page docs
    repeated_headers, repeated_footers = detect_repeated_headers_footers(
        [p.text for p in raw_pages if not p.isBlank and p.extractionMethod != "failed"]
    )
    current_heading: Optional[str] = None
    for p in raw_pages:
        if p.text and not p.isBlank:
            cleaned = strip_headers_footers(p.text, repeated_headers, repeated_footers)
            # Only apply stripping if it doesn't destroy the page
            if len(cleaned) >= max(1, int(len(p.text) * 0.25)):
                p.text = normalize_whitespace(cleaned)
            p.rawChars = len(p.text)
            p.wordCount = count_words(p.text)
            current_heading = infer_section_heading(p.text, fallback=current_heading)
            p.sectionHeading = current_heading

    report = build_extraction_report(
        pages=raw_pages,
        total_pages=total_pages if only_set is None else len(raw_pages),
        ocr_available=ocr_engine.is_available,
        warnings=warnings,
    )
    return raw_pages, report


def build_extraction_report(
    pages: List[PageResult],
    total_pages: int,
    ocr_available: bool,
    warnings: Optional[List[str]] = None,
) -> ExtractionReport:
    extracted_pages = 0
    pages_requiring_ocr: List[int] = []
    pages_ocr_succeeded: List[int] = []
    blank_pages: List[int] = []
    failed_pages: List[dict] = []
    total_words = 0
    total_chars = 0
    page_statuses: List[dict] = []

    for p in pages:
        if p.ocrRequired:
            pages_requiring_ocr.append(p.pageNumber)
        if p.ocrSucceeded:
            pages_ocr_succeeded.append(p.pageNumber)
        if p.isBlank:
            blank_pages.append(p.pageNumber)

        if p.extractionMethod == "failed" or (p.ocrRequired and not p.ocrSucceeded and p.wordCount == 0):
            failed_pages.append(
                {
                    "pageNumber": p.pageNumber,
                    "reason": p.error or "No text could be extracted from page.",
                    "ocrRequired": p.ocrRequired,
                }
            )
            status_label = "failed"
        elif p.isBlank:
            status_label = "blank"
        else:
            extracted_pages += 1
            status_label = "extracted"

        total_words += p.wordCount
        total_chars += p.rawChars
        page_statuses.append(
            {
                "pageNumber": p.pageNumber,
                "status": status_label,
                "method": p.extractionMethod,
                "wordCount": p.wordCount,
                "charCount": p.rawChars,
                "hasTables": p.hasTables,
                "ocrRequired": p.ocrRequired,
                "ocrSucceeded": p.ocrSucceeded,
                "error": p.error,
            }
        )

    is_complete = (
        total_pages > 0
        and len(failed_pages) == 0
        and (extracted_pages + len(blank_pages)) == total_pages
    )

    report_warnings = list(warnings or [])
    if failed_pages:
        report_warnings.append(
            f"{len(failed_pages)} page(s) failed extraction and require attention or OCR retry."
        )
    if pages_requiring_ocr and not ocr_available:
        report_warnings.append(
            "One or more pages appear image-only/scanned, but Tesseract OCR is not available."
        )

    return ExtractionReport(
        totalPages=total_pages,
        extractedPages=extracted_pages,
        pagesRequiringOcr=pages_requiring_ocr,
        pagesOcrSucceeded=pages_ocr_succeeded,
        blankPages=blank_pages,
        failedPages=failed_pages,
        totalWords=total_words,
        totalCharacters=total_chars,
        isComplete=is_complete,
        ocrAvailable=ocr_available,
        warnings=report_warnings,
        pageStatuses=page_statuses,
    )
