import express from "express";
import {
  generateProgram,
  getUserPrograms,
  generateProgramPreview,
  generateAndSaveProgram,
  getPendingCheckins,
  adaptProgramHandler,
  calculateSwapHandler,
  getActiveProgramByUserId,
  updateCustomProgram,
  getExercisesCatalog,
  getCheckinHistory,
  getSwapCandidatesHandler,
  setFastingOverride,
  setIntensityCapClearance,
  getMyActiveProgram,
  getMyCheckinHistory,
  getCyclesNeedingAttention,
  prepareNextCycle,
  runDueCycles,
  calculateTargetsHandler,
  setStepTarget,
} from "../controllers/program.controller.js";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware.js";
import { requireActiveSubscription } from "../middlewares/requireActiveSubscription.js";
import { engineCalculatorRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

router.post("/generate", requireAuth, generateProgram);
router.post("/generate-preview", requireAuth, generateProgramPreview);
router.post("/generate-and-save", requireAuth, requireAdmin, generateAndSaveProgram);
router.get("/", requireAuth, requireActiveSubscription, getUserPrograms);
router.get("/cycles/attention", requireAuth, getCyclesNeedingAttention);
router.post("/next-cycle", requireAuth, prepareNextCycle);
router.post("/cycles/run-due", requireAuth, runDueCycles);
router.get("/active", requireAuth, requireActiveSubscription, getMyActiveProgram);
router.get("/active/:user_id", requireAuth, requireActiveSubscription, getActiveProgramByUserId);
router.put("/fasting-override", requireAuth, requireActiveSubscription, setFastingOverride);
router.get("/mobile/:code", requireAuth, requireActiveSubscription, getActiveProgramByUserId);

// Custom Program Editing & Catalog
router.put("/update-custom", requireAuth, updateCustomProgram);
// B23-14: coach-only cardio intensity-cap clearance (record/revoke).
router.put("/:user_id/intensity-cap-clearance", requireAuth, setIntensityCapClearance);
// H1 (CB7): dedicated daily step-target control — one number, no full
// program_data save, and it survives regenerations.
router.put("/step-target", requireAuth, requireActiveSubscription, setStepTarget);
// S4-7: unified target calculation for the coach macro calculator (writes nothing).
// S4-7 review fix: rate-limited like the other engine calculator endpoints.
// Each call decrypts an intake and runs the full engine, so it is not left
// unlimited. (The limiter is keyed like the sibling calculators; the shared
// X-Forwarded-For keying weakness is the separate S4-9 item.)
router.post("/calculate-targets", requireAuth, engineCalculatorRateLimiter, calculateTargetsHandler);
router.get("/exercises-catalog", getExercisesCatalog);

// Check-in & Adaptation V2 endpoints. S3-4/S4-5: the duplicated submit and
// calculator routes were retired; all check-ins go through POST /api/v1/checkin.
// Staff-only: the pending-checkins list carries other clients' personal data and photos.
router.get("/checkin/pending", requireAuth, requireAdmin, getPendingCheckins);
router.get("/checkin/history", requireAuth, getMyCheckinHistory);
router.get("/checkin/history/:user_id", requireAuth, getCheckinHistory);
router.post("/adapt", requireAuth, adaptProgramHandler);

// Context-Aware Smart Food Swap V2 endpoints
// Signed in: the swaps are filtered by the client's own allergies and conditions.
router.post("/swap-candidates", requireAuth, requireActiveSubscription, getSwapCandidatesHandler);
router.post("/swap-food", requireAuth, requireActiveSubscription, calculateSwapHandler);

export default router;
