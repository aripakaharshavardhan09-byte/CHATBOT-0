from __future__ import annotations

import re
from collections import Counter
from typing import List, Optional, Tuple

_PAGE_NUMBER_LINE_RE = re.compile(
    r"^\s*(?:page\s*)?\d+\s*(?:of\s*\d+)?\s*$", re.IGNORECASE
)
_HEADING_CANDIDATE_RE = re.compile(
    r"^(?:chapter\s+\d+|section\s+\d+|\d+(?:\.\d+){0,3}\s+[A-Z]|[A-Z][A-Z0-9\s,&:/-]{3,80}$)",
    re.IGNORECASE,
)


def normalize_whitespace(text: str) -> str:
    """Clean control characters and normalize excessive whitespace while preserving structure."""
    if not text:
        return ""
    cleaned = text.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    # Rejoin hyphenated line breaks inside words (e.g. "imple-\nmentation" -> "implementation")
    cleaned = re.sub(r"([A-Za-z])-\n([a-z])", r"\1\2", cleaned)
    # Collapse trailing spaces on lines
    cleaned = "\n".join(line.rstrip() for line in cleaned.split("\n"))
    # Collapse 3+ blank lines to 2
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def count_words(text: str) -> int:
    if not text:
        return 0
    return len(re.findall(r"\S+", text))


def detect_repeated_headers_footers(
    pages_texts: List[str], min_pages: int = 4, frequency_threshold: float = 0.6
) -> Tuple[set[str], set[str]]:
    """
    Detect short lines that repeat identically as the top/bottom lines across >=60% of pages.
    Carefully avoids removing meaningful body text by limiting length and requiring high frequency.
    """
    non_empty = [t for t in pages_texts if t and t.strip()]
    if len(non_empty) < min_pages:
        return set(), set()

    header_counts: Counter[str] = Counter()
    footer_counts: Counter[str] = Counter()

    for text in non_empty:
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        if not lines:
            continue
        top_lines = lines[:2]
        bottom_lines = lines[-2:]
        for ln in set(top_lines):
            if 2 <= len(ln) <= 90:
                header_counts[ln] += 1
        for ln in set(bottom_lines):
            if 2 <= len(ln) <= 90:
                footer_counts[ln] += 1

    cutoff = max(min_pages - 1, int(len(non_empty) * frequency_threshold))
    repeated_headers = {
        ln for ln, count in header_counts.items() if count >= cutoff
    }
    repeated_footers = {
        ln for ln, count in footer_counts.items() if count >= cutoff
    }
    return repeated_headers, repeated_footers


def strip_headers_footers(
    text: str, repeated_headers: set[str], repeated_footers: set[str]
) -> str:
    if not text or (not repeated_headers and not repeated_footers):
        return text
    lines = text.splitlines()
    if len(lines) <= 2:
        return text

    # Strip up to 2 leading header lines
    start = 0
    while start < min(2, len(lines)):
        candidate = lines[start].strip()
        if not candidate:
            start += 1
            continue
        if candidate in repeated_headers:
            start += 1
        else:
            break

    # Strip up to 2 trailing footer / standalone page-number lines
    end = len(lines)
    removed_footer = 0
    while end > start and removed_footer < 2:
        candidate = lines[end - 1].strip()
        if not candidate:
            end -= 1
            continue
        if candidate in repeated_footers or _PAGE_NUMBER_LINE_RE.match(candidate):
            end -= 1
            removed_footer += 1
        else:
            break

    return "\n".join(lines[start:end]).strip()


def infer_section_heading(text: str, fallback: Optional[str] = None) -> Optional[str]:
    """Infer a likely section heading from the first lines of a page."""
    if not text:
        return fallback
    for raw_line in text.splitlines()[:8]:
        line = raw_line.strip().lstrip("#").strip()
        if not line or len(line) < 3 or len(line) > 100:
            continue
        if _PAGE_NUMBER_LINE_RE.match(line):
            continue
        if _HEADING_CANDIDATE_RE.match(line) and not line.endswith("."):
            return line
        # Short title-like line without trailing period
        words = line.split()
        if 1 <= len(words) <= 10 and not line.endswith((".", ",", ";")) and line[0].isupper():
            if len(line) <= 75 and re.match(r"^[A-Z][A-Za-z0-9\s\-:&/()]+$", line):
                return line
    return fallback


def table_to_markdown(rows: List[List[Optional[str]]]) -> str:
    """Format an extracted table as clean Markdown so relationships remain intact."""
    cleaned_rows: List[List[str]] = []
    for row in rows or []:
        if not row:
            continue
        cells = [
            re.sub(r"\s+", " ", (cell or "")).strip().replace("|", "\\|")
            for cell in row
        ]
        if any(cells):
            cleaned_rows.append(cells)

    if not cleaned_rows:
        return ""

    max_cols = max(len(r) for r in cleaned_rows)
    padded = [r + [""] * (max_cols - len(r)) for r in cleaned_rows]
    header = "| " + " | ".join(padded[0]) + " |"
    separator = "| " + " | ".join(["---"] * max_cols) + " |"
    body = ["| " + " | ".join(r) + " |" for r in padded[1:]]
    return "\n".join([header, separator] + body)
