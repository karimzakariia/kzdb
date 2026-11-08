import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { completeIntake, ASSESSMENT_CONTEXT } from "./fixtures/complete-intake.js";

const evaluationContext = Object.freeze({
  system_time: new Date(ASSESSMENT_CONTEXT.assessmentDate).toISOString(),
  assessmentDate: ASSESSMENT_CONTEXT.assessmentDate,
});
const nutritionFoodCatalog = JSON.parse(
  fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"),
);

/**
 * B23-30: female fiber floor alignment — BEHAVIOR-NEUTRAL pin.
 *
 * src/master-engine-v2/build-master-engine-v2.js computed the female
 * fiber floor as 25 while the biomarker default (biomarker-engine.js)
 * sets min_fiber_g = 28 unconditionally (35 on elevated HbA1c/glucose),
 * so the served value was already max(25, 28) = 28: the 25 was an
 * unreachable dead floor. B23-30 aligns the literal to 28 with a comment
 * citing the biomarker default. No served number and no client outcome
 * changes — these tests pin the served values before and after, and they
 * PASS on the base too, by design.
 */
function buildProgram(sex) {
  const intake = JSON.parse(JSON.stringify(completeIntake()));
  intake.personal = { ...intake.personal, sex };
  return buildMasterEngineV2({ intake, evaluationContext, nutritionFoodCatalog, options: {} });
}

test("B23-30: a female client's served fiber is 28 g (the biomarker default, not the old dead floor of 25)", () => {
  const program = buildProgram("FEMALE");
  assert.equal(program.nutrition_program.targets.fiber_g, 28);
});

test("B23-30: a male client's served fiber is 35 g (unchanged)", () => {
  const program = buildProgram("MALE");
  assert.equal(program.nutrition_program.targets.fiber_g, 35);
});
