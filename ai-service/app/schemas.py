from __future__ import annotations

from enum import Enum
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class ProcessingStage(str, Enum):
    QUEUED = "queued"
    EXTRACTING = "extracting"
    OCR_PROCESSING = "ocr_processing"
    CHUNKING = "chunking"
    EMBEDDING = "generating_embeddings"
    INDEXING = "indexing"
    COMPLETED = "completed"
    FAILED = "failed"


class PageResult(BaseModel):
    pageNumber: int
    text: str = ""
    rawChars: int = 0
    wordCount: int = 0
    sectionHeading: Optional[str] = None
    extractionMethod: str = "pymupdf"  # pymupdf | pdfplumber | ocr | python-docx | blank | failed
    isBlank: bool = False
    isImageOnly: bool = False
    ocrRequired: bool = False
    ocrSucceeded: bool = False
    hasTables: bool = False
    tableCount: int = 0
    error: Optional[str] = None


class ExtractionReport(BaseModel):
    totalPages: int = 0
    extractedPages: int = 0
    pagesRequiringOcr: List[int] = Field(default_factory=list)
    pagesOcrSucceeded: List[int] = Field(default_factory=list)
    blankPages: List[int] = Field(default_factory=list)
    failedPages: List[Dict[str, Any]] = Field(default_factory=list)
    totalWords: int = 0
    totalCharacters: int = 0
    isComplete: bool = False
    ocrAvailable: bool = False
    warnings: List[str] = Field(default_factory=list)
    pageStatuses: List[Dict[str, Any]] = Field(default_factory=list)


class ExtractRequest(BaseModel):
    documentId: str
    userId: str
    fileType: str = Field(..., pattern="^(pdf|docx)$")
    filePath: Optional[str] = None
    storageKey: Optional[str] = None
    originalFileName: str = "document"
    maxPages: Optional[int] = Field(default=None, ge=1, le=500)
    forceOcr: bool = False
    onlyPages: Optional[List[int]] = None
    chunkSizeTokens: Optional[int] = Field(default=None, ge=100, le=4000)
    chunkOverlapTokens: Optional[int] = Field(default=None, ge=0, le=1000)
    runFullPipeline: bool = True
    runAsync: bool = False


class RetryExtractRequest(BaseModel):
    documentId: str
    userId: str
    fileType: str = Field(..., pattern="^(pdf|docx)$")
    filePath: Optional[str] = None
    storageKey: Optional[str] = None
    originalFileName: str = "document"
    failedPages: Optional[List[int]] = None
    forceOcr: bool = True
    chunkSizeTokens: Optional[int] = Field(default=None, ge=100, le=4000)
    chunkOverlapTokens: Optional[int] = Field(default=None, ge=0, le=1000)
    runAsync: bool = False


class ChunkRequest(BaseModel):
    documentId: str
    userId: str
    pages: List[PageResult]
    chunkSizeTokens: Optional[int] = Field(default=None, ge=100, le=4000)
    chunkOverlapTokens: Optional[int] = Field(default=None, ge=0, le=1000)


class ChunkItem(BaseModel):
    chunkIndex: int
    text: str
    tokenCount: int
    pageNumbers: List[int]
    sectionHeading: Optional[str] = None
    metadata: Dict[str, Any] = Field(default_factory=dict)


class EmbedRequest(BaseModel):
    texts: List[str] = Field(..., min_length=1, max_length=512)
    normalize: bool = True


class RetrieveRequest(BaseModel):
    userId: str
    query: str = Field(..., min_length=1, max_length=4000)
    documentIds: List[str] = Field(default_factory=list)
    topK: int = Field(default=8, ge=1, le=30)
    minScore: float = Field(default=0.2, ge=0.0, le=1.0)
    pageRangeStart: Optional[int] = Field(default=None, ge=1)
    pageRangeEnd: Optional[int] = Field(default=None, ge=1)
    enableRerank: bool = True


class RetrievedChunk(BaseModel):
    chunkId: str
    documentId: str
    originalFileName: str = ""
    chunkIndex: int
    text: str
    pageNumbers: List[int]
    sectionHeading: Optional[str] = None
    score: float
    semanticScore: float = 0.0
    keywordScore: float = 0.0
    retrievalMethod: str = "vector_search"


class JobStatusResponse(BaseModel):
    jobId: str
    documentId: str
    userId: str
    status: ProcessingStage
    progress: int = Field(ge=0, le=100)
    message: str = ""
    currentPage: int = 0
    totalPages: int = 0
    chunkCount: int = 0
    extractionReport: Optional[ExtractionReport] = None
    error: Optional[str] = None
    updatedAt: str


class KnowledgeIngestRequest(BaseModel):
    userId: str
    knowledgeItemId: str
    knowledgeBaseId: str
    title: str = Field(..., min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    content: str = Field(..., min_length=1, max_length=200000)
    category: str = Field(default="General Knowledge", max_length=80)
    tags: List[str] = Field(default_factory=list, max_length=30)
    chunkSizeTokens: Optional[int] = Field(default=None, ge=100, le=4000)
    chunkOverlapTokens: Optional[int] = Field(default=None, ge=0, le=1000)


class KnowledgeRetrieveRequest(BaseModel):
    userId: str
    query: str = Field(..., min_length=1, max_length=4000)
    knowledgeBaseIds: List[str] = Field(default_factory=list)
    topK: int = Field(default=6, ge=1, le=30)
    minScore: float = Field(default=0.18, ge=0.0, le=1.0)


class MultiRagRetrieveRequest(BaseModel):
    userId: str
    query: str = Field(..., min_length=1, max_length=4000)
    mode: str = Field(default="auto")
    documentIds: List[str] = Field(default_factory=list)
    knowledgeBaseIds: List[str] = Field(default_factory=list)
    topK: int = Field(default=8, ge=1, le=30)
    minScore: float = Field(default=0.2, ge=0.0, le=1.0)
    hasAnyKnowledge: bool = False


class VerifyAnswerRequest(BaseModel):
    answer: str
    chunks: List[Dict[str, Any]] = Field(default_factory=list)
    effectiveSource: str = "general"
