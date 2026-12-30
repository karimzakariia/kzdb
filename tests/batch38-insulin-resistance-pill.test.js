/**
 * B38 item 1 — the split "سكري" / "مقاومة أنسولين" pills in the
 * frontend surfaces: the audit modal labels each condition by its own
 * name, the client app carries is_insulin_resistant into the swap
 * profile (so the decided high-GI exclusion keeps applying to an
 * insulin-resistance client who no longer arrives as "diabetic"), and
 * the swap engine refuses a high-GI food for her.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MEDICAL_CONDITION_OPTIONS } from "../frontend/src/pages/FullIntakeForm.constants.js";
import { FOOD_DATABASE, isFoodClinicallySafe } from "../frontend/src/utils/foodSwapEngine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), "utf8");

describe("B38-1: the split pills in the frontend", () => {
  it("offers diabetes and insulin resistance as separate pills", () => {
    const byKey = new Map(MEDICAL_CONDITION_OPTIONS.map((o) => [o.key, o.label]));
    expect(byKey.get("diabetes")).toBe("سكري");
    expect(byKey.get("insulin_resistance")).toBe("مقاومة أنسولين");
    expect(MEDICAL_CONDITION_OPTIONS).toHaveLength(7); // Step 2: the short pill list
  });

  it("the audit modal labels each condition by its own name", () => {
    const modal = read("frontend/src/components/intake/IntakeAuditDetailModal.jsx");
    expect(modal).toContain("diabetes: 'سكري'");
    expect(modal).toContain("insulin_resistance: 'مقاومة أنسولين'");
    expect(modal).not.toContain("سكري / مقاومة أنسولين");
  });

  it("the client app carries is_insulin_resistant into the swap profile", () => {
    const hook = read("frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js");
    expect(hook).toContain("is_insulin_resistant: constraints.is_insulin_resistant === true");
  });

  it("the swap engine refuses a high-GI food for insulin resistance alone", () => {
    expect(isFoodClinicallySafe(FOOD_DATABASE.KABSA_CHICKEN, { is_insulin_resistant: true })).toBe(false);
    expect(isFoodClinicallySafe(FOOD_DATABASE.KABSA_CHICKEN, {})).toBe(true);
  });
});
