import { User, Program } from "../models/index.js";
import { evaluateResourceOwnership, normalizeRole } from "../../execution-engines/staff-role-governance-engine.js";

const present = (...values) => values.filter((v) => v !== undefined && v !== null && String(v).trim() !== "").map(String);

/**
 * Ownership gate for /api/v1/pdf/export (runs after requireAuth). The route renders the posted
 * content, so every client or program identifier in the body is checked: a client may only name
 * itself and its own programs. Program owners are read from the database, never from the body.
 * A body with no identifier needs a session only.
 */
export async function requirePdfExportOwnership(req, res, next) {
  try {
    const body = req.body || {};
    const client = body.client || {};
    const plan = body.plan || {};

    const userIds = present(body.client_id, body.user_id, client.id, client.user_id, client.client_id, plan.client_id, plan.user_id);
    const codes = present(body.client_code, client.client_code, client.code, plan.client_code);
    const programIds = present(body.program_id, client.program_id, plan.id, plan.program_id);

    for (const programId of programIds) {
      const program = /^\d+$/.test(programId) ? await Program.findByPk(Number(programId), { attributes: ["user_id"] }) : null;
      if (!program) return res.status(404).json({ success: false, error: "الخطة غير موجودة" });
      userIds.push(String(program.user_id));
    }

    const role = req.dbUser?.role;
    const isClient = normalizeRole(role) === "CLIENT";
    const action = isClient ? "READ_OWN_PROGRAM" : "READ_ALL_CLIENTS";
    const self = isClient && codes.length ? await User.findByPk(req.dbUser.id, { attributes: ["client_code"] }) : null;

    // Ids are matched against the id only and codes against the code only.
    const checks = [
      ...userIds.map((target) => ({ requestingUser: { role, id: req.dbUser?.id }, target })),
      ...codes.map((target) => ({ requestingUser: { role, client_code: self?.client_code }, target })),
    ];
    for (const { requestingUser, target } of checks) {
      const ownership = evaluateResourceOwnership({ requestingUser, targetClientId: target, action });
      if (!ownership.is_authorized) {
        return res.status(ownership.status_code || 403).json({ success: false, error: ownership.message_ar });
      }
    }
    return next();
  } catch (err) {
    console.error("requirePdfExportOwnership error:", err);
    return res.status(500).json({ success: false, error: "Internal authorization error" });
  }
}
