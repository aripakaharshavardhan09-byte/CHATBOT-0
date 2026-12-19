from __future__ import annotations

import logging
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Callable, Dict, List, Optional, Set, Tuple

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
    """Use pdfplumber lazily ONLY on pages with native text + vector drawings."""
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
    """Extract text from a PyMuPDF page respecting two-column reading order."""
    try:
        blocks = page.get_text("blocks") or []
    except Exception:
        return page.get_text("text") or ""

    text_blocks = [b for b in blocks if len(b) >= 7 and b[6] == 0 and (b[4] or "").strip()]
    if not text_blocks:
        return page.get_text("text") or ""

    page_width = float(page.rect.width or 1.0)
    mid_x = page_width / 2.0

    left_narrow = [b for b in text_blocks if b[2] <= mid_x + 12 and (b[2] - b[0]) < page_width * 0.55]
    right_narrow = [b for b in text_blocks if b[0] >= mid_x - 12 and (b[2] - b[0]) < page_width * 0.55]
    is_two_column = len(left_narrow) >= 3 and len(right_narrow) >= 3

    if not is_two_column:
        ordered = sorted(text_blocks, key=lambda b: (round(b[1], 1), round(b[0], 1)))
        return "\n\n".join(b[4].strip() for b in ordered)

    wide_blocks = [b for b in text_blocks if b not in left_narrow and b not in right_narrow]
    top_wide = [b for b in wide_blocks if b[1] < min(lb[1] for lb in left_narrow)]
    bottom_wide = [b for b in wide_blocks if b not in top_wide]

    top_wide.sort(key=lambda b: (b[1], b[0]))
    left_narrow.sort(key=lambda b: (b[1], b[0]))
    right_narrow.sort(key=lambda b: (b[1], b[0]))
    bottom_wide.sort(key=lambda b: (b[1], b[0]))

    ordered = top_wide + left_narrow + right_narrow + bottom_wide
    return "\n\n".join(b[4].strip() for b in ordered)


def _page_looks_tabular(page) -> bool:
    """Cheap check: only invoke pdfplumber if the page actually has enough line/rect drawings."""
    try:
        drawings = page.get_drawings() or []
        return len(drawings) >= 6
    except Exception:
        return False


def _render_page_to_pil(page, dpi: int):
    """Render PyMuPDF page directly into an in-memory PIL Image (zero PNG encode/decode!)."""
    import fitz
    from PIL import Image

    pix = page.get_pixmap(dpi=dpi, colorspace=fitz.csRGB, alpha=False)
    return Image.frombytes("RGB", [pix.width, pix.height], pix.samples)


def extract_pdf(
    file_path: Path,
    max_pages: Optional[int] = None,
    force_ocr: bool = False,
    only_pages: Optional[List[int]] = None,
    progress_callback: Optional[Callable[[int, int, str], None]] = None,
) -> Tuple[List[PageResult], ExtractionReport]:
    """
    High-speed PDF extractor:
    - Phase 1 (instant): PyMuPDF native text extraction across every page sequentially.
      Lazy pdfplumber ONLY runs on native-text pages that actually contain vector table lines.
    - Phase 2 (parallel): Scanned / image-only pages are rendered directly to PIL (no PNG overhead)
      and OCR'd concurrently across multiple threads (4x-6x faster on Apple Vision Neural Engine!).
    """
    import fitz  # PyMuPDF

    settings = get_settings()
    page_limit = max_pages or settings.max_pages
    ocr_engine = get_ocr_engine()
    min_chars = settings.ocr_min_text_chars
    ocr_dpi = min(max(settings.ocr_dpi, 120), 170)  # Sweet spot: fast + crisp Apple Vision OCR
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
    results_by_page: Dict[int, PageResult] = {}
    ocr_queue: List[Tuple[int, object, str]] = []  # (page_num, pil_img, table_md)
    warnings: List[str] = []
    max_workers = min(4, max(1, (os.cpu_count() or 2) // 2))
    ocr_batch_size = max(4, max_workers * 2)
    done_ocr = 0
    total_ocr_scheduled = 0

    def _ocr_task(item: Tuple[int, object, str]) -> Tuple[int, str, Optional[str], str]:
        p_num, img, t_md = item
        try:
            txt, err = ocr_engine.extract_text_from_pil(img)
            return p_num, normalize_whitespace(txt), err, t_md
        finally:
            try:
                img.close()
            except Exception:
                pass

    def _flush_ocr_batch(batch: List[Tuple[int, object, str]]) -> None:
        nonlocal done_ocr
        if not batch:
            return
        workers = min(max_workers, len(batch))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            futures = [executor.submit(_ocr_task, item) for item in batch]
            for fut in as_completed(futures):
                p_num, ocr_text, ocr_err, t_md = fut.result()
                done_ocr += 1
                pr = results_by_page[p_num]
                if ocr_text and len(ocr_text) >= len(pr.text):
                    pr.text = (
                        f"{ocr_text}\n\n[Extracted Tables]\n{t_md}".strip()
                        if t_md and t_md not in ocr_text
                        else ocr_text
                    )
                    pr.ocrSucceeded = True
                    pr.extractionMethod = "ocr"
                elif ocr_text:
                    pr.ocrSucceeded = True
                elif ocr_err:
                    pr.error = ocr_err
                    if not pr.text:
                        pr.extractionMethod = "failed"
                    warnings.append(f"Page {p_num}: {ocr_err}")

                pr.rawChars = len(pr.text)
                pr.wordCount = count_words(pr.text)

                if progress_callback:
                    progress_callback(
                        done_ocr,
                        max(total_pages, total_ocr_scheduled),
                        f"Fast OCR processed {done_ocr} image page(s)",
                    )
        batch.clear()

    try:
        for idx in range(total_pages):
            page_num = idx + 1
            if only_set is not None and page_num not in only_set:
                continue

            page_result = PageResult(pageNumber=page_num)
            try:
                page = doc.load_page(idx)
                cleaned_primary = normalize_whitespace(_order_blocks_reading_order(page))
                has_images = len(page.get_images(full=False) or []) > 0
                table_md = ""

                # Only open & invoke pdfplumber lazily when page has real text AND table-like drawings
                if len(cleaned_primary) >= min_chars and _page_looks_tabular(page):
                    if plumber_doc is None:
                        try:
                            import pdfplumber  # type: ignore

                            plumber_doc = pdfplumber.open(str(file_path))
                        except Exception as exc:
                            logger.warning("pdfplumber skipped: %s", exc)
                    if plumber_doc is not None:
                        t_md, t_count, plumber_text = _extract_tables_with_pdfplumber(
                            plumber_doc, idx
                        )
                        if t_count > 0:
                            page_result.hasTables = True
                            page_result.tableCount = t_count
                            table_md = t_md
                        if len(cleaned_primary) < min_chars and len(plumber_text or "") > len(cleaned_primary):
                            cleaned_primary = normalize_whitespace(plumber_text)
                            page_result.extractionMethod = "pdfplumber"

                chosen_text = cleaned_primary
                if table_md and table_md not in chosen_text:
                    chosen_text = f"{chosen_text}\n\n[Extracted Tables]\n{table_md}".strip()

                # Blank page (no text and no images)
                if len(chosen_text) == 0 and not has_images:
                    page_result.isBlank = True
                    page_result.extractionMethod = "blank"
                    results_by_page[page_num] = page_result
                    continue

                needs_ocr = (
                    (force_ocr and ocr_engine.is_available)
                    or (has_images and len(chosen_text) < min_chars)
                )
                if needs_ocr:
                    page_result.isImageOnly = has_images and len(chosen_text) < min_chars
                    page_result.ocrRequired = True
                    if ocr_engine.is_available:
                        pil_img = _render_page_to_pil(page, dpi=ocr_dpi)
                        ocr_queue.append((page_num, pil_img, table_md))
                        total_ocr_scheduled += 1
                    else:
                        page_result.error = (
                            "OCR is not available on this host to read scanned page content."
                        )
                        if not chosen_text:
                            page_result.extractionMethod = "failed"
                        warnings.append(f"Page {page_num}: {page_result.error}")

                page_result.text = chosen_text
                page_result.rawChars = len(chosen_text)
                page_result.wordCount = count_words(chosen_text)
            except Exception as exc:
                logger.error("Failed extracting page %s: %s", page_num, exc)
                page_result.extractionMethod = "failed"
                page_result.error = str(exc)
                warnings.append(f"Page {page_num} extraction failed: {exc}")

            results_by_page[page_num] = page_result

            # Flush OCR in bounded parallel batches to keep peak RAM low even on 200-page scanned PDFs
            if len(ocr_queue) >= ocr_batch_size:
                _flush_ocr_batch(ocr_queue)

        # Flush any remaining OCR pages
        _flush_ocr_batch(ocr_queue)

        if progress_callback:
            progress_callback(
                len(results_by_page),
                total_pages,
                f"Extracted {len(results_by_page)} page(s)"
                + (f" ({total_ocr_scheduled} via fast OCR)" if total_ocr_scheduled else ""),
            )
    finally:
        if plumber_doc is not None:
            try:
                plumber_doc.close()
            except Exception:
                pass
        doc.close()

    raw_pages = [results_by_page[k] for k in sorted(results_by_page.keys())]

    # Carefully remove repeated headers/footers across multi-page docs
    repeated_headers, repeated_footers = detect_repeated_headers_footers(
        [p.text for p in raw_pages if not p.isBlank and p.extractionMethod != "failed"]
    )
    current_heading: Optional[str] = None
    for p in raw_pages:
        if p.text and not p.isBlank:
            cleaned = strip_headers_footers(p.text, repeated_headers, repeated_footers)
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
            "One or more pages appear image-only/scanned, but OCR is not available."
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
