const express = require("express");
const authController = require("../controllers/authController");
const { requireAuth } = require("../middleware/auth");
const { authLimiter } = require("../middleware/rateLimiter");
const { validate } = require("../middleware/validate");
const {
  registerSchema,
  verifyRegisterOtpSchema,
  resendRegisterOtpSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyForgotOtpSchema,
  resetPasswordSchema,
  changePasswordSchema,
} = require("../utils/validators");

const router = express.Router();

// Registration with email OTP
router.post("/register", authLimiter, validate(registerSchema), authController.register);
router.post(
  "/register/verify-otp",
  authLimiter,
  validate(verifyRegisterOtpSchema),
  authController.verifyRegisterOtp
);
router.post(
  "/register/resend-otp",
  authLimiter,
  validate(resendRegisterOtpSchema),
  authController.resendRegisterOtp
);

// Login / session
router.post("/login", authLimiter, validate(loginSchema), authController.login);
router.post("/refresh", authLimiter, authController.refresh);
router.post("/logout", authController.logout);
router.get("/me", requireAuth, authController.me);

// Forgot Password with email OTP
router.post(
  "/forgot-password",
  authLimiter,
  validate(forgotPasswordSchema),
  authController.forgotPassword
);
router.post(
  "/forgot-password/verify-otp",
  authLimiter,
  validate(verifyForgotOtpSchema),
  authController.verifyForgotPasswordOtp
);
router.post(
  "/reset-password",
  authLimiter,
  validate(resetPasswordSchema),
  authController.resetPassword
);

// Authenticated Change Password with email OTP
router.post(
  "/change-password/send-otp",
  requireAuth,
  authLimiter,
  authController.sendChangePasswordOtp
);
router.post(
  "/change-password",
  requireAuth,
  authLimiter,
  validate(changePasswordSchema),
  authController.changePasswordWithOtp
);

module.exports = router;
