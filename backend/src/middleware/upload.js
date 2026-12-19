const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { env } = require("../config/env");
const ApiError = require("../utils/ApiError");
const {
  ALLOWED_MIME_TYPES,
  detectFileTypeFromExtension,
} = require("../utils/fileValidation");

const tempDir = path.join(env.storageRoot, "_incoming");

const storage = multer.diskStorage({
  destination(req, file, cb) {
    fs.mkdirSync(tempDir, { recursive: true });
    cb(null, tempDir);
  },
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || "").toLowerCase();
    const safeExt = ext === ".pdf" || ext === ".docx" ? ext : "";
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

function fileFilter(req, file, cb) {
  const fileType = detectFileTypeFromExtension(file.originalname);
  if (!fileType) {
    return cb(ApiError.badRequest("Only PDF (.pdf) and Word (.docx) files are supported."));
  }
  if (file.mimetype && !ALLOWED_MIME_TYPES.has(file.mimetype)) {
    return cb(ApiError.badRequest(`Unsupported MIME type: ${file.mimetype}`));
  }
  return cb(null, true);
}

const uploadMiddleware = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.maxUploadSizeMb * 1024 * 1024,
    files: 10,
  },
});

module.exports = { uploadMiddleware, tempDir };
