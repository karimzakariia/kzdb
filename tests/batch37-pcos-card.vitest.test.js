/**
 * B37 item 3 — the PCOS card in the coach editor, every plan shape it can
 * meet. The draft the coach opens most is the master shape
 * (nutrition_program.targets.clinical_guardrails +
 * nutrition_program.targets.targeted_low_carb); the card used to read
 * program.clinical_guardrails / program.targeted_low_carb /
 * program.nutrition.*, so on the draft shape it was always null, and even
 * in the editor-mapped shape it vanished whenever the carb cap had not
 * needed to apply. It now shows for the condition itself, in every shape,
 * with text that tells cap-applied from cap-not-needed.
 */
import { describe, it, expect } from "vitest";

import { pcosProtocolCard } from "../frontend/src/features/coach/components/pcosProtocol.js";
import { collectCoachAlerts } from "../frontend/src/utils/coachAlerts.js";

const APPLIED_GUARDRAILS = {
  has_pcos: true,
  has_insulin_resistance: false,
  pcos_or_ir_review_required: true,
  pcos_carb_cap_applied: true,
  pcos_carb_cap_relaxed: false,
  pcos_carb_cap_share: 0.3,
  pcos_fat_increase_g: 5,
  pcos_carb_cap_note_ar: "سقف كارب PCOS اتطبق: الكارب اتحدد بـ 128 جم (30% من السعرات).",
  pcos_guidance_ar: "مراجعة كوتش: تكيس المبايض (PCOS) موجود في الاستمارة، وسقف الكارب اتطبق فعلاً. الخطة تكمل وتتنشر بالعلامة دي من غير وقف.",
};
const UNDER_GUARDRAILS = {
  has_pcos: true,
  has_insulin_resistance: false,
  pcos_or_ir_review_required: true,
  pcos_carb_cap_applied: false,
  pcos_carb_cap_relaxed: false,
  pcos_carb_cap_share: 0.3,
  pcos_fat_increase_g: null,
  pcos_carb_cap_note_ar: null,
  pcos_guidance_ar: "مراجعة كوتش: تكيس المبايض (PCOS) موجود في الاستمارة، والكارب أصلاً تحت السقف فالسقف ما احتاجش يتطبق. الخطة تكمل وتتنشر بالعلامة دي من غير وقف.",
};
const LOW_CARB = {
  framework: "TARGETED_LOW_CARB",
  framework_name_ar: "نظام الكارب المنخفض المعتدل (Moderate Low-Carb)",
  net_carbs_target_g: 128,
  carb_timing_ar: "128 جم كاربوهيدرات يومياً من مصادر بطيئة الامتصاص.",
};

describe("B37-3: the PCOS card reads the draft (master) shape", () => {
  it("shows when the cap applied, with the applied text", () => {
    const card = pcosProtocolCard({
      nutrition_program: { targets: { clinical_guardrails: APPLIED_GUARDRAILS, targeted_low_carb: LOW_CARB } },
      client_profile: { conditions: ["pcos"], is_pcos: true },
    });
    expect(card).not.toBeNull();
    expect(card.titleAr).toContain("تكيس المبايض");
    expect(card.carbCapApplied).toBe(true);
    expect(card.capStatusAr).toContain("اتطبق");
    expect(card.carbCapSharePercent).toBe(30);
    expect(card.netCarbsTargetG).toBe(128);
    expect(card.carbTimingAr).toContain("128");
  });

  it("still shows when the carbs were already under the cap, with the not-needed text", () => {
    const card = pcosProtocolCard({
      nutrition_program: { targets: { clinical_guardrails: UNDER_GUARDRAILS, targeted_low_carb: LOW_CARB } },
      client_profile: { conditions: ["pcos"], is_pcos: true },
    });
    expect(card).not.toBeNull();
    expect(card.carbCapApplied).toBe(false);
    expect(card.capStatusAr).toContain("تحت السقف");
    expect(card.carbCapSharePercent).toBe(30);
  });
});

describe("B37-3: the PCOS card reads the editor shapes", () => {
  it("editor-mapped shape: top-level guardrails plus the nutrition_program passthrough", () => {
    const card = pcosProtocolCard({
      clinical_guardrails: UNDER_GUARDRAILS,
      nutrition: { clinical_guardrails: UNDER_GUARDRAILS, targets: { clinical_guardrails: UNDER_GUARDRAILS } },
      nutrition_program: { targets: { clinical_guardrails: UNDER_GUARDRAILS, targeted_low_carb: LOW_CARB } },
      client: { medical_conditions: ["pcos"] },
    });
    expect(card).not.toBeNull();
    expect(card.carbCapApplied).toBe(false);
    expect(card.netCarbsTargetG).toBe(128);
  });

  it("editor-saved draft shape: flat nutrition only, no nutrition_program", () => {
    const card = pcosProtocolCard({
      nutrition: { clinical_guardrails: APPLIED_GUARDRAILS, targets: { clinical_guardrails: APPLIED_GUARDRAILS } },
      client: { medical_conditions: ["pcos"] },
    });
    expect(card).not.toBeNull();
    expect(card.carbCapApplied).toBe(true);
  });

  it("an old saved plan (no has_pcos field) still shows from the applied cap and the framework", () => {
    const card = pcosProtocolCard({
      nutrition_program: {
        targets: {
          clinical_guardrails: { pcos_carb_cap_applied: true, pcos_carb_cap_share: 0.3, pcos_carb_cap_note_ar: "سقف كارب PCOS اتطبق." },
          targeted_low_carb: LOW_CARB,
        },
      },
    });
    expect(card).not.toBeNull();
    expect(card.carbCapApplied).toBe(true);
  });
});

describe("B37-3: insulin resistance and the healthy control", () => {
  it("insulin resistance on its own gets the card with its own title", () => {
    const card = pcosProtocolCard({
      nutrition_program: {
        targets: {
          clinical_guardrails: {
            ...UNDER_GUARDRAILS,
            has_pcos: false,
            has_insulin_resistance: true,
            pcos_guidance_ar: "مراجعة كوتش: مقاومة الإنسولين موجودة في الاستمارة، والكارب أصلاً تحت السقف فالسقف ما احتاجش يتطبق. الخطة تكمل وتتنشر بالعلامة دي من غير وقف.",
          },
          targeted_low_carb: LOW_CARB,
        },
      },
      client_profile: { conditions: ["insulin_resistance"] },
    });
    expect(card).not.toBeNull();
    expect(card.titleAr).toContain("مقاومة الإنسولين");
    expect(card.hasInsulinResistance).toBe(true);
    expect(card.hasPcos).toBe(false);
  });

  it("no condition, no card", () => {
    expect(pcosProtocolCard({ nutrition_program: { targets: { clinical_guardrails: { has_pcos: false, pcos_carb_cap_applied: false }, targeted_low_carb: null } } })).toBeNull();
    expect(pcosProtocolCard({})).toBeNull();
    expect(pcosProtocolCard(null)).toBeNull();
  });

  it("the coach alerts carry the PCOS guidance from the draft shape", () => {
    const alerts = collectCoachAlerts({
      nutrition_program: { targets: { clinical_guardrails: UNDER_GUARDRAILS }, culinary_meals: [] },
    });
    expect(alerts.some((a) => a.includes("تكيس المبايض"))).toBe(true);
  });
});
