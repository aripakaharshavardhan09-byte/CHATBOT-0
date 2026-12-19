const ApiError = require("../utils/ApiError");

function validate(schema, target = "body") {
  return (req, res, next) => {
    const parsed = schema.safeParse(req[target]);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      }));
      return next(
        ApiError.badRequest(details[0]?.message || "Invalid request input.", details)
      );
    }
    req[target] = parsed.data;
    return next();
  };
}

/**
 * Strips MongoDB operator keys (starting with '$' or containing '.') from plain objects
 * to mitigate NoSQL injection attacks.
 */
function sanitizeNoSQL(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeNoSQL);
  const clean = {};
  for (const [key, val] of Object.entries(obj)) {
    if (key.startsWith("$") || key.includes(".")) continue;
    clean[key] = sanitizeNoSQL(val);
  }
  return clean;
}

function mongoSanitizeMiddleware(req, res, next) {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeNoSQL(req.body);
  }
  if (req.query && typeof req.query === "object") {
    req.query = sanitizeNoSQL(req.query);
  }
  if (req.params && typeof req.params === "object") {
    req.params = sanitizeNoSQL(req.params);
  }
  next();
}

module.exports = { validate, mongoSanitizeMiddleware };
