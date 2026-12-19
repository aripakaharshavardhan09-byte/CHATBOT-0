const crypto = require("crypto");
const { query } = require("../config/db");
const ApiError = require("../utils/ApiError");
const { sendOtpEmail } = require("./mailService");

const OTP_EXPIRY_MINUTES = 10;
const OTP_EXPIRY_SECONDS = OTP_EXPIRY_MINUTES * 60;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_ATTEMPTS = 5;

function generateOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

function hashOtp(email, purpose, otp) {
  const normalized = `${String(purpose).trim()}:${String(email).toLowerCase().trim()}:${String(otp).trim()}`;
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function safeEqualHex(a, b) {
  const bufA = Buffer.from(String(a || ""), "hex");
  const bufB = Buffer.from(String(b || ""), "hex");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Generates a cryptographically random 6-digit OTP, stores ONLY its SHA-256 hash in NeonDB,
 * enforces resend cooldown, invalidates older unverified codes, and sends via Gmail SMTP.
 */
async function createAndSendOtp({ email, purpose, fullName, payload = null, skipCooldown = false }) {
  const normalizedEmail = String(email).toLowerCase().trim();

  if (!skipCooldown) {
    const recentRes = await query(
      `SELECT created_at
       FROM email_otps
       WHERE LOWER(email) = $1 AND purpose = $2
       ORDER BY created_at DESC
       LIMIT 1`,
      [normalizedEmail, purpose]
    );
    if (recentRes.rows.length > 0) {
      const elapsedSec = Math.floor(
        (Date.now() - new Date(recentRes.rows[0].created_at).getTime()) / 1000
      );
      if (elapsedSec < RESEND_COOLDOWN_SECONDS) {
        const wait = RESEND_COOLDOWN_SECONDS - elapsedSec;
        throw ApiError.tooMany(`Please wait ${wait} second(s) before requesting a new code.`);
      }
    }
  }

  // Invalidate previous active OTPs for this email + purpose
  await query(
    `DELETE FROM email_otps
     WHERE LOWER(email) = $1 AND purpose = $2 AND verified_at IS NULL`,
    [normalizedEmail, purpose]
  );

  const otp = generateOtpCode();
  const otpHash = hashOtp(normalizedEmail, purpose, otp);
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_SECONDS * 1000);

  await query(
    `INSERT INTO email_otps (email, purpose, otp_hash, payload, expires_at, max_attempts)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
    [normalizedEmail, purpose, otpHash, payload ? JSON.stringify(payload) : null, expiresAt, MAX_ATTEMPTS]
  );

  try {
    await sendOtpEmail({
      to: normalizedEmail,
      fullName,
      otp,
      purpose,
      expiryMinutes: OTP_EXPIRY_MINUTES,
    });
  } catch (err) {
    // Clean up stored OTP if sending email failed so user isn't locked out by cooldown
    await query(
      `DELETE FROM email_otps WHERE LOWER(email) = $1 AND purpose = $2 AND otp_hash = $3`,
      [normalizedEmail, purpose, otpHash]
    ).catch(() => {});
    const errDetail = String(
      err.response?.data?.message || err.response?.data?.error || err.message || ""
    );
    console.error(`[EMAIL] Failed sending ${purpose} OTP to ${normalizedEmail}: ${errDetail}`);
    const isResendSandboxBlock =
      Boolean(process.env.RESEND_API_KEY) &&
      !process.env.BREVO_API_KEY &&
      /only send testing emails|verify a domain/i.test(errDetail);
    const isRenderSmtpBlocked =
      process.env.RENDER === "true" &&
      !process.env.RESEND_API_KEY &&
      !process.env.BREVO_API_KEY &&
      /timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|Greeting never received/i.test(
        errDetail
      );
    const friendlyMsg = isResendSandboxBlock
      ? "Resend's free test sender can only email your own Resend account email without a custom domain. Use BREVO_API_KEY on Render to send OTPs to any email address."
      : isRenderSmtpBlocked
      ? "Render blocks outbound SMTP ports (587/465). Add BREVO_API_KEY (recommended, sends to any email) or RESEND_API_KEY in Render Environment Variables."
      : "Unable to send verification email right now. Please check your email address and try again.";
    throw new ApiError(502, friendlyMsg, "EMAIL_SEND_FAILED");
  }

  return {
    expiresInSeconds: OTP_EXPIRY_SECONDS,
    cooldownSeconds: RESEND_COOLDOWN_SECONDS,
  };
}

/**
 * Verifies a 6-digit OTP using constant-time hash comparison.
 * Tracks failed attempts and locks out after MAX_ATTEMPTS.
 * Returns the verified OTP row (including any stored registration payload).
 */
async function verifyOtp({ email, purpose, otp }) {
  const normalizedEmail = String(email).toLowerCase().trim();
  const trimmedOtp = String(otp || "").trim();

  if (!/^\d{6}$/.test(trimmedOtp)) {
    throw ApiError.badRequest("Please enter a valid 6-digit verification code.");
  }

  const res = await query(
    `SELECT *
     FROM email_otps
     WHERE LOWER(email) = $1 AND purpose = $2 AND verified_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [normalizedEmail, purpose]
  );

  const row = res.rows[0];
  if (!row) {
    throw ApiError.badRequest("No active verification code found. Please request a new code.");
  }

  if (new Date(row.expires_at) < new Date()) {
    await query(`DELETE FROM email_otps WHERE id = $1::uuid`, [row.id]);
    throw ApiError.badRequest("This verification code has expired. Please request a new code.");
  }

  if (row.attempts >= row.max_attempts) {
    await query(`DELETE FROM email_otps WHERE id = $1::uuid`, [row.id]);
    throw ApiError.tooMany("Too many incorrect attempts. Please request a new verification code.");
  }

  const expectedHash = hashOtp(normalizedEmail, purpose, trimmedOtp);
  if (!safeEqualHex(row.otp_hash, expectedHash)) {
    const upd = await query(
      `UPDATE email_otps SET attempts = attempts + 1 WHERE id = $1::uuid RETURNING attempts, max_attempts`,
      [row.id]
    );
    const remaining = Math.max(
      0,
      (upd.rows[0]?.max_attempts || MAX_ATTEMPTS) - (upd.rows[0]?.attempts || row.attempts + 1)
    );
    if (remaining === 0) {
      await query(`DELETE FROM email_otps WHERE id = $1::uuid`, [row.id]);
      throw ApiError.tooMany("Too many incorrect attempts. Please request a new verification code.");
    }
    throw ApiError.badRequest(
      `Incorrect verification code. ${remaining} attempt(s) remaining.`
    );
  }

  await query(`UPDATE email_otps SET verified_at = NOW() WHERE id = $1::uuid`, [row.id]);
  return row;
}

module.exports = {
  OTP_EXPIRY_MINUTES,
  OTP_EXPIRY_SECONDS,
  RESEND_COOLDOWN_SECONDS,
  MAX_ATTEMPTS,
  generateOtpCode,
  hashOtp,
  createAndSendOtp,
  verifyOtp,
};
