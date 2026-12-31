import { IntakeSubmission } from "../models/index.js";
import { hasReopenTag } from "./intakeReopen.js";

export const SUBMITTED_INTAKE_STATUSES = Object.freeze(["PENDING_COACH_REVIEW", "PAYMENT_CONFIRMED", "DRAFT_GENERATED", "APPROVED"]);

/** 'NOT_SUBMITTED' | 'SUBMITTED' | 'REOPENED' for a client account; undefined for staff. */
export async function resolveIntakeStatus(user) {
  if (!user?.id || user.role !== "CLIENT") return undefined;
  if (hasReopenTag(user.notes)) return "REOPENED";
  // PROCESSED: the coach built the plan from this form, so nothing is left for the client to fill.
  const submitted = await IntakeSubmission.count({ where: { user_id: user.id, status: [...SUBMITTED_INTAKE_STATUSES, "PROCESSED"] } });
  return submitted > 0 ? "SUBMITTED" : "NOT_SUBMITTED";
}

/** The account as served to its owner, with intake_status added for clients. */
export async function userWithIntakeStatus(user) {
  const intake_status = await resolveIntakeStatus(user).catch(() => undefined);
  const plain = typeof user?.toJSON === "function" ? user.toJSON() : user;
  return intake_status ? { ...plain, intake_status } : plain;
}
