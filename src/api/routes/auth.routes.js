import express from "express";
import {
  loginFast,
  loginEmail,
  setClientPassword,
  resetClientPassword,
  completeTempPasswordChange,
  getProfile,
  deleteAccount,
  restoreClientAccount,
  changePassword,
  logoutAll,
  logout,
  getCsrfTokenController,
  updatePreferences
} from "../controllers/auth.controller.js";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware.js";
import { isCoachEntryAllowed } from "../utils/coachEntry.js";
import { authRateLimiter, csrfTokenRateLimiter, resetPasswordRateLimiter } from "../middlewares/rateLimiter.js";

const router = express.Router();

// Coach entry: the login page asks whether the coach form may show.
// True only with the entry cookie set by visiting /zc.
router.get("/coach-entry/status", (req, res) => {
  res.json({ enabled: isCoachEntryAllowed(req) });
});
router.get("/csrf-token", csrfTokenRateLimiter, getCsrfTokenController);
router.post("/set-password", authRateLimiter, setClientPassword);
router.post("/reset-client-password", requireAuth, requireAdmin, resetPasswordRateLimiter, resetClientPassword);
router.post("/complete-temp-password-change", authRateLimiter, completeTempPasswordChange);
router.post("/login-fast", authRateLimiter, loginFast);
router.post("/login-email", authRateLimiter, loginEmail);
router.get("/profile", requireAuth, getProfile);
router.get("/me", requireAuth, getProfile);
router.patch("/preferences", requireAuth, updatePreferences);
router.post("/change-password", requireAuth, authRateLimiter, changePassword);
router.post("/logout-all", requireAuth, logoutAll);
router.post("/logout", logout);
router.post("/restore-client-account", requireAuth, requireAdmin, restoreClientAccount);
router.post("/delete-account", requireAuth, deleteAccount);

export default router;

