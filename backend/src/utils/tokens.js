const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { env } = require("../config/env");

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      username: user.username,
      type: "access",
    },
    env.jwtSecret,
    { expiresIn: env.jwtAccessExpires }
  );
}

function signRefreshToken(user, rememberMe = false) {
  const days = rememberMe ? Math.max(env.jwtRefreshExpiresDays, 30) : env.jwtRefreshExpiresDays;
  const jti = crypto.randomBytes(24).toString("hex");
  const token = jwt.sign(
    {
      sub: String(user._id),
      jti,
      rememberMe: Boolean(rememberMe),
      type: "refresh",
    },
    env.jwtRefreshSecret,
    { expiresIn: `${days}d` }
  );
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return { token, jti, expiresAt, days };
}

function hashToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function generateResetToken() {
  const raw = crypto.randomBytes(32).toString("hex");
  const hashed = hashToken(raw);
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
  return { raw, hashed, expiresAt };
}

function verifyAccessToken(token) {
  const decoded = jwt.verify(token, env.jwtSecret);
  if (decoded.type !== "access") {
    throw new Error("Invalid token type");
  }
  return decoded;
}

function verifyRefreshToken(token) {
  const decoded = jwt.verify(token, env.jwtRefreshSecret);
  if (decoded.type !== "refresh") {
    throw new Error("Invalid token type");
  }
  return decoded;
}

function getRefreshCookieOptions(expiresAt) {
  return {
    httpOnly: true,
    secure: env.isProd,
    sameSite: env.isProd ? "strict" : "lax",
    path: "/api/auth",
    expires: expiresAt,
  };
}

module.exports = {
  signAccessToken,
  signRefreshToken,
  hashToken,
  generateResetToken,
  verifyAccessToken,
  verifyRefreshToken,
  getRefreshCookieOptions,
};
