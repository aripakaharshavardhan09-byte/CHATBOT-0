from __future__ import annotations

import re
from typing import Any, Dict, List

_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
    "have", "has", "had", "what", "which", "who", "where", "when", "why", "how",
    "does", "did", "can", "could", "should", "would", "will", "about", "into",
    "your", "their", "there", "been", "being", "than", "then", "also", "more",
    "some", "such", "only", "other", "very", "just", "over", "each", "both",
}


def verify_answer_grounding(
    answer: str,
    retrieved_chunks: List[Dict[str, Any]],
    effective_source: str = "general",
) -> Dict[str, Any]:
    """
    Lightweight Answer Verification Component (zero extra LLM latency):
    - Confirms cited page numbers actually exist in retrieved document evidence.
    - Measures lexical grounding overlap between answer content terms and retrieved chunks.
    - Flags general AI answers honestly so they are never marked database-verified.
    """
    if effective_source == "general" or not retrieved_chunks:
        return {
            "grounded": False,
            "sourceType": "general",
            "confidence": 0.0,
            "invalidPageCitations": [],
            "note": "Answer generated from general AI knowledge (no database/document evidence).",
        }

    evidence_text = " ".join(str(c.get("text") or "") for c in retrieved_chunks).lower()
    evidence_tokens = {
        t for t in re.findall(r"[a-zA-Z0-9]{3,}", evidence_text) if t not in _STOPWORDS
    }
    answer_tokens = {
        t for t in re.findall(r"[a-zA-Z0-9]{3,}", (answer or "").lower()) if t not in _STOPWORDS
    }

    overlap_ratio = (
        len(answer_tokens & evidence_tokens) / float(len(answer_tokens))
        if answer_tokens
        else 0.0
    )

    valid_pages = set()
    for c in retrieved_chunks:
        for p in c.get("pageNumbers") or []:
            valid_pages.add(int(p))

    cited_pages = [int(m) for m in re.findall(r"\bpage\s+(\d{1,4})\b", answer or "", re.IGNORECASE)]
    invalid_pages = sorted({p for p in cited_pages if valid_pages and p not in valid_pages})

    grounded = overlap_ratio >= 0.18 and len(invalid_pages) == 0
    return {
        "grounded": grounded,
        "sourceType": effective_source,
        "confidence": round(min(1.0, overlap_ratio * 1.4), 3),
        "invalidPageCitations": invalid_pages,
        "note": (
            "Grounded in retrieved source evidence."
            if grounded
            else "Partial or low evidence overlap; verify against cited sources."
        ),
    }
