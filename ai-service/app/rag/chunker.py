from __future__ import annotations

import re
from typing import List, Optional, Tuple

from app.config import get_settings
from app.schemas import ChunkItem, PageResult

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9#\"'(])")


def estimate_tokens(text: str) -> int:
    """Fast, model-agnostic token approximation."""
    if not text:
        return 0
    word_count = len(re.findall(r"\S+", text))
    char_est = len(text) // 4
    return max(1, int((word_count * 1.33 + char_est) / 2))


def _split_large_paragraph(paragraph: str, max_tokens: int) -> List[str]:
    """Split an oversized paragraph cleanly on sentence boundaries, then words."""
    if estimate_tokens(paragraph) <= max_tokens:
        return [paragraph]

    sentences = _SENTENCE_SPLIT_RE.split(paragraph)
    units: List[str] = []
    current = ""
    for sent in sentences:
        sent = sent.strip()
        if not sent:
            continue
        candidate = f"{current} {sent}".strip() if current else sent
        if estimate_tokens(candidate) <= max_tokens:
            current = candidate
        else:
            if current:
                units.append(current)
            if estimate_tokens(sent) <= max_tokens:
                current = sent
            else:
                words = sent.split()
                word_buf: List[str] = []
                for w in words:
                    word_buf.append(w)
                    if estimate_tokens(" ".join(word_buf)) >= max_tokens:
                        units.append(" ".join(word_buf))
                        word_buf = []
                current = " ".join(word_buf)
    if current:
        units.append(current)
    return units


def chunk_pages(
    pages: List[PageResult],
    chunk_size_tokens: Optional[int] = None,
    chunk_overlap_tokens: Optional[int] = None,
) -> List[ChunkItem]:
    """
    Semantic, page-aware chunking:
    - Keeps paragraphs and tables intact when possible
    - Targets chunk_size_tokens (~800) with chunk_overlap_tokens (~120)
    - Tracks exact pageNumbers[], sectionHeading, and sequential chunkIndex
    - Preserves heading context across chunk boundaries
    """
    settings = get_settings()
    target_tokens = chunk_size_tokens or settings.chunk_size_tokens
    overlap_tokens = (
        chunk_overlap_tokens
        if chunk_overlap_tokens is not None
        else settings.chunk_overlap_tokens
    )
    if overlap_tokens >= target_tokens:
        overlap_tokens = max(0, target_tokens // 5)

    blocks: List[Tuple[str, int, Optional[str]]] = []
    active_heading: Optional[str] = None

    for page in sorted(pages, key=lambda p: p.pageNumber):
        if page.isBlank or page.extractionMethod == "failed" or not page.text.strip():
            continue
        if page.sectionHeading:
            active_heading = page.sectionHeading

        paragraphs = [p.strip() for p in re.split(r"\n{2,}", page.text) if p.strip()]
        for para in paragraphs:
            if para.startswith("#"):
                heading_line = para.splitlines()[0].lstrip("#").strip()
                if heading_line:
                    active_heading = heading_line[:120]
            for unit in _split_large_paragraph(para, target_tokens):
                blocks.append((unit, page.pageNumber, active_heading))

    if not blocks:
        return []

    chunks: List[ChunkItem] = []
    buffer: List[Tuple[str, int, Optional[str]]] = []
    buffer_tokens = 0
    chunk_index = 0

    def emit_chunk() -> None:
        nonlocal chunk_index
        if not buffer:
            return
        text = "\n\n".join(item[0] for item in buffer).strip()
        if not text:
            return
        page_nums = sorted({item[1] for item in buffer})
        heading = next((item[2] for item in buffer if item[2]), None)
        chunks.append(
            ChunkItem(
                chunkIndex=chunk_index,
                text=text,
                tokenCount=estimate_tokens(text),
                pageNumbers=page_nums,
                sectionHeading=heading,
                metadata={
                    "pageStart": page_nums[0],
                    "pageEnd": page_nums[-1],
                    "charCount": len(text),
                },
            )
        )
        chunk_index += 1

    for text_unit, page_num, heading in blocks:
        unit_tokens = estimate_tokens(text_unit)
        if buffer and (buffer_tokens + unit_tokens) > target_tokens:
            emit_chunk()
            overlap_buf: List[Tuple[str, int, Optional[str]]] = []
            overlap_count = 0
            for item in reversed(buffer):
                t = estimate_tokens(item[0])
                if overlap_buf and (overlap_count + t) > overlap_tokens:
                    break
                overlap_buf.insert(0, item)
                overlap_count += t
            buffer = overlap_buf
            buffer_tokens = overlap_count

        buffer.append((text_unit, page_num, heading))
        buffer_tokens += unit_tokens

    if buffer:
        emit_chunk()

    return chunks
