import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveIntakeIdentity } from "../frontend/src/utils/intakeIdentity.js";
import { reconcilePlanConsistencyOnSave } from "../src/api/controllers/program.controller.js";
import "./db-teardown.js";

/**
 * Pre-launch round 2, items 5 and 6 (live retest 2026-12-23).
 *
 * Item 5: opening /intake/form with NO code in the URL, in a browser
 * where client 1018 had filled the form before, showed "#1018", the
 * test client's phone and a restored-draft banner. The blank public
 * form must open clean: identity and draft restore come from the URL
 * code only, never from stored browser keys.
 *
 * Item 6: client 1018's stored plan still had a chicken dinner title
 * over fish and a 205 g carb note over 177 g of meals. Generation was
 * fixed in round 1; a stored plan must also be repaired when it is
 * saved / edited / regenerated, not only when built from scratch.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// --- Item 5: identity comes from the URL only ------------------------------

test("round2-5: no code in the URL means a blank identity, whatever storage holds", () => {
  assert.deepEqual(resolveIntakeIdentity(""), { code: "", phone: "" });
  assert.deepEqual(resolveIntakeIdentity("?phone=01099009901"), { code: "", phone: "" });
});

test("round2-5: the URL code+phone pair is the identity, verbatim", () => {
  assert.deepEqual(
    resolveIntakeIdentity("?code=1018&phone=01099009901"),
    { code: "1018", phone: "01099009901" },
  );
  assert.deepEqual(resolveIntakeIdentity("?code=%231018"), { code: "1018", phone: "" });
});

test("round2-5: the form never adopts a stored identity or draft without a URL code", () => {
  const src = fs.readFileSync(path.join(ROOT, "frontend/src/pages/FullIntakeForm.jsx"), "utf8");
  // Identity resolution goes through the URL-only helper.
  assert.match(src, /resolveIntakeIdentity\(location\.search\)/);
  // No stored-key fallback for the form identity.
  assert.doesNotMatch(src, /getItem\('z_client_code'\)/);
  assert.doesNotMatch(src, /getItem\('kz_client_code'\)/);
  assert.doesNotMatch(src, /getItem\('z_client_phone'\)/);
  assert.doesNotMatch(src, /getItem\('kz_client_phone'\)/);
  // Auto-save keys off the URL identity, not a stored session identity,
  // so a blank form can never write into a previous client's draft.
  assert.doesNotMatch(src, /sessionStorage\.getItem\('z_client_code'\)/);
});

// --- Item 6: a stored 1018-like plan is repaired on save -------------------

function stored1018Plan() {
  const item = (food_code, name_ar, carb_g, protein_g = 30) => ({
    food_code, name_ar, category: "PROTEIN", portion_g: 150,
    protein_g, carb_g, fat_g: 5, calories_kcal: 250,
  });
  return {
    nutrition_program: {
      targets: {
        carb_g: 177,
        targeted_low_carb: {
          net_carbs_target_g: 177,
          carb_timing_ar: "205 جم كاربوهيدرات يومياً من مصادر بطيئة الامتصاص، والجزء الأكبر منها في الوجبة قبل التمرين وبعده.",
        },
      },
      culinary_meals: [
        {
          meal_number: 1, meal_name_ar: "وجبة الإفطار",
          recipe_title_ar: "وجبة الإفطار (بيض مسلوق)",
          items: [item("EGG_WHOLE_HARD_BOILED", "بيض مسلوق", 77, 18)],
        },
        {
          meal_number: 4, meal_name_ar: "وجبة العشاء",
          recipe_title_ar: "وجبة العشاء (صدور دجاج مشوية مع أرز)",
          items: [
            item("TILAPIA_FISH", "سمك بلطي مشوي", 0, 40),
            { food_code: "RICE", name_ar: "أرز", category: "CARBS", portion_g: 200, protein_g: 5, carb_g: 100, fat_g: 1, calories_kcal: 260 },
          ],
        },
      ],
    },
    nutrition: {
      meals: [
        { name: "وجبة الإفطار (بيض مسلوق)", items: [{ code: "EGG_WHOLE_HARD_BOILED", name: "بيض مسلوق", c: 77 }] },
        {
          name: "وجبة العشاء (صدور دجاج مشوية مع أرز)",
          items: [
            { code: "TILAPIA_FISH", name: "سمك بلطي مشوي", c: 0 },
            { code: "RICE", name: "أرز", c: 100 },
          ],
        },
      ],
    },
  };
}

test("round2-6: saving a stored plan re-titles the dinner to the served fish", () => {
  const plan = reconcilePlanConsistencyOnSave(stored1018Plan());
  const dinner = plan.nutrition_program.culinary_meals[1];
  assert.doesNotMatch(dinner.recipe_title_ar, /دجاج|فراخ/);
  assert.match(dinner.recipe_title_ar, /بلطي|سمك/);
  assert.doesNotMatch(plan.nutrition.meals[1].name, /دجاج|فراخ/);
});

test("round2-6: saving a stored plan rewrites the carb note to the meals' actual total", () => {
  const plan = reconcilePlanConsistencyOnSave(stored1018Plan());
  const note = plan.nutrition_program.targets.targeted_low_carb.carb_timing_ar;
  assert.match(note, /^177 جم كاربوهيدرات/);
});

test("round2-6: an already-consistent plan is left byte-for-byte alone", () => {
  const plan = stored1018Plan();
  plan.nutrition_program.culinary_meals[1].recipe_title_ar = "وجبة العشاء (سمك بلطي مشوي مع أرز)";
  plan.nutrition.meals[1].name = "وجبة العشاء (سمك بلطي مشوي مع أرز)";
  plan.nutrition_program.targets.targeted_low_carb.carb_timing_ar =
    "177 جم كاربوهيدرات يومياً من مصادر بطيئة الامتصاص، والجزء الأكبر منها في الوجبة قبل التمرين وبعده.";
  const before = JSON.stringify(plan);
  reconcilePlanConsistencyOnSave(plan);
  assert.equal(JSON.stringify(plan), before);
});

test("round2-6: the program save path runs the consistency reconcile", () => {
  const src = fs.readFileSync(path.join(ROOT, "src/api/controllers/program.controller.js"), "utf8");
  const calls = src.match(/reconcilePlanConsistencyOnSave\(program_data\)/g) || [];
  assert.ok(calls.length >= 2, `create and update saves both reconcile, found ${calls.length} call(s)`);
});
