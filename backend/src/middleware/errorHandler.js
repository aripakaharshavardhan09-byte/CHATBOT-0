const multer = require("multer");
const { env } = require("../config/env");

function notFoundHandler(req, res, next) {
  const err = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  err.statusCode = 404;
  err.code = "NOT_FOUND";
  next(err);
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  let statusCode = err.statusCode || 500;
  let code = err.code || "INTERNAL_ERROR";
  let message = err.message || "Internal server error";
  let details = err.details;

  if (err instanceof multer.MulterError) {
    statusCode = 400;
    code = "UPLOAD_ERROR";
    if (err.code === "LIMIT_FILE_SIZE") {
      message = `File exceeds maximum allowed size of ${env.maxUploadSizeMb} MB.`;
    } else if (err.code === "LIMIT_FILE_COUNT") {
      message = "Too many files uploaded at once.";
    }
  } else if (err.code === "22P02") {
    // PostgreSQL invalid_text_representation (e.g. bad UUID format)
    statusCode = 400;
    code = "INVALID_ID";
    message = "Invalid identifier format.";
  } else if (err.code === "23505") {
    // PostgreSQL unique_violation
    statusCode = 409;
    code = "DUPLICATE_RESOURCE";
    message = "A record with that unique value already exists.";
  } else if (err.code === "23503") {
    // PostgreSQL foreign_key_violation
    statusCode = 400;
    code = "INVALID_REFERENCE";
    message = "Referenced record does not exist.";
  } else if (
    ["ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ECONNRESET", "08001", "08006"].includes(err.code) ||
    /ENOTFOUND|EAI_AGAIN|Connection terminated/i.test(String(err.message || ""))
  ) {
    statusCode = 503;
    code = "DATABASE_UNAVAILABLE";
    message = "Database connection is temporarily unavailable. Check your internet connection and try again.";
  }

  if (statusCode >= 500) {
    console.error(`[ERROR] ${req.method} ${req.originalUrl} -> ${statusCode} (${code}): ${err.message}`);
    const isSafeOperational = Boolean(err.isOperational) || code === "DATABASE_UNAVAILABLE";
    if (env.isProd && !isSafeOperational) {
      message = "An unexpected server error occurred.";
      details = undefined;
    }
  }

  if (res.headersSent) {
    return;
  }

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

module.exports = { notFoundHandler, errorHandler };
