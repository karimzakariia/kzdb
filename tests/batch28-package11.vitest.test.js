import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { todayClientDayNumber } from "../frontend/src/pages/ClientInteractiveApp/utils/sessionDayInfo.js";
import { isCompoundExercise } from "../frontend/src/utils/trainingCouplingUtils.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const rex = (rel) => path.join(ROOT, rel);

// B28 (P11) — display and detail fixes. React-component behaviour is pinned
// at the source level (this repo's vitest runs node-environment); the pure
// classifiers get real unit tests.

// --- C13: one water value everywhere ----------------------------------------
describe("B28 C13: hydration guidance is one engine value", () => {
  it("the supplements-matrix rule no longer states a fixed 3-to-5 litres", () => {
    const src = read("frontend/src/utils/pdfExportEngine.js");
    expect(src).not.toContain("3 إلى 5 لتر");
    expect(src).toContain("HYDRATION_RULE");
  });
  it("the plan tab and the supplements tab read the engine range", () => {
    expect(read("frontend/src/pages/ClientInteractiveApp/components/PlanProfileTab.jsx"))
      .toContain("hydrationRange");
    expect(read("frontend/src/pages/ClientInteractiveApp/components/SupplementsGuidesTab.jsx"))
      .toContain("hydrationRange");
    expect(read("frontend/src/pages/ClientInteractiveApp.jsx")).toContain("hydrationRange");
  });
});

// --- C14: the workout day switcher opens on today ---------------------------
describe("B28 C14: the day switcher opens on today", () => {
  it("maps JS weekdays onto the Saturday-first client scale", () => {
    // 2026-11-10 was the trial Tuesday; 07 was Saturday, 08 Sunday.
    expect(todayClientDayNumber(new Date("2026-11-07T12:00:00"))).toBe(1);
    expect(todayClientDayNumber(new Date("2026-11-08T12:00:00"))).toBe(2);
    expect(todayClientDayNumber(new Date("2026-11-10T12:00:00"))).toBe(4);
  });
  it("the hook initialises from today, not from a fixed Saturday", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js");
    expect(src).toContain("useState(() => todayClientDayNumber())");
    // The only remaining useState(1) is the training-week counter, not the day.
    const dayLines = src.split("\n").filter((line) => line.includes("selectedDay") && line.includes("useState"));
    expect(dayLines.length).toBe(1);
    expect(dayLines[0]).toContain("todayClientDayNumber()");
  });
});

// --- C16: compound vs isolation labelling -----------------------------------
describe("B28 C16: compound exercises are named compound", () => {
  const compounds = [
    "BARBELL_BACK_SQUAT", "BARBELL_BENCH_PRESS", "MACHINE_CHEST_PRESS",
    "SEATED_CABLE_ROW", "BULGARIAN_SPLIT_SQUAT", "DUMBBELL_SHOULDER_PRESS",
    "LAT_PULLDOWN", "LEG_PRESS", "BARBELL_HIP_THRUST", "BARBELL_ROMANIAN_DEADLIFT",
    "CABLE_ROW",
  ];
  const isolations = [
    "DUMBBELL_BICEPS_CURL", "LEG_EXTENSION", "SEATED_LEG_CURL",
    "LATERAL_RAISE", "TRICEPS_PUSHDOWN", "STANDING_CALF_RAISE", "PLANK",
  ];
  it("classifies the trial plan's compounds as compound", () => {
    for (const code of compounds) {
      expect(isCompoundExercise({ code }), code).toBe(true);
    }
  });
  it("still classifies true isolations as isolation", () => {
    for (const code of isolations) {
      expect(isCompoundExercise({ code }), code).toBe(false);
    }
  });
  it("the adapter uses the classifier instead of the dead muscle field", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js");
    expect(src).toContain("isCompoundExercise(ex)");
    expect(src).not.toContain("ex.muscle === 'CHEST'");
  });
});

// --- C18 labels: no more "guideline" wording on the approved plan -----------
describe("B28 C18 labels: the approved plan is not called a guideline", () => {
  it("the meals header says approved plan", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx");
    expect(src).toContain("خطة معتمدة");
    // The word survives only inside the comment explaining its removal.
    const hits = src.split("\n").filter((line) => line.includes("استرشادية"));
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain("B28 (P11 / C18)");
  });
  it("the workout header drops the quick-guide wording", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/components/WorkoutTab.jsx");
    expect(src).toContain("جدول تمارين اليوم");
    const hits = src.split("\n").filter((line) => line.includes("استرشادية"));
    expect(hits.length).toBe(1);
    expect(hits[0]).toContain("B28 (P11 / C18)");
  });
});

// --- C22: check-in sliders are settable by typing ---------------------------
describe("B28 C22: check-in sliders take a typed number", () => {
  it("a number field sits next to every slider", () => {
    const src = read("frontend/src/pages/WeeklyCheckinForm.jsx");
    expect(src).toContain("function SliderNumberInput");
    expect(src).toContain('type="number"');
    for (const label of ["اكتب نسبة الالتزام", "اكتب جودة النوم", "اكتب مستوى الطاقة", "اكتب شدة الألم", "اكتب مستوى الجوع"]) {
      expect(src).toContain(label);
    }
    expect((src.match(/<SliderNumberInput/g) || []).length).toBe(5);
  });
});

// --- C23: no other client's code as the example ------------------------------
describe("B28 C23: the code-edit panel never shows another client's code", () => {
  it("the only #1001 left is the comment explaining why it was removed", () => {
    const src = read("frontend/src/pages/WeeklyCheckinForm.jsx");
    const hits = src.split("\n").filter((line) => line.includes("#1001"));
    expect(hits.length).toBe(1);
    // The hit sits inside the JSX comment explaining the removal.
    const at = src.indexOf("#1001");
    expect(src.slice(0, at)).toContain("{/* B28 (P11 / C23)");
  });
});

// --- C24: the client profile is reachable and shows body measurements -------
describe("B28 C24: the client profile opens from the header and shows measurements", () => {
  it("the avatar and the name open the profile tab", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/components/ClientHeader.jsx");
    expect(src).toContain("onOpenProfile");
    expect((src.match(/onClick=\{onOpenProfile\}/g) || []).length).toBe(2);
  });
  it("the profile tab renders weight, height and age when known", () => {
    const src = read("frontend/src/pages/ClientInteractiveApp/components/PlanProfileTab.jsx");
    expect(src).toContain("heightCm");
    expect(src).toContain("ageYears");
    expect(src).toContain("سم");
    expect(src).toContain("سنة");
  });
  it("the app wires the header to the profile tab", () => {
    expect(read("frontend/src/pages/ClientInteractiveApp.jsx")).toContain("onOpenProfile");
  });
});

// --- K7: previous/next go to the real client page ---------------------------
describe("B28 K7: previous/next navigate to /customers/:id", () => {
  it("the timeline profile and the drawer use the real route", () => {
    for (const rel of [
      "frontend/src/pages/ClientTimelineProfile.jsx",
      "frontend/src/components/customers/ClientSlideOverDrawer.jsx",
    ]) {
      const src = read(rel);
      expect(src).toContain("/customers/");
      expect(src).not.toContain("/coach/timeline/");
    }
  });
});

// --- K10/K11: financials show loading and honest renewal wording ------------
describe("B28 K10/K11: financials load honestly", () => {
  it("skeletons render while loading instead of zeros", () => {
    const src = read("frontend/src/pages/FinancialsRenewalsDashboard.jsx");
    expect(src).toContain("function FinancialsSkeleton");
    expect(src).toContain("جارٍ تحميل البيانات المالية");
  });
  it("retention counts renewed subscriptions only", () => {
    const src = read("frontend/src/pages/FinancialsRenewalsDashboard.jsx");
    expect(src).toContain("renewedCount");
    expect(src).toContain("لا توجد تجديدات بعد");
    expect(src).toContain("مشترك نشط في أول دورة");
  });
});
