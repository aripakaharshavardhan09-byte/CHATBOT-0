const express = require("express");
const settingsController = require("../controllers/settingsController");
const { requireAuth } = require("../middleware/auth");
const { validate } = require("../middleware/validate");
const { updatePreferencesSchema } = require("../utils/validators");

const router = express.Router();

router.get("/health", settingsController.healthCheck);
router.get("/settings", requireAuth, settingsController.getSettings);
router.patch(
  "/settings/preferences",
  requireAuth,
  validate(updatePreferencesSchema),
  settingsController.updatePreferences
);

module.exports = router;
