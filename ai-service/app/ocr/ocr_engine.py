from __future__ import annotations

import logging
import shutil
import sys
from io import BytesIO
from typing import Optional, Tuple

from app.config import get_settings

logger = logging.getLogger(__name__)


class OCREngine:
    """
    High-speed multi-backend OCR engine:
    1. Apple Vision OCR via `ocrmac` on macOS (Neural Engine accelerated, printed & handwritten)
    2. Tesseract OCR via `pytesseract` when binary is installed (Linux/Docker/Windows)
    """

    def __init__(self) -> None:
        self._backend: Optional[str] = None
        self._tesseract_path: Optional[str] = None
        self._pytesseract = None
        self._pil_image = None
        self._ocrmac = None
        self._detect()

    def _detect(self) -> None:
        settings = get_settings()
        try:
            from PIL import Image  # type: ignore

            self._pil_image = Image
        except Exception as exc:
            logger.warning("Pillow unavailable for OCR: %s", exc)
            return

        if sys.platform == "darwin":
            try:
                from ocrmac import ocrmac as _ocrmac_mod  # type: ignore

                self._ocrmac = _ocrmac_mod
                self._backend = "apple_vision"
                logger.info("Apple Vision OCR (ocrmac) enabled.")
                return
            except Exception as exc:
                logger.info("ocrmac not available (%s); checking Tesseract fallback.", exc)

        try:
            import pytesseract  # type: ignore

            self._pytesseract = pytesseract
            if settings.tesseract_cmd:
                pytesseract.pytesseract.tesseract_cmd = settings.tesseract_cmd
                self._tesseract_path = settings.tesseract_cmd
            else:
                self._tesseract_path = shutil.which("tesseract")

            if self._tesseract_path:
                pytesseract.get_tesseract_version()
                self._backend = "tesseract"
                logger.info("Tesseract OCR detected at %s", self._tesseract_path)
            else:
                logger.warning("No OCR backend found (neither ocrmac nor tesseract).")
        except Exception as exc:
            logger.warning("Tesseract OCR initialization failed: %s", exc)

    @property
    def is_available(self) -> bool:
        return self._backend is not None

    @property
    def backend_name(self) -> str:
        return self._backend or "none"

    def extract_text_from_pil(self, img, lang: str = "eng") -> Tuple[str, Optional[str]]:
        """Run OCR directly on an in-memory PIL Image (skips PNG encode/decode overhead!)."""
        if not self.is_available:
            return (
                "",
                "OCR is not available on the AI service host. "
                "Install ocrmac (macOS) or tesseract-ocr (Linux/Docker) to read scanned pages.",
            )
        try:
            if self._backend == "apple_vision" and self._ocrmac is not None:
                rgb = img if img.mode == "RGB" else img.convert("RGB")
                annotations = self._ocrmac.OCR(
                    rgb,
                    recognition_level="accurate",
                    language_preference=["en-US"],
                ).recognize()
                if not annotations:
                    return "", None
                ordered = sorted(
                    annotations,
                    key=lambda a: (
                        -round(float(a[2][1]) / 0.015),
                        float(a[2][0]),
                    ),
                )
                lines = [str(item[0]).strip() for item in ordered if str(item[0]).strip()]
                return "\n".join(lines).strip(), None

            if self._backend == "tesseract" and self._pytesseract is not None:
                grayscale = img if img.mode == "L" else img.convert("L")
                text = self._pytesseract.image_to_string(
                    grayscale, lang=lang, config="--psm 3"
                )
                return (text or "").strip(), None
        except Exception as exc:
            logger.error("OCR execution failed (%s): %s", self._backend, exc)
            return "", f"OCR error ({self._backend}): {exc}"

        return "", "No OCR backend active."

    def extract_text_from_image_bytes(
        self, image_bytes: bytes, lang: str = "eng"
    ) -> Tuple[str, Optional[str]]:
        if not self.is_available or self._pil_image is None:
            return "", "OCR is not available on the AI service host."
        try:
            with self._pil_image.open(BytesIO(image_bytes)) as img:
                return self.extract_text_from_pil(img, lang=lang)
        except Exception as exc:
            return "", f"OCR decode error: {exc}"


_ocr_instance: Optional[OCREngine] = None


def get_ocr_engine() -> OCREngine:
    global _ocr_instance
    if _ocr_instance is None:
        _ocr_instance = OCREngine()
    return _ocr_instance
