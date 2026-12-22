const express = require("express");
const knowledgeController = require("../controllers/knowledgeController");
const { requireAuth } = require("../middleware/auth");
const { validate } = require("../middleware/validate");
const {
  createKnowledgeBaseSchema,
  updateKnowledgeBaseSchema,
  linkDocumentSchema,
  createKnowledgeItemSchema,
  updateKnowledgeItemSchema,
  importKnowledgeSchema,
} = require("../utils/validators");

const router = express.Router();

router.use(requireAuth);

// Knowledge Base Collections
router.get("/bases", knowledgeController.listKnowledgeBases);
router.post("/bases", validate(createKnowledgeBaseSchema), knowledgeController.createKnowledgeBase);
router.patch("/bases/:id", validate(updateKnowledgeBaseSchema), knowledgeController.updateKnowledgeBase);
router.delete("/bases/:id", knowledgeController.deleteKnowledgeBase);

// Document <-> Knowledge Base links (no duplicate chunks/embeddings!)
router.get("/bases/:id/documents", knowledgeController.listKBDocuments);
router.post("/bases/:id/documents", validate(linkDocumentSchema), knowledgeController.linkDocumentToKB);
router.delete("/bases/:id/documents/:documentId", knowledgeController.unlinkDocumentFromKB);

// Knowledge Items CRUD & Import
router.get("/items", knowledgeController.listKnowledgeItems);
router.get("/items/:id", knowledgeController.getKnowledgeItem);
router.post("/items", validate(createKnowledgeItemSchema), knowledgeController.createKnowledgeItem);
router.post("/items/import", validate(importKnowledgeSchema), knowledgeController.importKnowledgeItems);
router.patch("/items/:id", validate(updateKnowledgeItemSchema), knowledgeController.updateKnowledgeItem);
router.post("/items/:id/reprocess", knowledgeController.reprocessKnowledgeItem);
router.delete("/items/:id", knowledgeController.deleteKnowledgeItem);

module.exports = router;
