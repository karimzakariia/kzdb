import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";

/**
 * A stored EXPIRED (written by the daily sync) must not survive a move of the end date into the
 * future. Call after setting the new end date, before saving. Frozen accounts are left alone.
 */
export function healExpiredStatus(user, now = new Date()) {
  if (user.subscription_status !== "EXPIRED") return;
  const next = resolveEffectiveSubscription({ subscription_end_date: user.subscription_end_date }, now);
  if (next.status !== "EXPIRED") user.subscription_status = "ACTIVE";
}
