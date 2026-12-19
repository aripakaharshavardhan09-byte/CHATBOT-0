const { query } = require("../config/db");
const ApiError = require("../utils/ApiError");
const { verifyAccessToken } = require("../utils/tokens");
const { uuidRegex } = require("../utils/validators");

/**
 * Verifies the Bearer JWT access token and attaches req.user & req.userId.
 * NEVER trusts userId from request body, query, or params.
 */
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    if (!token) {
      return next(ApiError.unauthorized("Missing authentication token."));
    }

    let decoded;
    try {
      decoded = verifyAccessToken(token);
    } catch (err) {
      if (err.name === "TokenExpiredError") {
        return next(new ApiError(401, "Access token expired.", "TOKEN_EXPIRED"));
      }
      return next(ApiError.unauthorized("Invalid authentication token."));
    }

    if (!decoded.sub || !uuidRegex.test(decoded.sub)) {
      return next(ApiError.unauthorized("Invalid authentication token."));
    }

    const result = await query(
      `SELECT id, full_name, username, email, email_verified, preferences, created_at, updated_at
       FROM users WHERE id = $1::uuid`,
      [decoded.sub]
    );
    const user = result.rows[0];
    if (!user) {
      return next(ApiError.unauthorized("Account not found or no longer active."));
    }

    req.user = user;
    req.userId = user.id;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { requireAuth };
