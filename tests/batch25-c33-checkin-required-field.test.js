import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// B25 (C33) — the weekly check-in submit button looked dead in the launch
// re-test. Root cause: the REQUIRED "completed training days this week"
// field (0–7) lived inside the collapsed "additional details (optional)"
// section with nothing selected, so the client never saw why the submit
// was refused. The check-in went through the moment 0 was picked.
// React-component behaviour is pinned at the source level (this repo's
// vitest runs node-environment), following the B28 convention.

const FORM = "frontend/src/pages/WeeklyCheckinForm.jsx";
const COLLAPSIBLE = "Additional Details Section (Collapsible)";
const SUBMIT = "Direct Submit Button";
const LABEL = "أيام التمرين المكتملة هذا الأسبوع";

function collapsibleBody(src) {
  const start = src.indexOf(COLLAPSIBLE);
  const end = src.indexOf(SUBMIT, start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
}

describe("B25 C33: a required check-in field is never hidden inside a collapsed optional section", () => {
  it("the completed-training-days field sits OUTSIDE the collapsed section", () => {
    const src = read(FORM);
    expect(src.indexOf(LABEL)).toBeGreaterThan(-1);
    expect(src.indexOf(LABEL)).toBeLessThan(src.indexOf(COLLAPSIBLE));
  });

  it("the collapsed section body contains no training-days input at all", () => {
    const src = read(FORM);
    const body = collapsibleBody(src);
    expect(body).not.toContain("workouts_completed");
  });

  it("the field is visibly marked required where the client answers it", () => {
    const src = read(FORM);
    const labelAt = src.indexOf(LABEL);
    const window = src.slice(labelAt, labelAt + 400);
    expect(window).toContain("مطلوب");
  });

  it("a failed submit scrolls the error into view, so the button never looks dead", () => {
    const src = read(FORM);
    expect(src).toContain("ref={errorRef}");
    expect(src).toContain("errorRef.current.scrollIntoView");
  });

  it("the required validation itself is kept (null still refuses the submit)", () => {
    const src = read(FORM);
    expect(src).toContain("formData.workouts_completed == null");
    expect(src).toContain("يرجى إدخال عدد التمارين التي أكملتها هذا الأسبوع قبل إرسال التقييم");
  });
});
