const express = require("express");
const documentController = require("../controllers/documentController");
const { requireAuth } = require("../middleware/auth");
const { uploadMiddleware } = require("../middleware/upload");
const { uploadLimiter } = require("../middleware/rateLimiter");
const { validate } = require("../middleware/validate");
const { reprocessDocumentSchema } = require("../utils/validators");

const router = express.Router();

router.use(requireAuth);

router.post(
  "/upload",
  uploadLimiter,
  uploadMiddleware.array("files", 10),
  documentController.uploadDocuments
);
router.get("/", documentController.listDocuments);
router.get("/:id", documentController.getDocument);
router.get("/:id/status", documentController.getDocumentStatus);
router.get("/:id/pages", documentController.getDocumentPages);
router.get("/:id/file", documentController.downloadDocumentFile);
router.post(
  "/:id/reprocess",
  uploadLimiter,
  validate(reprocessDocumentSchema),
  documentController.reprocessDocument
);
router.delete("/:id", documentController.deleteDocument);

module.exports = router;
