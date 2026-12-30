import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { adaptIntakePayloadToCanonicalEngine } from "../src/intake-decision-engine/adapters/intake-adapter.js";
import { evaluateIntake } from "z-coaching-intake-decision-engine";

/**
 * The engine handled pregnancy, breastfeeding, a recent birth, PCOS, asthma and heart disease, but the
 * intake form never asked about them: every woman reached the engine as not pregnant with no PCOS, so a
 * pregnant client on fat loss got a 20% deficit. One question for women only (one tap for "none"),
 * required before submitting, and two more conditions in the existing list.
 * B23-21 (2026-11-08) BY DESIGN: pregnancy and breastfeeding are out of scope as offered choices, so
 * the form no longer asks about them — it asks about a recent birth (is_postpartum) and PCOS only. The
 * ENGINE backstop stays: a legacy intake that still carries PREGNANT / BREASTFEEDING still reaches the
 * engine correctly, as "each answer reaches the engine" below pins.
 */
const FORM = fs.readFileSync("frontend/src/pages/FullIntakeForm.jsx", "utf8");
// S1: the medical-conditions list moved out of the form into this constants
// module (it also carries the new high_cholesterol + osteoporosis pills).
const FORM_CONSTANTS = fs.readFileSync("frontend/src/pages/FullIntakeForm.constants.js", "utf8");
const MODAL = fs.readFileSync("frontend/src/components/intake/IntakeAuditDetailModal.jsx", "utf8");
const CONTEXT = { system_time: "2026-09-22T08:00:00.000Z", assessmentDate: "2026-09-22" };

test("the form asks women about a recent birth and PCOS — not pregnancy or breastfeeding (B23-21 BY DESIGN)", () => {
  assert.match(FORM, /gender === 'female' && \(\(\) => \{/);
  for (const key of ["'none'", "'is_postpartum'", "'is_pcos'"]) {
    assert.ok(FORM.includes(`key: ${key}, label:`), `${key} option`);
  }
  // Pregnancy and breastfeeding are out of scope as offered choices: the
  // form must not ask about them any more.
  for (const key of ["'pregnant'", "'is_lactating'"]) {
    assert.ok(!FORM.includes(`key: ${key}, label:`), `${key} pill is out of the form`);
  }
  // The form never sends a pregnancy: the only female_pregnancy writes are
  // the null resets, never a 'PREGNANT' derivation.
  assert.ok(!FORM.includes("female_pregnancy: pregnant ? 'PREGNANT' : null"), "no PREGNANT derivation in the form");
  assert.ok(!FORM.includes("const pregnant = prev.female_pregnancy"), "no pregnant derivation in the form");
});

test("a woman must answer it before submitting, and a man never sends it", () => {
  assert.match(FORM, /formData\.gender === 'female' && formData\.medical_conditions\?\.female_cases\?\.answered !== true/);
  // Batch 35: the payload is built from effectiveFormData (formData with the
  // religion default applied) — the female/male split itself is unchanged.
  assert.match(FORM, /answers: effectiveFormData\.gender === 'female' \? effectiveFormData : \{/);
});

test("asthma and heart disease are in the conditions list and on the coach's intake view", () => {
  // Step 2: asthma is written in the free-text field, whose hint names it.
  assert.match(FORM, /اكتب أي مرض تاني عندك[^\n]*الربو/);
  assert.match(FORM_CONSTANTS, /asthma: "ربو/);
  assert.ok(FORM_CONSTANTS.includes("{ key: \"heart_condition\", label:"));
  assert.match(MODAL, /asthma: '/);
  assert.match(MODAL, /heart_condition: '/);
  assert.match(MODAL, /label="حامل" value=\{answers\.female_pregnancy === 'PREGNANT'\}/);
});

// What the form sends for each answer, and what the engine reads from it.
const answers = (femalePregnancy, femaleCases, selected = ["none"]) => ({
  gender: "female", age: "30", height_cm: "165", weight_kg: "75", primary_goal: "fat_loss", dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: !selected.includes("none"), selected,
    female_cases: { is_pcos: false, is_lactating: false, is_postpartum: false, answered: true, ...femaleCases } },
  injuries_map: { has_injuries: false, selected_areas: ["none"] }, strict_allergies: ["none"],
  // P1-B4: walking declared explicitly — a missing answer now holds cardio for
  // coach review instead of silently passing as EASY.
  cardio: { walkingAbility: "EASY" },
  training_logistics: { days_per_week: 3, training_age: "never" }, female_pregnancy: femalePregnancy,
});
const canonical = (a) => adaptIntakePayloadToCanonicalEngine(structuredClone(a));

test("each answer reaches the engine", () => {
  assert.equal(canonical(answers("PREGNANT", {})).medical.pregnancyStatus, "PREGNANT");
  assert.equal(canonical(answers(null, { is_lactating: true })).medical.pregnancyStatus, "BREASTFEEDING");
  assert.equal(canonical(answers(null, { is_postpartum: true })).medical.pregnancyStatus, "POSTPARTUM");
  assert.equal(canonical(answers(null, {})).medical.pregnancyStatus, "NOT_PREGNANT");
  assert.ok(canonical(answers(null, { is_pcos: true })).medical.conditions.some((c) => c.conditionCode === "PCOS"));
  const codes = canonical(answers(null, {}, ["asthma", "heart_condition"])).medical.conditions.map((c) => c.conditionCode);
  assert.ok(codes.includes("ASTHMA_OR_RESPIRATORY_CONDITION") && codes.includes("HEART_CONDITION"), codes.join());
  assert.equal(evaluateIntake(canonical(answers(null, {})), CONTEXT).plan_status, "READY_FOR_DRAFT");
});
