import express from "express";
import {
  getUserPhotos,
  uploadUserPhoto,
  deleteUserPhoto
} from "../controllers/photo.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireActiveSubscription } from "../middlewares/requireActiveSubscription.js";
import { uploadRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

router.get("/:user_id", requireAuth, getUserPhotos);
router.post("/upload", requireAuth, requireActiveSubscription, uploadRateLimiter, uploadUserPhoto);
router.delete("/:photo_id", requireAuth, deleteUserPhoto);

export default router;
