import express from "express";
import {
  submitCheckin,
  getClientCheckins,
  approveCheckin,
  getCoachDigest,
  bulkApproveCheckins,
  updateCheckinMeasurements,
  logWorkout,
  getCompletedWorkoutDays,
  logMeal,
  decideDeload,
  unlockClinicalSafety,
  openLateWindow,
  previewAdaptation,
  getCheckinSchedule,
} from "../controllers/checkin.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireActiveSubscription } from "../middlewares/requireActiveSubscription.js";
import { checkinRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

router.post("/", requireAuth, requireActiveSubscription, checkinRateLimiter, submitCheckin);
router.get("/digest", requireAuth, getCoachDigest);
// The caller's own window (staff pass ?client_id=). Declared before the parameter routes.
router.get("/schedule", requireAuth, getCheckinSchedule);
router.post("/bulk-approve", requireAuth, bulkApproveCheckins);
router.get("/user/:userId", requireAuth, getClientCheckins);
router.get("/client/:userId", requireAuth, getClientCheckins);
router.put("/:checkinId/measurements", requireAuth, updateCheckinMeasurements);
router.patch("/:checkinId/measurements", requireAuth, updateCheckinMeasurements);
router.post("/:checkinId/approve", requireAuth, approveCheckin);
// P1-B10: coach opens a late window for one cycle (3-segment path: no
// conflict with the 2-segment :checkinId routes or /schedule/:userId GET).
router.post("/schedule/:userId/open-late-window", requireAuth, openLateWindow);
// P1-B10: read-only adaptation preview for the review screen, before approval.
router.post("/:checkinId/adaptation-preview", requireAuth, previewAdaptation);
router.post("/:checkinId/deload-decision", requireAuth, decideDeload);
router.post("/:checkinId/unlock-clinical-safety", requireAuth, unlockClinicalSafety);

// P2-C4: GET /schedule/:userId stays deleted; the check-in form reads the
// ownership-checked GET /schedule above. Workout-log writes (POST /workout-logs)
// and the late-window POST stay wired.
router.post("/workout-logs", requireAuth, requireActiveSubscription, logWorkout);
// B31-P7 (C45): completed-days read for the session counter. Scoped to
// one program week, ownership-checked (unlike the deleted P2-C4 endpoint,
// which had no ownership check at all).
router.get("/workout-logs/program/:programId", requireAuth, getCompletedWorkoutDays);

// B2-SYNC: meal-completion writes (POST /meal-logs) — the server end of the
// client offline queue. Mirrors POST /workout-logs (auth, ownership,
// idempotent by actionId); see logMeal in checkin.controller.js.
router.post("/meal-logs", requireAuth, requireActiveSubscription, logMeal);

export default router;
