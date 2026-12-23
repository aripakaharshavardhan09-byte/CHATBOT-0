from app.rag.answer_verifier import verify_answer_grounding
from app.rag.query_router import route_query


def test_router_explicit_modes():
    assert route_query("anything", requested_mode="document")["route"] == "document"
    assert route_query("anything", requested_mode="document")["allowGeneralFallback"] is False
    assert route_query("anything", requested_mode="knowledge")["route"] == "knowledge"
    assert route_query("anything", requested_mode="knowledge")["allowGeneralFallback"] is False
    assert route_query("anything", requested_mode="hybrid")["route"] == "hybrid"
    assert route_query("anything", requested_mode="normal")["route"] == "general"


def test_router_auto_mode_routes_correctly():
    # No docs, no KB -> general
    r1 = route_query("What is machine learning?", "auto", False, False, False)
    assert r1["route"] == "general"

    # Explicit document mention with attached doc -> document
    r2 = route_query("Explain chapter 3 of my uploaded document", "auto", True, False, True)
    assert r2["route"] == "document"
    assert r2["searchDocuments"] is True
    assert r2["searchKnowledge"] is False

    # Explicit KB mention when user has knowledge -> knowledge
    r3 = route_query("What is in my knowledge base about Node.js?", "auto", False, False, True)
    assert r3["route"] == "knowledge"
    assert r3["searchKnowledge"] is True

    # Hybrid comparison -> both sources in parallel
    r4 = route_query(
        "Compare my uploaded notes with the knowledge stored in my database",
        "auto",
        True,
        True,
        True,
    )
    assert r4["route"] == "hybrid"
    assert r4["searchDocuments"] is True
    assert r4["searchKnowledge"] is True

    # Telugu explicit document & knowledge base routing
    r_te_doc = route_query("నా పీడీఎఫ్ లో ఉన్న అంశాలు", "auto", True, False, False)
    assert r_te_doc["route"] == "document"

    r_te_kb = route_query("నా నాలెడ్జ్ బేస్ లో ఉన్న సమాచారం", "auto", False, False, True)
    assert r_te_kb["route"] == "knowledge"


def test_answer_verifier_general_and_grounded():
    g = verify_answer_grounding("AI simulates human intelligence.", [], effective_source="general")
    assert g["grounded"] is False
    assert g["sourceType"] == "general"

    chunks = [
        {
            "text": "Node.js is a JavaScript runtime environment built on Chrome V8 engine for backend APIs.",
            "pageNumbers": [2],
        }
    ]
    ok = verify_answer_grounding(
        "Node.js is a JavaScript runtime environment used to build backend APIs (Page 2).",
        chunks,
        effective_source="document",
    )
    assert ok["grounded"] is True
    assert ok["invalidPageCitations"] == []

    bad_page = verify_answer_grounding(
        "Node.js is a JavaScript runtime environment (Page 99).",
        chunks,
        effective_source="document",
    )
    assert bad_page["grounded"] is False
    assert bad_page["invalidPageCitations"] == [99]
