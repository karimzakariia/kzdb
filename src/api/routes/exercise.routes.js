import express from "express";
import {
  getExercisesList,
  getExerciseSwapsHandler,
  swapProgramExerciseHandler,
  uploadExerciseImage,
  getGymRushCatalogHandler,
  gymRushSwapHandler,
} from "../controllers/exercise.controller.js";

import { requireAuth, requireAdmin } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.get("/", getExercisesList);
// Signed in: the swaps follow the client's own equipment and injuries from the intake.
router.get("/swaps/:exercise_code", requireAuth, getExerciseSwapsHandler);
// Staff only: these rewrite the coach's stored program.
router.post("/swap-in-program/:programId", requireAuth, requireAdmin, swapProgramExerciseHandler);

// Gym Rush Equivalence Catalog & Auto-Substitution
router.get("/gym-rush/catalog", getGymRushCatalogHandler);
router.post("/gym-rush/swap/:programId", requireAuth, requireAdmin, gymRushSwapHandler);

router.post("/upload-image", requireAuth, uploadExerciseImage);

export default router;
