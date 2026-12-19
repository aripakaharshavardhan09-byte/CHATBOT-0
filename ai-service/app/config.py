from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = ""
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_dimension: int = 384
    ai_service_secret: str = ""
    max_pages: int = 200
    max_upload_size_mb: int = 100
    chunk_size_tokens: int = 800
    chunk_overlap_tokens: int = 120
    embedding_batch_size: int = 32
    storage_root: str = str(Path(__file__).resolve().parents[2] / "storage")
    port: int = 8001
    tesseract_cmd: Optional[str] = None
    ocr_dpi: int = 200
    ocr_min_text_chars: int = 25

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_size_mb * 1024 * 1024

    def resolve_storage_path(self, storage_key: str) -> Path:
        root = Path(self.storage_root).resolve()
        candidate = (root / storage_key.lstrip("/\\")).resolve()
        if not str(candidate).startswith(str(root) + os.sep) and candidate != root:
            raise ValueError("Invalid storage key: path traversal detected.")
        return candidate


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
