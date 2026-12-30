import express from "express";
import { 
  getClientIntakeDraft,
  saveDraftIntake,
  submitPublicIntake,
  getAllIntakeSubmissions,
  getPendingIntakeSubmissions,
  getIntakeSubmission,
  verifyIntakePayment,
  generateDraftFromIntake,
  approveAndPublishIntake
} from "../controllers/intake.controller.js";

import { requireAuth, requireAdmin } from "../middlewares/auth.middleware.js";
import { intakeRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

// Public submission and auto-saving drafts from client
// Wrong code/phone pairs count as failed attempts (intake.controller); five block the IP for 15 minutes.
router.get("/client-draft", intakeRateLimiter, getClientIntakeDraft);
router.post("/save-draft", intakeRateLimiter, saveDraftIntake);
router.post("/submit", intakeRateLimiter, submitPublicIntake);
router.post("/", intakeRateLimiter, submitPublicIntake);

// Coach management endpoints
router.get("/submissions", requireAuth, getAllIntakeSubmissions);
// Declared before /:id, or "submissions/pending" would never be reached.
router.get("/submissions/pending", requireAuth, requireAdmin, getPendingIntakeSubmissions);
router.get("/:id", requireAuth, getIntakeSubmission);
// Staff-only: payment confirmation, draft generation and publishing must never run as a client.
router.post("/:submission_id/verify-payment", requireAuth, requireAdmin, verifyIntakePayment);
router.post("/:submission_id/generate-draft", requireAuth, requireAdmin, generateDraftFromIntake);
router.post("/:submission_id/approve-and-publish", requireAuth, requireAdmin, approveAndPublishIntake);

export default router;
