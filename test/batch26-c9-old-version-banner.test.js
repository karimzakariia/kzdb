import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptProgramToInteractiveMeals } from "../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MEALS_TAB = fs.readFileSync(
  path.join(ROOT, "frontend/src/pages/ClientInteractiveApp/components/MealsTab.jsx"),
  "utf8"
);

// B26-C9: the re-test found the old-version banner still live, word for
// word, on the client's APPROVED plan — "بعض الوجبات معروضة من النسخة
// القديمة للوجبات". Root cause: the banner fires on `source === 'legacy'`,
// a storage-format label, not a version comparison. The tab only ever shows
// the ACTIVE program (the hook gates on APPROVED/PUBLISHED and the server
// serves the active program row), so the displayed meals ARE the current
// approved plan's meals — in either stored shape. A plan stored in the
// legacy `nutrition.meals` shape (like the live trial plan) is still the
// one approved plan; there is no newer approved plan it could differ from,
// so the warning is false in every case it can fire. The banner goes; the
// legacy fallback branch itself stays (pre-fix plans must still display).

const LEGACY_MEALS = [
  {
    id: "m1",
    title: "وجبة الإفطار",
    items: [
      { name: "بيض", code: "EGG", amount: 100, p: 13, c: 1, f: 11, cal: 155 },
      { name: "خبز", code: "BREAD", amount: 60, p: 5, c: 30, f: 1, cal: 150 },
    ],
  },
  {
    id: "m2",
    title: "وجبة الغداء",
    items: [
      { name: "دجاج", code: "CHICKEN", amount: 150, p: 35, c: 0, f: 5, cal: 180 },
    ],
  },
];

const CULINARY_MEALS = [
  {
    meal_number: 1,
    recipe_title_ar: "فطار",
    items: [
      { food_code: "EGG", name_ar: "بيض", portion_g: 100, protein_g: 13, carb_g: 1, fat_g: 11, calories_kcal: 155 },
    ],
  },
];

test("B26-C9: the approved-plan tab shows no old-version warning at all", () => {
  assert.ok(
    !MEALS_TAB.includes("النسخة القديمة للوجبات"),
    "the old-version banner text must be gone from the approved-plan tab"
  );
  assert.ok(
    !MEALS_TAB.includes("source === 'legacy'"),
    "no banner may be conditioned on the legacy format label"
  );
});

test("B26-C9: a legacy-format approved program serves its meals with no legacy marker", () => {
  const adapted = adaptProgramToInteractiveMeals({ nutrition: { meals: LEGACY_MEALS } });
  assert.equal(adapted.length, 2, "the legacy fallback still serves the plan's meals");
  assert.equal(adapted[0].id, "m1");
  assert.equal(adapted[1].id, "m2");
  for (const meal of adapted) {
    assert.equal(meal.source, undefined, "no meal carries a legacy marker the tab could warn on");
  }
});

test("B26-C9: a culinary-format approved program serves its meals with no legacy marker", () => {
  const adapted = adaptProgramToInteractiveMeals({
    nutrition_program: { culinary_meals: CULINARY_MEALS },
    nutrition: { meals: LEGACY_MEALS },
  });
  assert.equal(adapted.length, 1, "the culinary branch wins when the plate exists");
  assert.equal(adapted[0].source, undefined);
  assert.equal(adapted[0].items[0].name, "بيض");
});

test("B26-C9: removing the marker drops no data — legacy items keep their numbers", () => {
  const adapted = adaptProgramToInteractiveMeals({ nutrition: { meals: LEGACY_MEALS } });
  assert.equal(adapted[0].items.length, 2);
  assert.equal(adapted[0].items[0].p, 13);
  assert.equal(adapted[0].items[0].amount, 100);
  assert.equal(adapted[1].items[0].name, "دجاج");
  assert.equal(adapted[1].items[0].cal, 180);
});

test("B26-C9: a program with neither shape still serves nothing (branch kept, not deleted)", () => {
  assert.deepEqual(adaptProgramToInteractiveMeals(null), []);
  assert.deepEqual(adaptProgramToInteractiveMeals({}), []);
  assert.deepEqual(adaptProgramToInteractiveMeals({ nutrition: { meals: [] } }), []);
});
