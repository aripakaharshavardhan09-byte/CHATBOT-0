# CHATBOT + System Architecture

```mermaid
flowchart LR
    U[Browser / React + TypeScript :5173] -->|HTTP + JWT + SSE| B[Express.js Backend :5000]
    B -->|Auth / Chats / Docs / Metadata| N[(NeonDB PostgreSQL + pgvector)]
    B -->|Streaming LLM Inference| G[Groq API]
    B -->|Private File Storage| S[(storage/)]
    B -->|Internal X-AI-Service-Secret| AI[FastAPI AI & RAG Service :8001]
    AI -->|Read PDF / DOCX| S
    AI -->|PyMuPDF + pdfplumber + OCR| E[Extraction & Verification]
    E -->|Chunks + vector 384| N
    AI -->|pgvector HNSW <=> + Hybrid Rerank| N
```
