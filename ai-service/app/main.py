from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router as api_router
from app.services.postgres_store import get_postgres_store

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("CHATBOT + AI Service starting up (NeonDB pgvector)")
    yield
    logger.info("CHATBOT + AI Service shutting down")
    get_postgres_store().close()


app = FastAPI(
    title="CHATBOT + Document Processing & RAG Service",
    version="1.0.0",
    description="Dedicated extraction, OCR, chunking, embedding, and pgvector retrieval microservice.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5001", "http://127.0.0.1:5001"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-AI-Service-Secret"],
)

app.include_router(api_router)


@app.get("/")
def root():
    return {
        "service": "CHATBOT + AI Service",
        "database": "NeonDB PostgreSQL + pgvector",
        "docs": "/docs",
        "health": "/api/health",
    }
