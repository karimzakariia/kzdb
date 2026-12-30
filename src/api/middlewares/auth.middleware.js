import jwt from "jsonwebtoken";
import { User } from "../models/index.js";

export const requireAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  let token = null;

  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.split(" ")[1];
  } else if (req.headers.cookie) {
    // S4-8 (Option A): Support coach/admin httpOnly cookies
    const match = req.headers.cookie.match(/(?:^|;\s*)coach_token=([^;]+)/);
    if (match) {
      token = decodeURIComponent(match[1]);
    }
  }

  if (!token) {
    return res.status(401).json({ error: "Unauthorized: Missing or invalid token" });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error("FATAL: JWT_SECRET environment variable is not defined");
    return res.status(500).json({ error: "Internal security configuration error" });
  }

  try {
    const decoded = jwt.verify(token, secret);
    req.user = decoded;

    if (decoded && decoded.id) {
      const user = await User.findByPk(decoded.id, {
        attributes: ['id', 'role', 'subscription_status', 'subscription_end_date', 'token_version', 'must_change_password']
      });

      if (!user) {
        return res.status(401).json({ error: "Unauthorized: User account not found" });
      }

      if (user.subscription_status === 'DEACTIVATED' || user.subscription_status === 'PERMANENTLY_PURGED') {
        return res.status(403).json({ 
          error: "تم إغلاق هذا الحساب بناءً على طلبكم المسبق لحذف الحساب. يرجى التواصل مع الإدارة." 
        });
      }

      // Option B: Mandatory token_version check strictly tied to sessions
      if (typeof decoded.token_version !== 'number' || decoded.token_version !== user.token_version) {
        return res.status(401).json({ 
          error: "Unauthorized: Session has been revoked or expired. Please log in again." 
        });
      }

      // Batch 37 item 1: an account holding a temporary password has no
      // session at all until the forced change completes — even a token
      // minted some other way must not open the app.
      if (user.must_change_password) {
        return res.status(403).json({
          code: "MUST_CHANGE_PASSWORD",
          error: "كلمة المرور مؤقتة. اختر كلمة مرور جديدة أولاً، وبعدها تُفتح جلستك."
        });
      }

      req.dbUser = user;
    }

    next();
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized: Token expired or invalid" });
  }
};

export const requireAdmin = async (req, res, next) => {
  if (!req.user || !req.user.id) {
    return res.status(401).json({ error: "Unauthorized: Missing authentication" });
  }

  try {
    const user = await User.findByPk(req.user.id);
    if (!user) {
      return res.status(401).json({ error: "Unauthorized: User account not found" });
    }

    if (user.role !== "ADMIN" && user.role !== "COACH") {
      return res.status(403).json({ error: "Forbidden: Admin privileges required" });
    }

    req.adminUser = user;
    next();
  } catch (err) {
    console.error("requireAdmin error:", err);
    return res.status(500).json({ error: "Internal authorization error" });
  }
};
