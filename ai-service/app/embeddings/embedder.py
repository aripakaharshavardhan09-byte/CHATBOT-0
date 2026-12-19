from __future__ import annotations

import logging
import threading
from typing import List, Optional

import numpy as np

from app.config import get_settings

logger = logging.getLogger(__name__)


class EmbeddingService:
    """
    Batched local embedding generator using Sentence Transformers.
    Kept completely independent from Groq / LLM inference.
    """

    def __init__(self, model_name: Optional[str] = None) -> None:
        self.model_name = model_name or get_settings().embedding_model
        self._model = None
        self._dimension: Optional[int] = None
        self._lock = threading.Lock()

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        with self._lock:
            if self._model is not None:
                return
            from sentence_transformers import SentenceTransformer

            logger.info("Loading embedding model: %s", self.model_name)
            self._model = SentenceTransformer(self.model_name)
            dim = self._model.get_sentence_embedding_dimension()
            self._dimension = int(dim)
            logger.info("Loaded %s (dimension=%d)", self.model_name, self._dimension)

    @property
    def dimension(self) -> int:
        self._ensure_loaded()
        return int(self._dimension or 384)

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def embed_texts(
        self,
        texts: List[str],
        normalize: bool = True,
        batch_size: Optional[int] = None,
    ) -> List[List[float]]:
        if not texts:
            return []
        self._ensure_loaded()
        bs = batch_size or get_settings().embedding_batch_size
        sanitized = [(t or "").strip() or " " for t in texts]
        vectors = self._model.encode(
            sanitized,
            batch_size=bs,
            normalize_embeddings=normalize,
            show_progress_bar=False,
            convert_to_numpy=True,
        )
        arr = np.asarray(vectors, dtype=np.float32)
        if arr.ndim == 1:
            arr = arr.reshape(1, -1)
        if not np.all(np.isfinite(arr)):
            raise ValueError("Generated embeddings contain NaN or infinite values.")
        if normalize:
            norms = np.linalg.norm(arr, axis=1, keepdims=True)
            norms = np.where(norms == 0, 1.0, norms)
            arr = arr / norms
        return arr.tolist()

    def embed_query(self, query: str) -> List[float]:
        vecs = self.embed_texts([query], normalize=True, batch_size=1)
        return vecs[0]


_embedder_instance: Optional[EmbeddingService] = None


def get_embedding_service() -> EmbeddingService:
    global _embedder_instance
    if _embedder_instance is None:
        _embedder_instance = EmbeddingService()
    return _embedder_instance
