import { describe, it, expect } from "vitest";
import { getExerciseDisplayNames } from "../frontend/src/utils/exerciseTranslator.js";
import { resolveExerciseVideoUrl } from "../frontend/src/utils/pdfPlanResolvers.js";

// B32-P10: the Batch 27 re-test found "MACHINE CHEST PRESS MACHINE CHEST
// PRESS" in the plan PDF — the stored exercise carried the English code
// title in ALL THREE name fields, and the display layer copied the English
// name into the Arabic line. The Arabic line must be real Arabic, never a
// repeat of the English name.

describe("B32-P10 getExerciseDisplayNames — no doubled names", () => {
  it("a stored bogus exercise (English title in all name fields) resolves to real bilingual names", () => {
    const stored = {
      code: "MACHINE_CHEST_PRESS",
      name: "MACHINE CHEST PRESS",
      name_ar: "MACHINE CHEST PRESS",
      name_en: "MACHINE CHEST PRESS",
    };
    const names = getExerciseDisplayNames(stored);
    expect(names.nameEn).toBe("Machine Chest Press");
    expect(names.nameAr).toBe("جهاز دفع صدر مسنود");
    expect(names.nameEn).not.toBe(names.nameAr);
  });

  it("an exercise with no Arabic anywhere does not copy the English name into the Arabic line", () => {
    const names = getExerciseDisplayNames({
      code: "SOME_NEW_CODE",
      name: "Some New Code",
      name_en: "Some New Code",
    });
    expect(names.nameEn).toBe("Some New Code");
    expect(names.nameAr).toBe("");
    expect(names.nameEn).not.toBe(names.nameAr);
  });

  it("a normal bilingual exercise is unchanged", () => {
    const names = getExerciseDisplayNames({
      code: "BARBELL_BACK_SQUAT",
      name: "سكوات بالبار الخلفي للرجلين",
      name_ar: "سكوات بالبار الخلفي للرجلين",
      name_en: "Barbell Back Squat",
    });
    expect(names.nameEn).toBe("Barbell Back Squat");
    expect(names.nameAr).toBe("سكوات بالبار الخلفي للرجلين");
  });

  it("a code-only exercise resolves from the dictionary", () => {
    const names = getExerciseDisplayNames({ code: "LAT_PULLDOWN" });
    expect(names.nameEn).toBe("Lat Pulldown");
    expect(names.nameAr).toBe("سحب عالي للظهر قبضة واسعة");
  });

  it("an exercise whose stored Arabic is real Arabic keeps it (no dictionary override)", () => {
    const names = getExerciseDisplayNames({
      code: "MACHINE_CHEST_PRESS",
      name: "دفع صدر على الجهاز",
      name_ar: "دفع صدر على الجهاز",
      name_en: "Machine Chest Press",
    });
    expect(names.nameAr).toBe("دفع صدر على الجهاز");
  });
});

describe("B32-P10 resolveExerciseVideoUrl — PDF video links", () => {
  it("passes a stored video_url through", () => {
    expect(
      resolveExerciseVideoUrl({ video_url: "https://www.youtube.com/watch?v=sqNwDkUU_Ps" })
    ).toBe("https://www.youtube.com/watch?v=sqNwDkUU_Ps");
  });

  it("builds the watch URL from a stored video_id", () => {
    expect(resolveExerciseVideoUrl({ video_id: "sqNwDkUU_Ps" })).toBe(
      "https://www.youtube.com/watch?v=sqNwDkUU_Ps"
    );
  });

  it("returns empty when the exercise has no video at all (never invents one)", () => {
    expect(resolveExerciseVideoUrl({ code: "LAT_PULLDOWN" })).toBe("");
    expect(resolveExerciseVideoUrl(null)).toBe("");
  });
});
