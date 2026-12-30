/**
 * Locks paid features for an expired or frozen subscription. Use after requireAuth.
 * Staff pass; an account without an end date is never locked.
 */
import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";

const MESSAGES = {
  EXPIRED: ["SUBSCRIPTION_EXPIRED", "انتهى اشتراكك. جدّد الاشتراك للمتابعة."],
  FROZEN: ["SUBSCRIPTION_FROZEN", "اشتراكك مجمّد حالياً. تواصل مع الكوتش لاستئنافه."],
};

export function requireActiveSubscription(req, res, next) {
  const user = req.dbUser;
  if (!user) return res.status(401).json({ success: false, error: "يجب تسجيل الدخول أولاً" });
  if (user.role === "ADMIN" || user.role === "COACH") return next();

  const subscription = resolveEffectiveSubscription(user);
  const locked = MESSAGES[subscription.status];
  if (!locked) return next();
  return res.status(403).json({ success: false, code: locked[0], error: locked[1], subscription });
}
