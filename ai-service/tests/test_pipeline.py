from __future__ import annotations

from pathlib import Path
from app.extractors.text_cleaner import (
    detect_repeated_headers_footers,
    normalize_whitespace,
    strip_headers_footers,
    table_to_markdown,
)
from app.rag.chunker import chunk_pages, estimate_tokens
from app.rag.retriever import _compute_keyword_score, _detect_page_range
from app.schemas import PageResult


def test_normalize_and_hyphen_join():
    raw = "This is an imple-\nmentation\r\n\r\n\r\nof RAG.   \x00"
    cleaned = normalize_whitespace(raw)
    assert "implementation" in cleaned
    assert "\x00" not in cleaned
    assert "\n\n\n" not in cleaned


def test_repeated_header_footer_removal():
    pages = [
        f"ACME Confidential\nBody content on page {i}\nPage {i} of 5"
        for i in range(1, 6)
    ]
    headers, footers = detect_repeated_headers_footers(pages)
    assert "ACME Confidential" in headers
    stripped = strip_headers_footers(pages[0], headers, footers)
    assert "Body content on page 1" in stripped
    assert "ACME Confidential" not in stripped


def test_table_to_markdown():
    rows = [["Name", "Role"], ["Alice", "Engineer"], ["Bob", "Architect"]]
    md = table_to_markdown(rows)
    assert "| Name | Role |" in md
    assert "| --- | --- |" in md
    assert "| Alice | Engineer |" in md


def test_chunk_pages_preserves_page_numbers_and_headings():
    pages = [
        PageResult(
            pageNumber=1,
            text="# Introduction\n\n" + ("MongoDB Atlas Vector Search enables semantic retrieval. " * 25),
            rawChars=1200,
            wordCount=175,
            sectionHeading="Introduction",
            extractionMethod="pymupdf",
        ),
        PageResult(
            pageNumber=2,
            text="# Architecture\n\n" + ("FastAPI handles extraction and Sentence Transformers generate embeddings. " * 25),
            rawChars=1500,
            wordCount=200,
            sectionHeading="Architecture",
            extractionMethod="pymupdf",
        ),
    ]
    chunks = chunk_pages(pages, chunk_size_tokens=200, chunk_overlap_tokens=40)
    assert len(chunks) >= 2
    assert all(c.pageNumbers for c in chunks)
    assert chunks[0].chunkIndex == 0
    assert chunks[-1].chunkIndex == len(chunks) - 1
    all_pages = {p for c in chunks for p in c.pageNumbers}
    assert 1 in all_pages and 2 in all_pages


def test_detect_page_range_queries():
    assert _detect_page_range("Give me all important points from page 20 to page 40") == (20, 40)
    assert _detect_page_range("Summarize pages 5-12 please") == (5, 12)
    assert _detect_page_range("What is said on page 7?") == (7, 7)
    assert _detect_page_range("What is the objective of this document?") == (None, None)


def test_keyword_score_and_token_estimate():
    score = _compute_keyword_score(
        "MongoDB vector search",
        ["mongodb", "vector", "search"],
        "This chapter covers MongoDB Atlas vector search indexing.",
        "Database Architecture",
    )
    assert score > 0.4
    assert estimate_tokens("Hello world, this is a simple test sentence.") >= 5
