const express = require("express");
const chatController = require("../controllers/chatController");
const { requireAuth } = require("../middleware/auth");
const { chatLimiter } = require("../middleware/rateLimiter");
const { validate } = require("../middleware/validate");
const {
  createConversationSchema,
  updateConversationSchema,
  chatRequestSchema,
} = require("../utils/validators");

const router = express.Router();

router.use(requireAuth);

router.post("/", chatLimiter, validate(chatRequestSchema), chatController.sendChatMessage);
router.get("/conversations", chatController.listConversations);
router.post(
  "/conversations",
  validate(createConversationSchema),
  chatController.createConversation
);
router.get("/conversations/:id", chatController.getConversation);
router.patch(
  "/conversations/:id",
  validate(updateConversationSchema),
  chatController.updateConversation
);
router.delete("/conversations/:id", chatController.deleteConversation);
router.get("/conversations/:id/messages", chatController.getConversationMessages);

module.exports = router;
