import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { buildAllergenContext, FOOD_SWAP_DATABASE } from "../src/nutrition-meal-context-v2/index.js";

/**
 * B34-H — gout and favism protection must hold on the ADAPTED path.
 *
 * The meal builder filters high-purine foods for gout clients and
 * legumes/fava for favism (G6PD) clients, keyed on exclusion tokens.
 * Those tokens came only from the RAW form answers; the canonical
 * contract had no GOUT / FAVISM_G6PD condition code, so the adapter
 * dropped both conditions and every published path (which feeds the
 * engine the adapted intake) served a gout client high-purine proteins
 * (probe: camel meat; the 10-client simulation also flagged tuna,
 * turkey, four fish and beef). The raw path worked, which is why the
 * form-linkage test — it feeds the engine raw answers — stayed green
 * while production was unprotected. GOUT and FAVISM_G6PD are canonical
 * condition codes now (the B23-03/04 pattern used for arthritis and
 * celiac), so the conditions survive adaptation and the filters fire.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "data/catalogs/core-global-food-batch-v1.json"), "utf8"));
const CTX = Object.freeze({ system_time: "2026-09-01T08:00:00.000Z", assessmentDate: "2026-09-01" });

const formAnswers = (selected, extraMedical = {}) => ({
  gender: "male", age: "38", height_cm: "175", weight_kg: "85",
  circumferences: { neck_cm: "40", waist_cm: "96", hips_cm: "104" },
  primary_goal: "fat_loss", neat_level: "moderate", occupation_type: "DESK_OFFICE",
  dangerous_symptoms: ["NONE"],
  medical_conditions: {
    has_conditions: selected.length > 0, selected,
    bariatric: { is_operated: false, meal_capacity_grams: "150_200", dumping_syndrome: false },
    diabetes: { type: "type2", uses_insulin: false, icr_ratio: "", hba1c: "" },
    favism_g6pd: false, renal_hepatic_issue: false, thyroid: "none", gi_issues: [],
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false },
    hypertension: false, gout: false, cholecystectomy: false, other_notes: "",
    ...extraMedical,
  },
  injuries_map: { has_injuries: false, selected_areas: [] },
  meal_structure: { meals_count: "3_meals", intermittent_fasting: "none" },
  sleep_schedule: { pattern: "regular_night", average_hours: "7_8", bedtime_hour: "23:00" },
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 4, experience_level: "intermediate", has_other_sports: false },
});

const buildAdapted = (answers) => {
  const canonical = adaptIntakePayloadToCanonicalEngine(structuredClone(answers));
  return {
    canonical,
    program: buildMasterEngineV2({ intake: canonical, evaluationContext: CTX, nutritionFoodCatalog: CATALOG, options: {} }),
  };
};

const servedCodes = (program) => (program.nutrition_program?.culinary_meals || [])
  .flatMap((m) => (m.items || []).flatMap((it) => [it.food_code || it.code, ...(it.swaps || []).map((s) => s.food_code || s.code || s.id)]))
  .filter(Boolean);

test("B34-H: a gout client's adapted (published) plan serves no high-purine food", () => {
  const answers = formAnswers(["gout"], { gout: true });
  const { canonical, program } = buildAdapted(answers);
  assert.deepEqual((canonical.medical.conditions || []).map((c) => c.conditionCode), ["GOUT"]);
  assert.equal(buildAllergenContext(canonical, canonical).isGout, true);
  const violations = servedCodes(program).filter((c) => FOOD_SWAP_DATABASE[c]?.is_gout_safe === false);
  assert.deepEqual(violations, []);
  assert.ok((program.nutrition_program?.culinary_meals || []).length >= 3, "the gout client still gets a full plan");
});

test("B34-H: a favism (G6PD) client's adapted (published) plan serves no legumes or fava", () => {
  const answers = formAnswers(["favism_g6pd"], { favism_g6pd: true });
  const { canonical, program } = buildAdapted(answers);
  assert.deepEqual((canonical.medical.conditions || []).map((c) => c.conditionCode), ["FAVISM_G6PD"]);
  assert.equal(buildAllergenContext(canonical, canonical).isFavism, true);
  const violations = servedCodes(program).filter((c) => /FAVA|FUL|BEAN|LENTIL|CHICKPEA|LEGUM/i.test(String(c)));
  assert.deepEqual(violations, []);
});

test("B34-H: a client without gout can still be served the filtered proteins (the filter is condition-scoped)", () => {
  const { canonical } = buildAdapted(formAnswers([]));
  assert.equal(buildAllergenContext(canonical, canonical).isGout, false);
  assert.equal(buildAllergenContext(canonical, canonical).isFavism, false);
});
