import test from "node:test";
import assert from "node:assert/strict";

import {
  resolveExerciseMuscleName,
  resolveExerciseAlternative,
  resolveSplitLabel,
  resolveWeekRir,
  mealMacroCells,
} from "../frontend/src/utils/pdfPlanResolvers.js";

// Batch 26-B (P7 / C26, C27): the plan PDF lied about four exercises' target
// muscles, offered chest presses as substitutes for arm work, called a
// Bulgarian split squat its own substitute, labelled a full-body program
// "Push / Pull / Legs", showed week 4 as RIR 0-1 while the dashboard said
// RIR 1, and left every meal's numbers as "—".
//
// The exercises below are the exact shapes the PDF reads (editor-shaped
// rows: code + English + Arabic names), and each one reproduces its
// catalogue error through the old name-keyword order.

const BACK_SQUAT = { code: "BARBELL_BACK_SQUAT", name_en: "Barbell Back Squat", name_ar: "سكوات خلفي بالبار" };
const SUPPORTED_ROW = { code: "CHEST_SUPPORTED_ROW", name_en: "Chest-Supported Row", name_ar: "تجديف مسنود الصدر" };
const INCLINE_CURL = { code: "INCLINE_DUMBBELL_BICEPS_CURL", name_en: "Incline Dumbbell Biceps Curl", name_ar: "مرجحة بايسبس على بنش مائل" };
const OVERHEAD_TRICEPS = { code: "OVERHEAD_TRICEPS_EXTENSION", name_en: "Overhead Triceps Extension", name_ar: "مد ترايسبس فوق الرأس" };
const LEG_CURL = { code: "SEATED_LEG_CURL", name_en: "Seated Leg Curl Machine", name_ar: "ثني أرجل جالس خلفية" };
const BULGARIAN = { code: "BULGARIAN_SPLIT_SQUAT", name_en: "Bulgarian Split Squat", name_ar: "سكوات بلغاري منقسم" };

test("B26-B C27: the PDF's target muscle comes from the exercise code, not from a word in its name", () => {
  assert.equal(resolveExerciseMuscleName(BACK_SQUAT), "الأرجل الأمامية (الكوادس)", "a back squat trains legs, not the back");
  assert.equal(resolveExerciseMuscleName(SUPPORTED_ROW), "منتصف الظهر والمجنص", "a chest-supported row trains the back, not the chest");
  assert.equal(resolveExerciseMuscleName(INCLINE_CURL), "عضلة البايسبس", "an incline curl trains biceps, not the upper chest");
  assert.equal(resolveExerciseMuscleName(OVERHEAD_TRICEPS), "عضلة الترايسبس", "an overhead extension trains triceps, not the shoulders");
  assert.equal(resolveExerciseMuscleName(LEG_CURL), "عضلات الفخذ الخلفية");
  assert.equal(resolveExerciseMuscleName(BULGARIAN), "الأرجل الأمامية والمؤخرة");
  // Cases that were already right stay right.
  assert.equal(resolveExerciseMuscleName({ code: "MACHINE_CHEST_PRESS", name_en: "Machine Chest Press", name_ar: "ضغط صدر بالجهاز" }), "عضلات الصدر");
  assert.equal(resolveExerciseMuscleName({ code: "LAT_PULLDOWN", name_en: "Lat Pulldown", name_ar: "سحب عالي" }), "الظهر العريض (اللاتس)");
  assert.equal(resolveExerciseMuscleName({ code: "MACHINE_LATERAL_RAISE", name_en: "Machine Lateral Raise", name_ar: "رفرفة جانبية بالجهاز" }), "الكتف الجانبي");
  // An exercise with no code at all still falls back to the name heuristics.
  assert.equal(resolveExerciseMuscleName({ name_en: "Standing Calf Raise", name_ar: "رفع سمانة واقف" }), "عضلات السمانة");
});

test("B26-B C27: a substitute is never the exercise itself, and never a chest press for arm or leg work", () => {
  const squatAlt = resolveExerciseAlternative(BACK_SQUAT);
  assert.doesNotMatch(squatAlt, /فيس بول/, "a squat is not substituted by a face pull");
  assert.match(squatAlt, /هاك سكوات|بلغاري/);

  const curlAlt = resolveExerciseAlternative(LEG_CURL);
  assert.doesNotMatch(curlAlt, /فيس بول/, "a leg curl is not substituted by a face pull");
  assert.match(curlAlt, /ثني أرجل|ديدليفت روماني/);

  const bicepsAlt = resolveExerciseAlternative(INCLINE_CURL);
  assert.doesNotMatch(bicepsAlt, /ضغط.*صدر|بنش برس/, "a biceps curl is not substituted by a chest press");
  assert.match(bicepsAlt, /^مرجحة بايسبس/, "the substitute is a curl, not a press");

  const tricepsAlt = resolveExerciseAlternative(OVERHEAD_TRICEPS);
  assert.doesNotMatch(tricepsAlt, /كتف/, "a triceps extension is not substituted by a shoulder press");
  assert.match(tricepsAlt, /ترايسبس/);

  const bulgarianAlt = resolveExerciseAlternative(BULGARIAN);
  assert.doesNotMatch(bulgarianAlt, /بلغاري/, "a Bulgarian split squat cannot be its own substitute");
  assert.match(bulgarianAlt, /هاك سكوات|ليج برس/);

  // A chest press keeps a chest substitute — a dumbbell press, never the
  // same machine again (the old text named it twice in the PDF).
  const pressAlt = resolveExerciseAlternative({ code: "MACHINE_CHEST_PRESS", name_en: "Machine Chest Press", name_ar: "ضغط صدر بالجهاز" });
  assert.match(pressAlt, /دمبلز/);
  assert.doesNotMatch(pressAlt, /جهاز الصدر|Chest Press/, "a machine is never its own substitute");
});

test("B26-B C27: the program label comes from the split code, never a hardcoded PPL", () => {
  assert.equal(resolveSplitLabel("FULL_BODY"), "كامل الجسم");
  assert.equal(resolveSplitLabel("PPL"), "دفع / سحب / أرجل");
  assert.equal(resolveSplitLabel("PUSH_PULL_LEGS"), "دفع / سحب / أرجل");
  assert.equal(resolveSplitLabel("BRO"), "عضلات منفصلة");
  assert.equal(resolveSplitLabel("UPPER_LOWER"), "علوي / سفلي");
  assert.equal(resolveSplitLabel(null), "علوي / سفلي");
});

test("B26-B C27: the RIR matrix reads the plan's weeks, so week 4 matches the dashboard", () => {
  const weeks = [
    { week_number: 1, target_rir: 3 },
    { week_number: 2, target_rir: 2 },
    { week_number: 3, target_rir: 1 },
    { week_number: 4, target_rir: 1 },
    { week_number: 5, target_rir: 3 },
  ];
  assert.equal(resolveWeekRir(weeks, 1), "RIR 3");
  assert.equal(resolveWeekRir(weeks, 2), "RIR 2");
  assert.equal(resolveWeekRir(weeks, 3), "RIR 1");
  assert.equal(resolveWeekRir(weeks, 4), "RIR 1", "week 4 is RIR 1 on the dashboard, not 0 - 1");
  assert.equal(resolveWeekRir(weeks, 5), "RIR 3");
  // A plan with no weeks keeps the old hardcoded matrix (no invented RIR).
  assert.equal(resolveWeekRir(null, 4), "RIR 0 - 1");
  assert.equal(resolveWeekRir([], 1), "RIR 3");
});

test("B26-B C26: a meal's numbers come from its items when the meal stores none", () => {
  const meal = {
    meal_number: 1,
    meal_name_ar: "الفطار",
    items: [
      { name_ar: "بيض", protein_g: 12, carb_g: 1, fat_g: 10, calories_kcal: 140 },
      { name_ar: "خبز توست", protein_g: 4, carb_g: 24, fat_g: 1, calories_kcal: 120 },
      { name_ar: "جبنة قريش", p: 14, c: 3, f: 1, cal: 77 },
    ],
  };
  const cells = mealMacroCells(meal);
  assert.equal(cells.protein_g, 30);
  assert.equal(cells.carbs_g, 28);
  assert.equal(cells.fat_g, 12);
  assert.equal(cells.energy_kcal, 337);
  // Stored meal-level values win over the item sum.
  const stored = mealMacroCells({ ...meal, protein_g: 31, carbs_g: 29, fat_g: 13, meal_energy_kcal: 340 });
  assert.deepEqual(
    { protein_g: stored.protein_g, carbs_g: stored.carbs_g, fat_g: stored.fat_g, energy_kcal: stored.energy_kcal },
    { protein_g: 31, carbs_g: 29, fat_g: 13, energy_kcal: 340 }
  );
  // A meal with no items and no stored values reports nothing, never a fake number.
  const empty = mealMacroCells({ meal_number: 2, meal_name_ar: "وجبة فارغة", items: [] });
  assert.deepEqual(empty, { protein_g: null, carbs_g: null, fat_g: null, energy_kcal: null });
});
