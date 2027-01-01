/**
 * Golden plan matrix: the plans of the fixed clients in fixtures/golden-clients.js, reduced to a
 * compact fingerprint and compared with fixtures/golden-plans.json. A change that moves the plan of
 * any of them fails here with the changed paths. An intended change is accepted with
 * UPDATE_GOLDEN=1 and a review of the JSON diff.
 *
 * The safety invariants do not read the snapshot, so updating it cannot make a wrong plan pass.
 * No database. The clock is frozen, so ages and dates do not move the plans.
 */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";

import { buildMasterEngineV2 } from "../src/master-engine-v2/index.js";
import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { toEngineInput } from "../src/intake-decision-engine/adapters/engine-input.js";
import { assessServiceScope } from "../src/api/services/serviceScope.js";
import { buildAllergenContext } from "../src/nutrition-meal-context-v2/index.js";
import { excludedAllergenCodes, plateAllergyViolations } from "../src/nutrition-plate-flags/derive-plate-flags.js";
import { evaluateFinalTrainingWeeks } from "../src/training-engine-v2/build-training-mesocycle.js";
import {
  INCLINE_DECLINE_PRESSES, OVERHEAD_PRESSES, SHOULDER_UNSAFE_ELBOW_EXTENSION,
  isKneeRuleForbidden, loadsPainfulJoint, painJoints,
} from "../src/execution-engines/joint-safety.js";
import { GOLDEN_CLIENTS, GOLDEN_NOW } from "./fixtures/golden-clients.js";

mock.timers.enable({ apis: ["Date"], now: Date.parse(GOLDEN_NOW) });

const GOLDEN_FILE = new URL("./fixtures/golden-plans.json", import.meta.url);
const catalog = JSON.parse(fs.readFileSync(new URL("../data/catalogs/core-global-food-batch-v1.json", import.meta.url), "utf8"));

// ---------- build, the way the API does: adapt, then hand the engine the adapted intake ----------
function build(client, { confirmed = false } = {}) {
  const form = structuredClone(client.form);
  const canonical = adaptIntakePayloadToCanonicalEngine(form);
  const program = buildMasterEngineV2({
    intake: toEngineInput(canonical, form, "EG"),
    evaluationContext: {
      system_time: GOLDEN_NOW,
      assessmentDate: GOLDEN_NOW.slice(0, 10),
      ...(confirmed ? { medical_review_confirmed: true } : {}),
    },
    nutritionFoodCatalog: catalog,
    options: {},
  });
  return { canonical, program: JSON.parse(JSON.stringify(program)) };
}

const buildClient = (client) => ({
  ...build(client),
  confirmed: client.coachConfirms ? build(client, { confirmed: true }) : null,
});

const built = new Map();
function builtClient(client) {
  if (!built.has(client.id)) built.set(client.id, buildClient(client));
  return built.get(client.id);
}

// ---------- fingerprint ----------
const hash = (lines) => crypto.createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 12);
const sorted = (values) => [...new Set([...(values || [])].filter(Boolean))].sort();
const round = (n) => (Number.isFinite(Number(n)) && n !== null ? Math.round(Number(n)) : n ?? null);

const exerciseLine = (e) => (e.held_for_review
  ? `${e.exercise_code} held:${e.held_reason}`
  : `${e.exercise_code} ${e.sets}x${e.reps}`);

function planFingerprint({ canonical, program }, form) {
  const decision = program.intake_decision;
  const nutrition = program.nutrition_program;
  const training = program.training_program;
  const cardio = program.cardio_program;
  const targets = nutrition.macro_targets;
  const meals = nutrition.culinary_meals || [];
  const swaps = meals.flatMap((m) => m.items.flatMap((i) => (i.swaps || []).map((s) => `${m.meal_number}:${i.food_code}>${s.food_code}:${round(s.equivalent_grams)}`)));
  const weeks = training.weeks || [];
  const weekLines = weeks.slice(1).flatMap((w) => w.sessions.flatMap((s) => s.exercises.map((e) => `${w.week_number} ${s.session_code} ${exerciseLine(e)}`)));
  const guardrails = nutrition.targets?.clinical_guardrails || {};

  return {
    plan_status: decision.plan_status,
    reasons: sorted(decision.decision_reasons.map((r) => r.code)),
    review_flags: sorted(decision.review_flags.map((f) => f.code)),
    withheld: nutrition.status === "WITHHELD" || training.status === "WITHHELD",
    targets: targets
      ? { kcal: targets.calories_kcal, protein_g: targets.protein_g, carbs_g: targets.carbohydrate_g, fat_g: targets.fat_g }
      : null,
    culinary_preflight: nutrition.culinary_preflight?.status ?? null,
    meals: meals.map((m) => ({
      meal: m.meal_number,
      kcal: round(m.actual_macros?.calories_kcal),
      items: m.items.map((i) => `${i.food_code} ${round(i.portion_g)}g`),
    })),
    swaps: { count: swaps.length, hash: hash([...swaps].sort()) },
    training: {
      split: training.split_code ?? null,
      rest_days: training.rest_days ?? null,
      weeks: weeks.map((w) => `${w.week_number} ${w.phase}`),
      deload_weeks: weeks.filter((w) => w.phase === "DELOAD").map((w) => w.week_number),
      preflight: training.final_preflight?.status ?? null,
      week1: (weeks[0]?.sessions || []).map((s) => ({
        session: `${s.session_code} ${s.scheduled_day}`,
        exercises: s.exercises.map(exerciseLine),
      })),
      later_weeks_hash: hash(weekLines),
    },
    cardio: {
      strategy: cardio.plan_specification?.strategy ?? null,
      sessions: (cardio.prescription?.sessions || []).map((s) => `${s.modality ?? s.type ?? s.session_type} ${s.duration_minutes ?? s.minutes}min`),
      daily_steps: cardio.prescription?.daily_step_target ?? null,
      preflight: cardio.final_preflight?.status ?? null,
    },
    safety: {
      allergens_excluded: sorted(excludedAllergenCodes(buildAllergenContext(canonical, form))),
      conditions: sorted(program.client_profile.conditions),
      injuries: sorted(program.client_profile.injuries),
      guardrails: sorted(Object.keys(guardrails).filter((k) => guardrails[k] === true)),
      hypoglycemia_guard: program.hypoglycemia_guard?.active === true,
      supplements_withheld: sorted((program.supplement_safety?.withheld_supplements || []).map((s) => s.code || s.id || s.name)),
    },
  };
}

function fingerprint(client, result) {
  const plan = planFingerprint(result, client.form);
  return result.confirmed
    ? { ...plan, after_coach_confirmation: planFingerprint(result.confirmed, client.form) }
    : plan;
}

// ---------- snapshot file: one meal or session per line ----------
function toJson(value, indent = "") {
  const inline = JSON.stringify(value);
  if (value === null || typeof value !== "object") return inline;
  const flat = Object.values(value).every((v) => v === null || typeof v !== "object"
    || (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object")));
  if (flat && (Array.isArray(value) ? inline.length <= 120 : Object.keys(value).length <= 4)) return inline;
  const inner = `${indent}  `;
  const lines = Array.isArray(value)
    ? value.map((v) => `${inner}${toJson(v, inner)}`)
    : Object.entries(value).map(([k, v]) => `${inner}${JSON.stringify(k)}: ${toJson(v, inner)}`);
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return lines.length ? `${open}\n${lines.join(",\n")}\n${indent}${close}` : `${open}${close}`;
}

function changedPaths(before, after, path = "", out = []) {
  const isObject = (v) => v !== null && typeof v === "object";
  if (isObject(before) && isObject(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      changedPaths(before[key], after[key], path ? `${path}.${key}` : key, out);
    }
  } else if (before !== after) {
    const show = (v) => (v === undefined ? "(none)" : JSON.stringify(v));
    out.push(`${path}: ${show(before)} -> ${show(after)}`);
  }
  return out;
}

const updating = Boolean(process.env.UPDATE_GOLDEN);
if (updating) {
  if (process.env.CI) throw new Error("UPDATE_GOLDEN is refused in CI: update the golden plans locally and commit the reviewed diff.");
  const all = Object.fromEntries(GOLDEN_CLIENTS.map((c) => [c.id, fingerprint(c, builtClient(c))]));
  fs.writeFileSync(GOLDEN_FILE, `${toJson(all)}\n`);
}
const golden = JSON.parse(fs.readFileSync(GOLDEN_FILE, "utf8"));

test("the fixture and the golden file hold the same clients", () => {
  assert.deepEqual(Object.keys(golden).sort(), GOLDEN_CLIENTS.map((c) => c.id).sort());
});

for (const client of GOLDEN_CLIENTS) {
  test(`golden plan: ${client.id}`, () => {
    const now = fingerprint(client, builtClient(client));
    assert.deepEqual(now, fingerprint(client, buildClient(client)), "two builds of the same intake differ");
    const changes = changedPaths(golden[client.id], now);
    if (changes.length > 0) {
      assert.fail(`${client.id}: the plan changed in ${changes.length} place(s)\n${changes.join("\n")}\nIf intended: run this file with UPDATE_GOLDEN=1, then review the diff of test/fixtures/golden-plans.json.`);
    }
  });
}

// ---------- invariants (never read from the snapshot) ----------
// What each allergy tick of the form must keep off the plate, stated here so a lost exclusion in the
// engine cannot also remove the check.
const TICK_ALLERGENS = {
  eggs: ["EGG"], milk_allergy: ["DAIRY"], lactose_intolerance: ["DAIRY"], gluten_celiac: ["GLUTEN"],
  peanuts_tree_nuts: ["NUTS"], fish_shellfish: ["FISH"], soy: ["SOY"], sesame_seeds: ["SESAME"],
  favism_g6pd: ["FAVA", "LEGUME"],
};
// Equipment each training setting does not have (band variants keep the gym movement's name).
const NOT_OWNED = {
  machines_only: /^(?!BAND_).*(DUMBBELL|BARBELL|GOBLET)/,
  home_gym: /^(?!BAND_).*(BARBELL|CABLE|MACHINE|SMITH|LAT_PULLDOWN)/,
  minimal_equipment: /^(?!BAND_).*(BARBELL|CABLE|MACHINE|SMITH|LAT_PULLDOWN)/,
  calisthenics_bands: /^(?!BAND_).*(DUMBBELL|BARBELL|CABLE|MACHINE|SMITH|LAT_PULLDOWN|GOBLET)/,
  home_bodyweight: /DUMBBELL|BARBELL|CABLE|MACHINE|SMITH|LAT_PULLDOWN|GOBLET|BAND_/,
};
const positive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;

function jointBreach(code, joint, pain) {
  if (joint === "KNEE") {
    // Owner's rule, restated: no leg press or Nordic curl; leg extension only at a known pain of 6 or less.
    if (/LEG_PRESS|NORDIC/.test(code) || (/LEG_EXT/.test(code) && !(pain !== null && pain <= 6))) return true;
    return isKneeRuleForbidden(code, pain) || (!/LEG_EXT/.test(code) && loadsPainfulJoint(code, joint));
  }
  // The shoulder set of loadsPainfulJoint is the coach's review list for pain of 7 or more; below
  // that the generator keeps push-ups, lateral raises and dumbbell pressing on purpose.
  if (joint === "SHOULDER" && pain !== null && pain < 7) {
    return INCLINE_DECLINE_PRESSES.has(code) || OVERHEAD_PRESSES.has(code) || SHOULDER_UNSAFE_ELBOW_EXTENSION.has(code)
      || code === "BARBELL_BENCH_PRESS" || code === "BARBELL_FLAT_BENCH_PRESS";
  }
  return loadsPainfulJoint(code, joint);
}

function planProblems(client, { canonical, program }) {
  const problems = [];
  const { form } = client;
  const nutrition = program.nutrition_program;
  const training = program.training_program;
  const held = program.intake_decision.plan_status === "MEDICAL_REVIEW_REQUIRED" || program.intake_decision.plan_status === "BLOCKED";

  if (held) {
    if ((nutrition.culinary_meals || []).length > 0) problems.push("a held plan carries meals");
    if ((training.weeks || []).length > 0) problems.push("a held plan carries training weeks");
    return problems;
  }

  const targets = nutrition.macro_targets || {};
  for (const key of ["calories_kcal", "protein_g", "carbohydrate_g", "fat_g"]) {
    if (!positive(targets[key])) problems.push(`target ${key} = ${targets[key]}`);
  }
  const floor = form.gender === "female" ? 1200 : 1500;
  if (!(targets.calories_kcal >= floor)) problems.push(`calories ${targets.calories_kcal} below the floor ${floor}`);

  const meals = nutrition.culinary_meals || [];
  if (meals.length === 0) problems.push("no meals");
  if (!["READY", "REVIEW_REQUIRED"].includes(nutrition.culinary_preflight?.status)) {
    problems.push(`culinary preflight ${nutrition.culinary_preflight?.status}`);
  }

  const excluded = excludedAllergenCodes(buildAllergenContext(canonical, form));
  for (const tick of form.strict_allergies) {
    for (const code of TICK_ALLERGENS[tick] || []) {
      if (!excluded.has(code)) problems.push(`allergy "${tick}" no longer excludes ${code}`);
    }
  }
  const plate = meals.map((m) => ({
    title: `meal ${m.meal_number}`,
    items: m.items.flatMap((i) => [i, ...(i.swaps || [])]),
  }));
  const flags = Object.fromEntries([...excluded, ...form.strict_allergies.flatMap((t) => TICK_ALLERGENS[t] || [])]
    .map((code) => [code, true]));
  const context = {
    isGlutenExcluded: flags.GLUTEN, isDairyExcluded: flags.DAIRY, isEggsExcluded: flags.EGG, isFishExcluded: flags.FISH,
    isSoyExcluded: flags.SOY, isNutsExcluded: flags.NUTS, isSesameExcluded: flags.SESAME, isLegumesExcluded: flags.LEGUME,
    isFavism: flags.FAVA, isBerriesExcluded: flags.BERRY, isTropicalExcluded: flags.TROPICAL,
  };
  for (const v of plateAllergyViolations(plate, context)) {
    problems.push(`${v.meal_name}: ${v.item_code} carries ${v.matched_flags.join("+")}`);
  }

  for (const meal of meals) {
    for (const item of meal.items) {
      if (!positive(item.portion_g)) problems.push(`meal ${meal.meal_number}: ${item.food_code} portion ${item.portion_g}`);
      for (const swap of item.swaps || []) {
        if (!positive(swap.equivalent_grams)) problems.push(`meal ${meal.meal_number}: swap ${swap.food_code} grams ${swap.equivalent_grams}`);
      }
    }
  }

  const weeks = training.weeks || [];
  if (weeks.length === 0) problems.push("no training weeks");
  const pain = form.injuries_map.pain_level;
  const joints = form.injuries_map.has_injuries ? form.injuries_map.selected_areas.flatMap(painJoints) : [];
  const notOwned = NOT_OWNED[form.training_environment];
  for (const week of weeks) {
    for (const session of week.sessions) {
      for (const exercise of session.exercises) {
        const where = `week ${week.week_number} ${session.session_code} ${exercise.exercise_code}`;
        if (exercise.held_for_review) {
          if (training.final_preflight?.status !== "REVIEW_REQUIRED") problems.push(`${where}: held slot in a plan that is not held`);
          continue;
        }
        if (!positive(exercise.sets)) problems.push(`${where}: sets ${exercise.sets}`);
        for (const joint of joints) {
          if (jointBreach(exercise.exercise_code, joint, pain)) problems.push(`${where}: loads the injured ${joint} (pain ${pain ?? "unknown"})`);
        }
        if (notOwned?.test(exercise.exercise_code)) problems.push(`${where}: needs equipment not in ${form.training_environment}`);
      }
    }
  }
  const availableEquipment = new Set([...(canonical.training?.equipment || []).map((e) => String(e?.equipmentCode || e)), "BODYWEIGHT"]);
  for (const v of evaluateFinalTrainingWeeks(weeks, { availableEquipment }).violations) {
    if (v.code === "FINAL_EQUIPMENT_MISMATCH") problems.push(`week ${v.week_number} ${v.session_code}: ${v.exercise_code} needs equipment the client does not own`);
  }
  return problems;
}

test("safety invariants hold for every golden client", () => {
  const problems = [];
  for (const client of GOLDEN_CLIENTS) {
    if (!assessServiceScope(client.form).supported) problems.push(`${client.id}: outside the service scope`);
    const result = builtClient(client);
    for (const plan of [result, result.confirmed].filter(Boolean)) {
      problems.push(...planProblems(client, plan).map((p) => `${client.id}: ${p}`));
    }
    if (client.coachConfirms && result.confirmed.program.nutrition_program.status === "WITHHELD") {
      problems.push(`${client.id}: still withheld after the coach confirmation`);
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});
