import test from "node:test";
import assert from "node:assert/strict";
import { syncCoachEditorEditsIntoProgram } from "../src/api/controllers/program.controller.js";

const canonical = () => ({
  exercise_code: "GOBLET_SQUAT", sets: 3, target_sets: 3, reps: "8 - 10", target_reps: "8 - 10",
  prescription: { sets: 3, target_min: 8, target_max: 10, target_rir: 2 },
});
const save = (row) => syncCoachEditorEditsIntoProgram({
  training: { weeks: [{ week_number: 1, sessions: [{ exercises: [{ code: "GOBLET_SQUAT", ...row }] }] }] },
  training_program: { weeks: [{ week_number: 1, sessions: [{ exercises: [canonical()] }] }] },
}).training_program.weeks[0].sessions[0].exercises[0];

test("a dose field sent empty is cleared for the client", () => {
  const reps = save({ sets: 3, reps: "" });
  assert.equal(reps.reps, undefined);
  assert.equal(reps.target_reps, undefined);
  assert.equal(reps.prescription.target_min, undefined);
  assert.equal(reps.prescription.sets, 3);
  const sets = save({ sets: null, reps: "8 - 10" });
  assert.equal(sets.sets, undefined);
  assert.equal(sets.target_sets, undefined);
  assert.equal(sets.prescription.sets, undefined);
});

test("an absent dose field keeps the stored one", () => {
  const row = save({ rir: 1 });
  assert.equal(row.reps, "8 - 10");
  assert.equal(row.prescription.sets, 3);
});
