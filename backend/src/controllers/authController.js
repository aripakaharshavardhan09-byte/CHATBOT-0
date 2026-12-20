const bcrypt = require("bcryptjs");
const { query } = require("../config/db");
const ApiError = require("../utils/ApiError");
const asyncHandler = require("../utils/asyncHandler");
const { mapUser } = require("../utils/mappers");
const {
  signAccessToken,
  signRefreshToken,
  hashToken,
  generateResetToken,
  verifyRefreshToken,
  getRefreshCookieOptions,
} = require("../utils/tokens");
const { createAndSendOtp, verifyOtp } = require("../services/otpService");
const { isGmailScriptConfigured } = require("../services/mailService");

function isEmailOtpDisabledOnHost() {
  // If Gmail Apps Script HTTPS relay (port 443) or FORCE_EMAIL_OTP=true is configured,
  // ALWAYS enforce full 6-digit email OTP — even on Render Free Tier!
  if (isGmailScriptConfigured() || process.env.FORCE_EMAIL_OTP === "true") return false;
  // Render free tier blocks outbound SMTP ports 25/465/587 at the firewall level.
  return process.env.DISABLE_EMAIL_OTP === "true" || process.env.RENDER === "true";
}

async function issueSessionTokens(user, req, res, rememberMe = false) {
  const tokenUser = { _id: user.id, username: user.username };
  const accessToken = signAccessToken(tokenUser);
  const { token: refreshToken, expiresAt } = signRefreshToken(tokenUser, rememberMe);

  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, remember_me, expires_at, user_agent)
     VALUES ($1::uuid, $2, $3, $4, $5)`,
    [
      user.id,
      hashToken(refreshToken),
      Boolean(rememberMe),
      expiresAt,
      String(req.headers["user-agent"] || "").slice(0, 240),
    ]
  );

  res.cookie("refreshToken", refreshToken, getRefreshCookieOptions(expiresAt));
  return { accessToken, expiresAt };
}

/**
 * Step 1 of Registration: Validate inputs, check uniqueness, hash password,
 * store pending registration payload with a hashed 6-digit OTP, and send OTP email.
 * The account is NOT created until the OTP is verified.
 */
const register = asyncHandler(async (req, res) => {
  const { fullName, username, email, password } = req.body;
  const normalizedUsername = username.toLowerCase();
  const normalizedEmail = email.toLowerCase();

  const existing = await query(
    `SELECT username, email FROM users WHERE LOWER(username) = $1 OR LOWER(email) = $2 LIMIT 1`,
    [normalizedUsername, normalizedEmail]
  );

  if (existing.rows.length > 0) {
    if (existing.rows[0].username.toLowerCase() === normalizedUsername) {
      throw ApiError.conflict("That username is already taken.");
    }
    throw ApiError.conflict("An account with that email address already exists.");
  }

  const passwordHash = await bcrypt.hash(password, 12);

  if (isEmailOtpDisabledOnHost()) {
    const inserted = await query(
      `INSERT INTO users (full_name, username, email, password_hash, email_verified)
       VALUES ($1, $2, $3, $4, FALSE)
       RETURNING id, full_name, username, email, email_verified, preferences, created_at, updated_at`,
      [fullName, normalizedUsername, normalizedEmail, passwordHash]
    );
    const user = inserted.rows[0];
    const { accessToken } = await issueSessionTokens(user, req, res, false);

    return res.status(201).json({
      success: true,
      data: {
        requiresOtp: false,
        user: mapUser(user),
        accessToken,
      },
      message: "Account created successfully!",
    });
  }

  const otpInfo = await createAndSendOtp({
    email: normalizedEmail,
    purpose: "register",
    fullName,
    payload: {
      fullName,
      username: normalizedUsername,
      email: normalizedEmail,
      passwordHash,
    },
  });

  res.status(200).json({
    success: true,
    data: {
      requiresOtp: true,
      email: normalizedEmail,
      expiresInSeconds: otpInfo.expiresInSeconds,
      cooldownSeconds: otpInfo.cooldownSeconds,
    },
    message: `We sent a 6-digit verification code to ${normalizedEmail}.`,
  });
});

/**
 * Step 2 of Registration: Verify 6-digit OTP, create the verified user account,
 * and issue session JWT + rotating refresh cookie.
 */
const verifyRegisterOtp = asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  const normalizedEmail = email.toLowerCase();

  const otpRow = await verifyOtp({
    email: normalizedEmail,
    purpose: "register",
    otp,
  });

  const payload = otpRow.payload;
  if (!payload || !payload.username || !payload.passwordHash || !payload.fullName) {
    throw ApiError.badRequest("Registration session expired. Please register again.");
  }

  // Re-check uniqueness right before insert in case another account completed first
  const existing = await query(
    `SELECT username, email FROM users WHERE LOWER(username) = $1 OR LOWER(email) = $2 LIMIT 1`,
    [payload.username.toLowerCase(), normalizedEmail]
  );
  if (existing.rows.length > 0) {
    if (existing.rows[0].username.toLowerCase() === payload.username.toLowerCase()) {
      throw ApiError.conflict("That username was just claimed. Please register with a different username.");
    }
    throw ApiError.conflict("An account with that email address already exists.");
  }

  const inserted = await query(
    `INSERT INTO users (full_name, username, email, password_hash, email_verified)
     VALUES ($1, $2, $3, $4, TRUE)
     RETURNING id, full_name, username, email, email_verified, preferences, created_at, updated_at`,
    [payload.fullName, payload.username.toLowerCase(), normalizedEmail, payload.passwordHash]
  );
  const user = inserted.rows[0];
  const { accessToken } = await issueSessionTokens(user, req, res, false);

  res.status(201).json({
    success: true,
    data: {
      user: mapUser(user),
      accessToken,
    },
    message: "Email verified and account created successfully!",
  });
});

/**
 * Resend OTP for a pending registration (preserves stored hashed password payload).
 */
const resendRegisterOtp = asyncHandler(async (req, res) => {
  const normalizedEmail = req.body.email.toLowerCase();
  const prevRes = await query(
    `SELECT payload FROM email_otps
     WHERE LOWER(email) = $1 AND purpose = 'register' AND verified_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [normalizedEmail]
  );
  const prev = prevRes.rows[0];
  if (!prev || !prev.payload) {
    throw ApiError.badRequest("No pending registration found for this email. Please fill out the registration form again.");
  }

  const otpInfo = await createAndSendOtp({
    email: normalizedEmail,
    purpose: "register",
    fullName: prev.payload.fullName,
    payload: prev.payload,
  });

  res.json({
    success: true,
    data: {
      email: normalizedEmail,
      expiresInSeconds: otpInfo.expiresInSeconds,
      cooldownSeconds: otpInfo.cooldownSeconds,
    },
    message: `A new verification code has been sent to ${normalizedEmail}.`,
  });
});

const login = asyncHandler(async (req, res) => {
  const { identifier, password, rememberMe } = req.body;
  const normalized = identifier.toLowerCase();

  const found = await query(
    `SELECT id, full_name, username, email, email_verified, password_hash, preferences, created_at, updated_at
     FROM users
     WHERE LOWER(username) = $1 OR LOWER(email) = $1
     LIMIT 1`,
    [normalized]
  );
  const user = found.rows[0];

  if (!user) {
    throw ApiError.unauthorized("Invalid username/email or password.");
  }

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) {
    throw ApiError.unauthorized("Invalid username/email or password.");
  }

  const { accessToken } = await issueSessionTokens(user, req, res, rememberMe);

  res.json({
    success: true,
    data: {
      user: mapUser(user),
      accessToken,
    },
  });
});

const refresh = asyncHandler(async (req, res) => {
  const rawToken = req.cookies?.refreshToken;
  if (!rawToken) {
    throw ApiError.unauthorized("No refresh token provided.");
  }

  let decoded;
  try {
    decoded = verifyRefreshToken(rawToken);
  } catch {
    res.clearCookie("refreshToken", { path: "/api/auth" });
    throw ApiError.unauthorized("Refresh token is invalid or expired.");
  }

  const tokenHash = hashToken(rawToken);
  const storedRes = await query(
    `SELECT id, user_id, remember_me, expires_at
     FROM refresh_tokens
     WHERE token_hash = $1 AND user_id = $2::uuid AND revoked_at IS NULL
     LIMIT 1`,
    [tokenHash, decoded.sub]
  );
  const stored = storedRes.rows[0];

  if (!stored || new Date(stored.expires_at) < new Date()) {
    res.clearCookie("refreshToken", { path: "/api/auth" });
    throw ApiError.unauthorized("Session expired. Please sign in again.");
  }

  const userRes = await query(
    `SELECT id, full_name, username, email, email_verified, preferences, created_at, updated_at
     FROM users WHERE id = $1::uuid`,
    [decoded.sub]
  );
  const user = userRes.rows[0];
  if (!user) {
    throw ApiError.unauthorized("Account no longer exists.");
  }

  await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1::uuid`, [stored.id]);
  const { accessToken } = await issueSessionTokens(user, req, res, stored.remember_me);

  res.json({
    success: true,
    data: {
      user: mapUser(user),
      accessToken,
    },
  });
});

const logout = asyncHandler(async (req, res) => {
  const rawToken = req.cookies?.refreshToken;
  if (rawToken) {
    await query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1`,
      [hashToken(rawToken)]
    );
  }
  res.clearCookie("refreshToken", { path: "/api/auth" });
  res.json({ success: true, message: "Logged out successfully." });
});

const me = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { user: mapUser(req.user) },
  });
});

/**
 * Step 1 of Forgot Password: Sends a 6-digit OTP to the account's email.
 * Returns a uniform message to prevent account enumeration.
 */
const forgotPassword = asyncHandler(async (req, res) => {
  const normalizedEmail = req.body.email.toLowerCase();

  if (isEmailOtpDisabledOnHost()) {
    throw new ApiError(
      503,
      "Password reset emails cannot be sent on Render Free Tier because ports 587/465 are blocked. Add GMAIL_SCRIPT_URL in Render Environment Variables to enable real Gmail OTP codes over HTTPS.",
      "SMTP_UNAVAILABLE"
    );
  }

  const userRes = await query(
    `SELECT id, full_name, email FROM users WHERE LOWER(email) = $1 LIMIT 1`,
    [normalizedEmail]
  );
  const user = userRes.rows[0];

  if (user) {
    await createAndSendOtp({
      email: user.email,
      purpose: "forgot_password",
      fullName: user.full_name,
    });
  } else {
    console.info(`[AUTH] forgot-password skipped: no registered account for ${normalizedEmail}`);
  }

  res.json({
    success: true,
    data: {
      email: normalizedEmail,
      cooldownSeconds: 60,
      expiresInSeconds: 600,
    },
    message:
      "If an account with that email exists, a 6-digit password reset code has been sent.",
  });
});

/**
 * Step 2 of Forgot Password: Verifies the 6-digit OTP and issues a single-use
 * reset token valid for setting a new password.
 */
const verifyForgotPasswordOtp = asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  const normalizedEmail = email.toLowerCase();

  await verifyOtp({
    email: normalizedEmail,
    purpose: "forgot_password",
    otp,
  });

  const userRes = await query(
    `SELECT id FROM users WHERE LOWER(email) = $1 LIMIT 1`,
    [normalizedEmail]
  );
  const user = userRes.rows[0];
  if (!user) {
    throw ApiError.badRequest("Account not found.");
  }

  const { raw, hashed, expiresAt } = generateResetToken();
  await query(
    `UPDATE users
     SET password_reset_token_hash = $1,
         password_reset_expires = $2,
         updated_at = NOW()
     WHERE id = $3::uuid`,
    [hashed, expiresAt, user.id]
  );

  res.json({
    success: true,
    data: { resetToken: raw },
    message: "Code verified. You can now set a new password.",
  });
});

/**
 * Step 3 of Forgot Password: Updates password using verified single-use reset token.
 */
const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = req.body;
  const hashed = hashToken(token);

  const userRes = await query(
    `SELECT id FROM users
     WHERE password_reset_token_hash = $1 AND password_reset_expires > NOW()
     LIMIT 1`,
    [hashed]
  );
  const user = userRes.rows[0];

  if (!user) {
    throw ApiError.badRequest("Password reset session is invalid or has expired.");
  }

  const passwordHash = await bcrypt.hash(password, 12);
  await query(
    `UPDATE users
     SET password_hash = $1,
         password_reset_token_hash = NULL,
         password_reset_expires = NULL,
         updated_at = NOW()
     WHERE id = $2::uuid`,
    [passwordHash, user.id]
  );

  await query(
    `UPDATE refresh_tokens SET revoked_at = NOW()
     WHERE user_id = $1::uuid AND revoked_at IS NULL`,
    [user.id]
  );

  res.clearCookie("refreshToken", { path: "/api/auth" });
  res.json({
    success: true,
    message: "Your password has been updated. Please sign in with your new password.",
  });
});

/**
 * Authenticated Change Password Step 1: Send 6-digit OTP to req.user.email.
 */
const sendChangePasswordOtp = asyncHandler(async (req, res) => {
  if (isEmailOtpDisabledOnHost()) {
    return res.json({
      success: true,
      data: {
        otpRequired: false,
        email: req.user.email,
      },
      message: "Email OTP is disabled on this host. Enter your current password to change it directly.",
    });
  }

  const otpInfo = await createAndSendOtp({
    email: req.user.email,
    purpose: "change_password",
    fullName: req.user.full_name,
  });

  res.json({
    success: true,
    data: {
      email: req.user.email,
      expiresInSeconds: otpInfo.expiresInSeconds,
      cooldownSeconds: otpInfo.cooldownSeconds,
    },
    message: `A 6-digit security code has been sent to ${req.user.email}.`,
  });
});

/**
 * Authenticated Change Password Step 2: Verify current password + 6-digit email OTP,
 * update password hash, and revoke other active refresh tokens.
 */
const changePasswordWithOtp = asyncHandler(async (req, res) => {
  const { currentPassword, otp, newPassword } = req.body;

  const userRes = await query(
    `SELECT id, email, password_hash FROM users WHERE id = $1::uuid`,
    [req.userId]
  );
  const user = userRes.rows[0];
  if (!user) {
    throw ApiError.unauthorized("Account not found.");
  }

  const validCurrent = await bcrypt.compare(currentPassword, user.password_hash);
  if (!validCurrent) {
    throw ApiError.unauthorized("Your current password is incorrect.");
  }

  // Verify OTP when email OTP is active on this host (always enforced locally)
  if (!isEmailOtpDisabledOnHost()) {
    await verifyOtp({
      email: user.email,
      purpose: "change_password",
      otp,
    });
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await query(
    `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2::uuid`,
    [passwordHash, user.id]
  );

  // Revoke all other refresh tokens except current device cookie
  const currentRawCookie = req.cookies?.refreshToken;
  if (currentRawCookie) {
    await query(
      `UPDATE refresh_tokens
       SET revoked_at = NOW()
       WHERE user_id = $1::uuid AND revoked_at IS NULL AND token_hash <> $2`,
      [user.id, hashToken(currentRawCookie)]
    );
  } else {
    await query(
      `UPDATE refresh_tokens SET revoked_at = NOW()
       WHERE user_id = $1::uuid AND revoked_at IS NULL`,
      [user.id]
    );
  }

  res.json({
    success: true,
    message: "Your password has been changed securely.",
  });
});

module.exports = {
  register,
  verifyRegisterOtp,
  resendRegisterOtp,
  login,
  refresh,
  logout,
  me,
  forgotPassword,
  verifyForgotPasswordOtp,
  resetPassword,
  sendChangePasswordOtp,
  changePasswordWithOtp,
};
