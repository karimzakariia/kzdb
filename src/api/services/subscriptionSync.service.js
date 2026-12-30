/**
 * Once a day, writes EXPIRED on the accounts whose end date has passed, so lists and filters that
 * read the stored status agree with the lock. Only the status column changes; frozen, deactivated,
 * purged, VIP and no-end-date accounts are never touched.
 */
import { Op } from "sequelize";
import { User } from "../models/index.js";
import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";
import { recordAuditEvent } from "./auditLog.service.js";

const RUN_HOUR_CAIRO = 4; // after the 03:00 backup
const CHECK_EVERY_MS = 1000 * 60 * 30;
const STALE_CANDIDATES = ["ACTIVE", "EXPIRING_SOON"];

let timer = null;
let lastRunDay = null;

export async function syncExpiredSubscriptions(now = new Date()) {
  const rows = await User.findAll({
    where: { role: "CLIENT", subscription_status: STALE_CANDIDATES, subscription_end_date: { [Op.ne]: null } },
    attributes: ["id", "subscription_status", "subscription_end_date"],
  });
  const ids = rows.filter((u) => resolveEffectiveSubscription(u, now).status === "EXPIRED").map((u) => u.id);
  if (ids.length === 0) return { updated: 0, ids };

  // The status filter is repeated so a change made since the read is not overwritten.
  const [updated] = await User.update(
    { subscription_status: "EXPIRED" },
    { where: { id: ids, subscription_status: STALE_CANDIDATES }, silent: true },
  );
  recordAuditEvent({ event: "SUBSCRIPTION_DAILY_SYNC", status: "SUCCESS", userRole: "SYSTEM", details: { count: updated, ids } });
  return { updated, ids };
}

function cairoParts(now) {
  const local = new Date(now.toLocaleString("en-US", { timeZone: "Africa/Cairo" }));
  return { hour: local.getHours(), day: `${local.getFullYear()}-${local.getMonth() + 1}-${local.getDate()}` };
}

export function initDailySubscriptionSync() {
  if (timer) clearInterval(timer);
  timer = setInterval(async () => {
    const { hour, day } = cairoParts(new Date());
    if (hour < RUN_HOUR_CAIRO || day === lastRunDay) return;
    lastRunDay = day;
    try {
      const { updated } = await syncExpiredSubscriptions();
      console.log(`[SUBSCRIPTION SYNC] ${updated} account(s) marked expired.`);
    } catch (err) {
      console.error("[SUBSCRIPTION SYNC ERROR]", err);
    }
  }, CHECK_EVERY_MS);
  console.log("[SUBSCRIPTION SYNC] Initialized: runs daily after 04:00 Africa/Cairo.");
}
