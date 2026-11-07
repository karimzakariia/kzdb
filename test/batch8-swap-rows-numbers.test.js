import test from "node:test";
import assert from "node:assert/strict";

import { getSwapCandidatesHandler } from "../src/api/controllers/program.controller.js";
import { liveSwapValueWithOil } from "../src/api/services/liveFoodSwapValue.js";
import { User, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * #34: a swap row shows name + amount only — no target protein/carbs/fat/calories —
 * so the client cannot compare a candidate against what it replaces. The numbers
 * come from the swap engine's own value (liveSwapValueWithOil, the same source the
 * executed swap reports in calculateSwapHandler), never recomputed in the
 * controller. A leaner swap's numbers include its olive oil, exactly like the
 * executed swap's, because the row is eaten that way (display_ar already says so).
 */
const CODE = "TEST_B8_SWAP_NUMBERS";
const PHONE = "01099000978"; // grep-verified unique repo-wide before use
const call = async (fn, req) => { const out = {}; await fn(req, { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } }); return out; };

// The base candidate list for salmon 150 g, pinned so a fix that reorders or
// re-portions the list fails loudly instead of silently changing what is offered.
const BASE_LIST = [
  { food_code: "CHICKEN_BREAST_COOKED", target_grams: 107, oil_addition_g: 15 },
  { food_code: "BEEF_TOP_SIRLOIN_LEAN", target_grams: 126, oil_addition_g: 10 },
  { food_code: "TILAPIA_COOKED", target_grams: 127, oil_addition_g: 15 },
  { food_code: "TUNA_CANNED_IN_WATER", target_grams: 171, oil_addition_g: 15 },
  { food_code: "HAMOUR_FISH", target_grams: 134, oil_addition_g: 15 },
  { food_code: "KANAAD_KINGFISH", target_grams: 128, oil_addition_g: 15 },
  { food_code: "BOURI_FISH", target_grams: 134, oil_addition_g: 12 },
  { food_code: "CAMEL_MEAT_LEAN", target_grams: 118, oil_addition_g: 15 },
];

test("swap candidates carry the target's protein, carbs, fat and calories", async (t) => {
  // Registered BEFORE setup: closes the pool even if User.create throws.
  t.after(() => sequelize.close().catch(() => {}));
  await User.destroy({ where: { client_code: CODE } }).catch(() => {});
  const client = await User.create({ client_code: CODE, phone_number: PHONE, full_name: "Swap numbers" });

  async function run(body) {
    const original = IntakeSubmission.findOne;
    IntakeSubmission.findOne = async () => null;
    try {
      return await call(getSwapCandidatesHandler, { user: { id: client.id }, body });
    } finally {
      IntakeSubmission.findOne = original;
    }
  }

  try {
    await t.test("every candidate row carries target p/c/f/cal", async () => {
      const out = await run({ food_code: "SALMON_FISH", source_grams: 150, meal_context: "LUNCH" });
      assert.equal(out.status, 200, JSON.stringify(out.body));
      assert.equal(out.body.candidates.length, BASE_LIST.length, JSON.stringify(out.body.candidates.map((c) => c.food_code)));
      for (const c of out.body.candidates) {
        assert.equal(typeof c.calories, "number", `${c.food_code}: calories missing`);
        assert.equal(typeof c.protein_g, "number", `${c.food_code}: protein_g missing`);
        assert.equal(typeof c.carbs_g, "number", `${c.food_code}: carbs_g missing`);
        assert.equal(typeof c.fat_g, "number", `${c.food_code}: fat_g missing`);
        assert.ok(c.calories > 0, `${c.food_code}: calories must be positive`);
        assert.ok(c.protein_g >= 0 && c.carbs_g >= 0 && c.fat_g >= 0, `${c.food_code}: macros must not be negative`);
      }
    });

    await t.test("the row numbers match the executed swap's numbers for the same food and grams", async () => {
      const out = await run({ food_code: "SALMON_FISH", source_grams: 150, meal_context: "LUNCH" });
      for (const c of out.body.candidates) {
        const value = liveSwapValueWithOil("SALMON_FISH", 150, c.food_code, c.target_grams);
        assert.ok(value, `${c.food_code}: the engine has no value for this candidate`);
        assert.equal(c.calories, Math.round(value.kcal), `${c.food_code}: calories`);
        assert.equal(c.protein_g, Math.round(value.protein * 10) / 10, `${c.food_code}: protein_g`);
        assert.equal(c.carbs_g, Math.round(value.carbs * 10) / 10, `${c.food_code}: carbs_g`);
        assert.equal(c.fat_g, Math.round(value.fat * 10) / 10, `${c.food_code}: fat_g`);
        assert.equal(c.oil_addition_g, value.oil, `${c.food_code}: oil_addition_g`);
      }
    });

    await t.test("the candidate list itself is unchanged (same foods, order, portions, oil)", async () => {
      const out = await run({ food_code: "SALMON_FISH", source_grams: 150, meal_context: "LUNCH" });
      assert.deepEqual(
        out.body.candidates.map((c) => ({ food_code: c.food_code, target_grams: c.target_grams, oil_addition_g: c.oil_addition_g })),
        BASE_LIST
      );
    });
  } finally {
    await client.destroy().catch(() => {});
  }
});
