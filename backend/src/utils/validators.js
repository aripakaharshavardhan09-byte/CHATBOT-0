const { z } = require("zod");

const uuidSchema = z.string().uuid("Invalid identifier format");

const passwordPolicy = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128)
  .regex(/[A-Za-z]/, "Password must contain at least one letter")
  .regex(/[0-9]/, "Password must contain at least one number");

const otpSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Verification code must be 6 digits");

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(100),
    username: z
      .string()
      .trim()
      .min(3, "Username must be at least 3 characters")
      .max(32, "Username cannot exceed 32 characters")
      .regex(/^[a-zA-Z0-9_.-]+$/, "Username can only contain letters, numbers, underscores, dots, and hyphens"),
    email: z.string().trim().email("Please enter a valid email address").max(160),
    password: passwordPolicy,
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

const verifyRegisterOtpSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(160),
  otp: otpSchema,
});

const resendRegisterOtpSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(160),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Username or email is required").max(160),
  password: z.string().min(1, "Password is required").max(128),
  rememberMe: z.boolean().optional().default(false),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(160),
});

const verifyForgotOtpSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address").max(160),
  otp: otpSchema,
});

const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(16, "Invalid reset token"),
    password: passwordPolicy,
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required").max(128),
    otp: otpSchema.optional(),
    newPassword: passwordPolicy,
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "New passwords do not match",
    path: ["confirmPassword"],
  })
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "New password must be different from your current password",
    path: ["newPassword"],
  });

const chatModeEnum = z.enum(["auto", "normal", "document", "knowledge", "hybrid", "mixed"]);

const createConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  mode: chatModeEnum.optional().default("auto"),
  selectedDocumentIds: z.array(uuidSchema).max(20).optional().default([]),
  selectedKnowledgeBaseIds: z.array(uuidSchema).max(20).optional().default([]),
});

const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  mode: chatModeEnum.optional(),
  selectedDocumentIds: z.array(uuidSchema).max(20).optional(),
  selectedKnowledgeBaseIds: z.array(uuidSchema).max(20).optional(),
  isPinned: z.boolean().optional(),
});

const chatRequestSchema = z.object({
  conversationId: uuidSchema.optional(),
  message: z.string().trim().min(1, "Message cannot be empty").max(16000),
  mode: chatModeEnum.optional(),
  selectedDocumentIds: z.array(uuidSchema).max(20).optional(),
  selectedKnowledgeBaseIds: z.array(uuidSchema).max(20).optional(),
  model: z.string().trim().min(1).max(100).optional(),
  temperature: z.number().min(0).max(1.5).optional(),
  stream: z.boolean().optional().default(true),
  editMessageId: uuidSchema.optional(),
  regenerateFromMessageId: uuidSchema.optional(),
  inputSource: z.enum(["text", "voice"]).optional().default("text"),
  detectedLanguage: z.string().trim().max(24).optional(),
  outputLanguage: z.enum(["auto", "en-IN", "te-IN"]).optional().default("auto"),
});

const feedbackSchema = z.object({
  feedback: z.enum(["up", "down"]).nullable(),
});

const createKnowledgeBaseSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  description: z.string().trim().max(500).optional().default(""),
  visibility: z.enum(["private", "workspace"]).optional().default("private"),
});

const updateKnowledgeBaseSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  visibility: z.enum(["private", "workspace"]).optional(),
});

const linkDocumentSchema = z.object({
  documentId: uuidSchema,
});

const createKnowledgeItemSchema = z.object({
  knowledgeBaseId: uuidSchema.optional(),
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(2000).optional().default(""),
  content: z.string().trim().min(1, "Content is required").max(200000),
  category: z.string().trim().min(1).max(80).optional().default("General Knowledge"),
  tags: z.union([z.array(z.string().trim().max(50)).max(20), z.string().max(400)]).optional().default([]),
  sourceType: z.enum(["manual", "note", "faq", "qa", "csv", "json", "markdown", "text"]).optional().default("manual"),
  sourceReference: z.string().trim().max(300).nullable().optional(),
});

const updateKnowledgeItemSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).optional(),
  content: z.string().trim().min(1).max(200000).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  tags: z.union([z.array(z.string().trim().max(50)).max(20), z.string().max(400)]).optional(),
  sourceReference: z.string().trim().max(300).nullable().optional(),
});

const importKnowledgeSchema = z.object({
  knowledgeBaseId: uuidSchema.optional(),
  format: z.enum(["csv", "json", "markdown", "text"]),
  rawContent: z.string().trim().min(1, "Import content cannot be empty").max(500000),
  category: z.string().trim().min(1).max(80).optional().default("General Knowledge"),
  tags: z.union([z.array(z.string().trim().max(50)).max(20), z.string().max(400)]).optional().default([]),
});

const reprocessDocumentSchema = z.object({
  forceOcr: z.boolean().optional().default(false),
  failedPagesOnly: z.boolean().optional().default(false),
});

const updatePreferencesSchema = z.object({
  theme: z.enum(["light", "dark", "system"]).optional(),
  defaultMode: chatModeEnum.optional(),
  preferredModel: z.string().trim().min(1).max(100).optional(),
});

const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = {
  uuidRegex,
  registerSchema,
  verifyRegisterOtpSchema,
  resendRegisterOtpSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyForgotOtpSchema,
  resetPasswordSchema,
  changePasswordSchema,
  createConversationSchema,
  updateConversationSchema,
  chatRequestSchema,
  feedbackSchema,
  createKnowledgeBaseSchema,
  updateKnowledgeBaseSchema,
  linkDocumentSchema,
  createKnowledgeItemSchema,
  updateKnowledgeItemSchema,
  importKnowledgeSchema,
  reprocessDocumentSchema,
  updatePreferencesSchema,
};
