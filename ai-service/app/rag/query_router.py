from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

_DOC_EXPLICIT_RE = re.compile(
    r"(\b("
    r"uploaded\s+(?:doc|document|pdf|docx|file|notes)|"
    r"my\s+(?:doc|document|pdf|docx|file|notes|paper|report)|"
    r"this\s+(?:doc|document|pdf|docx|file|chapter|section)|"
    r"chapter\s+\d+|section\s+\d+|pages?\s+\d+|"
    r"from\s+the\s+(?:pdf|doc|document|file)"
    r")\b|పీడీఎఫ్|డాక్యుమెంట్|అధ్యాయం|పేజీ|ఫైల్)",
    re.IGNORECASE,
)

_KB_EXPLICIT_RE = re.compile(
    r"(\b("
    r"knowledge\s+base|my\s+knowledge|stored\s+knowledge|in\s+my\s+database|"
    r"saved\s+notes?|my\s+notes?|faq|faqs|saved\s+info|project\s+notes?|"
    r"what\s+did\s+i\s+(?:save|store|add|note)"
    r")\b|నాలెడ్జ్|డేటాబేస్|సేవ్|నోట్స్)",
    re.IGNORECASE,
)

_HYBRID_COMPARE_RE = re.compile(
    r"\b("
    r"compare.*(?:document|pdf|notes).*(?:knowledge|database)|"
    r"compare.*(?:knowledge|database).*(?:document|pdf|notes)|"
    r"both\s+(?:my\s+)?(?:document|pdf|notes)\s+and\s+(?:my\s+)?(?:knowledge|database)"
    r")\b",
    re.IGNORECASE,
)

_GENERAL_CODING_RE = re.compile(
    r"\b("
    r"write\s+(?:a|an|me)\s+(?:code|script|function|program|sql|query)|"
    r"debug\s+this|fix\s+this\s+code|translate\s+to|"
    r"difference\s+between\s+http\s+and\s+https|"
    r"joke|poem|recipe|weather\s+in"
    r")\b",
    re.IGNORECASE,
)


def route_query(
    query: str,
    requested_mode: str = "auto",
    has_attached_docs: bool = False,
    has_selected_kbs: bool = False,
    has_any_knowledge: bool = False,
) -> Dict[str, Any]:
    """
    Lightweight deterministic Query Understanding Agent / Router.
    Avoids wasteful LLM classification calls while accurately routing across:
    - document (Source A)
    - knowledge (Source B)
    - hybrid (Sources A + B)
    - general (Source C)
    """
    q = (query or "").strip()
    mode = (requested_mode or "auto").lower().strip()

    # Respect explicit user modes strictly
    if mode in ("document", "knowledge", "hybrid"):
        return {
            "route": mode,
            "requestedMode": mode,
            "searchDocuments": mode in ("document", "hybrid"),
            "searchKnowledge": mode in ("knowledge", "hybrid"),
            "allowGeneralFallback": False,
            "reason": f"Explicit {mode} mode selected by user.",
        }
    if mode == "normal":
        return {
            "route": "general",
            "requestedMode": mode,
            "searchDocuments": False,
            "searchKnowledge": False,
            "allowGeneralFallback": True,
            "reason": "Explicit General AI mode selected by user.",
        }
    if mode == "mixed":
        return {
            "route": "hybrid" if has_any_knowledge else "document",
            "requestedMode": "mixed",
            "searchDocuments": has_attached_docs,
            "searchKnowledge": has_selected_kbs or has_any_knowledge,
            "allowGeneralFallback": True,
            "reason": "Mixed mode combines retrieved evidence with general explanation.",
        }

    # Auto Mode — deterministic classification
    mentions_doc = bool(_DOC_EXPLICIT_RE.search(q))
    mentions_kb = bool(_KB_EXPLICIT_RE.search(q))
    mentions_hybrid = bool(_HYBRID_COMPARE_RE.search(q))
    mentions_general_task = bool(_GENERAL_CODING_RE.search(q))

    if mentions_hybrid or (mentions_doc and mentions_kb):
        return {
            "route": "hybrid",
            "requestedMode": "auto",
            "searchDocuments": True,
            "searchKnowledge": True,
            "allowGeneralFallback": True,
            "reason": "Query references both uploaded documents and stored knowledge.",
        }

    if mentions_doc and has_attached_docs:
        return {
            "route": "document",
            "requestedMode": "auto",
            "searchDocuments": True,
            "searchKnowledge": False,
            "allowGeneralFallback": False,
            "reason": "Query specifically references an attached document.",
        }

    if mentions_kb and (has_selected_kbs or has_any_knowledge):
        return {
            "route": "knowledge",
            "requestedMode": "auto",
            "searchDocuments": False,
            "searchKnowledge": True,
            "allowGeneralFallback": False,
            "reason": "Query specifically references the user's knowledge base.",
        }

    if mentions_general_task and not has_attached_docs and not has_selected_kbs:
        return {
            "route": "general",
            "requestedMode": "auto",
            "searchDocuments": False,
            "searchKnowledge": False,
            "allowGeneralFallback": True,
            "reason": "General programming or creative prompt with no attached sources.",
        }

    if has_attached_docs and (has_selected_kbs or has_any_knowledge):
        return {
            "route": "hybrid",
            "requestedMode": "auto",
            "searchDocuments": True,
            "searchKnowledge": True,
            "allowGeneralFallback": True,
            "reason": "Auto-checking both attached documents and saved knowledge base.",
        }

    if has_attached_docs:
        return {
            "route": "document",
            "requestedMode": "auto",
            "searchDocuments": True,
            "searchKnowledge": False,
            "allowGeneralFallback": True,
            "reason": "Documents are attached to this conversation.",
        }

    if has_selected_kbs or has_any_knowledge:
        return {
            "route": "knowledge",
            "requestedMode": "auto",
            "searchDocuments": False,
            "searchKnowledge": True,
            "allowGeneralFallback": True,
            "reason": "Checking persistent knowledge base before falling back to general AI.",
        }

    return {
        "route": "general",
        "requestedMode": "auto",
        "searchDocuments": False,
        "searchKnowledge": False,
        "allowGeneralFallback": True,
        "reason": "No documents or knowledge items available; using general AI.",
    }
