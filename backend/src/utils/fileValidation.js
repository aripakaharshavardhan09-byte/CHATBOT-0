const fs = require("fs");
const crypto = require("crypto");
const path = require("path");

const ALLOWED_EXTENSIONS = new Set([".pdf", ".docx"]);
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream", // Some browsers send octet-stream for DOCX
]);

function detectFileTypeFromExtension(filename) {
  const ext = path.extname(filename || "").toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (ext === ".docx") return "docx";
  return null;
}

function sanitizeOriginalFileName(filename) {
  const base = path.basename(String(filename || "document"));
  // Strip control chars and dangerous characters while preserving readability
  return base.replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, "_").trim().slice(0, 180) || "document";
}

/**
 * Inspects file magic bytes to prevent spoofed file extensions.
 * - PDF files must start with `%PDF-`
 * - DOCX files are ZIP archives starting with PK\x03\x04
 */
async function validateFileMagicBytes(filePath, expectedType) {
  const fd = await fs.promises.open(filePath, "r");
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await fd.read(buffer, 0, 16, 0);
    if (bytesRead < 4) {
      return { valid: false, reason: "File is empty or too small to be a valid document." };
    }

    if (expectedType === "pdf") {
      // Allow leading whitespace/BOM before %PDF- in rare valid PDFs
      const head = buffer.toString("latin1", 0, bytesRead);
      if (!head.includes("%PDF-")) {
        return { valid: false, reason: "File content is not a valid PDF document." };
      }
      return { valid: true };
    }

    if (expectedType === "docx") {
      const isZip =
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        (buffer[2] === 0x03 || buffer[2] === 0x05 || buffer[2] === 0x07) &&
        (buffer[3] === 0x04 || buffer[3] === 0x06 || buffer[3] === 0x08);
      if (!isZip) {
        return { valid: false, reason: "File content is not a valid DOCX archive." };
      }
      return { valid: true };
    }

    return { valid: false, reason: "Unsupported document format." };
  } finally {
    await fd.close();
  }
}

function computeFileHash(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

module.exports = {
  ALLOWED_EXTENSIONS,
  ALLOWED_MIME_TYPES,
  detectFileTypeFromExtension,
  sanitizeOriginalFileName,
  validateFileMagicBytes,
  computeFileHash,
};
