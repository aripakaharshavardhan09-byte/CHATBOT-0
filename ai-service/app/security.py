from __future__ import annotations

import hmac
from fastapi import Header, HTTPException, status

from app.config import get_settings


def verify_service_secret(
    x_ai_service_secret: str = Header(default="", alias="X-AI-Service-Secret"),
) -> None:
    """Authenticate internal requests from the Express backend."""
    expected = get_settings().ai_service_secret
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI_SERVICE_SECRET is not configured on the AI service.",
        )
    if not x_ai_service_secret or not hmac.compare_digest(x_ai_service_secret, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized service-to-service request.",
        )
