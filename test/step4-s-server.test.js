// Step 4: client phone rules, the WhatsApp number, package prices, medical flag, recipe texts.
import test from "node:test";
import assert from "node:assert/strict";

import sequelize from "../src/api/config/database.js";
import { User, IntakeSubmission, AppSetting } from "../src/api/models/index.js";
import { normalizePhone, normalizeWhatsappNumber } from "../src/api/utils/phone.js";
import { normalizePackage, DEFAULT_PACKAGES } from "../src/api/services/packageCatalog.js";
import { recipeForClient, CULINARY_RECIPES_DATABASE } from "../src/nutrition-meal-context-v2/build-culinary-meals.js";
import { evaluateCardioModality } from "../frontend/src/utils/cardioModalitySafety.js";
import { auditIntakeClinicalAndBiomechanicalSafety } from "../frontend/src/utils/intakePreflightEngine.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";

const COACH = "S4S_COACH";
const PHONE = "01055542001";
let app, coach;

const asCoach = (method, url, body) => app.request(method, url, { token: tokenFor(coach), body });
const cleanup = async () => {
  await removeUsers({ client_code: [COACH] });
  await removeUsers({ phone_number: [PHONE, "+966512345678"] });
};

test.before(async () => {
  await AppSetting.sync();
  await cleanup();
  coach = await User.create({ client_code: COACH, phone_number: "01055542000", role: "COACH" });
  app = await startApp();
});
test.after(async () => {
  await app?.close();
  await cleanup();
  await sequelize.close();
});

test("phone forms read as one number", () => {
  for (const raw of [PHONE, "+201055542001", "00201055542001", "201055542001", " 010 5554-2001 ", "٠١٠٥٥٥٤٢٠٠١"]) {
    assert.equal(normalizePhone(raw), PHONE, raw);
  }
  assert.equal(normalizePhone("+966 51 234 5678"), "+966512345678");
  for (const raw of ["12345", "01355542001", "0105554200", "966512345678", "abc"]) assert.equal(normalizePhone(raw), null, raw);
  assert.equal(normalizeWhatsappNumber("010 5554 2001"), "201055542001");
  for (const raw of ["", "abc", "12345"]) assert.equal(normalizeWhatsappNumber(raw), null, raw);
});

test("a bad phone is refused and a registered one in any form answers 409", async () => {
  const bad = await asCoach("POST", "/api/v1/clients", { phone_number: "12345" });
  assert.equal(bad.status, 400, JSON.stringify(bad.body));
  assert.equal(bad.body.code, "INVALID_PHONE");

  const added = await asCoach("POST", "/api/v1/clients", { phone_number: "+20 105 554 2001", full_name: "عميل تجريبي" });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal(added.body.user.phone_number, PHONE);
  const count = await User.count();
  const again = await asCoach("POST", "/api/v1/clients", { phone_number: "0020 1055542001", full_name: "اسم آخر" });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, "PHONE_ALREADY_REGISTERED");
  assert.deepEqual(again.body.existing, { client_code: added.body.user.client_code, full_name: "عميل تجريبي" });
  assert.equal(await User.count(), count);
});

test("'none' is not a medical condition", async () => {
  const user = await User.findOne({ where: { phone_number: PHONE } });
  const flag = async (selected) => {
    await IntakeSubmission.destroy({ where: { user_id: user.id } });
    await IntakeSubmission.create({ user_id: user.id, status: "PENDING_COACH_REVIEW", answers: { medical_conditions: { selected } } });
    const list = await asCoach("GET", "/api/v1/clients");
    return list.body.clients.find((c) => c.id === user.id).plan_summary.hasMedical;
  };
  assert.equal(await flag(["none"]), false);
  assert.equal(await flag(["diabetes"]), true);
});

test("an unusable WhatsApp number is refused and a local one is stored with the country code", async () => {
  const before = (await asCoach("GET", "/api/v1/admin-settings/system")).body.settings.whatsappNumber;
  for (const whatsappNumber of ["", "abc"]) {
    const out = await asCoach("POST", "/api/v1/admin-settings/system", { whatsappNumber });
    assert.equal(out.status, 400, JSON.stringify(out.body));
    assert.equal(out.body.code, "INVALID_WHATSAPP_NUMBER");
  }
  const saved = await asCoach("POST", "/api/v1/admin-settings/system", { whatsappNumber: "01055542009" });
  assert.equal(saved.body.settings.whatsappNumber, "201055542009");
  await asCoach("POST", "/api/v1/admin-settings/system", { whatsappNumber: before });
});

test("the crossed-out price is greater than the price, or empty", () => {
  const base = DEFAULT_PACKAGES[0];
  for (const original_price_egp of [4000, base.price_egp]) {
    assert.throws(() => normalizePackage({ original_price_egp }, base), /قبل الخصم/);
  }
  assert.equal(normalizePackage({ original_price_egp: "" }, base).original_price_egp, null);
  assert.equal(normalizePackage({ original_price_egp: 9999 }, base).original_price_egp, 9999);
});

test("recipe texts follow the client's allergens", () => {
  const eggs = CULINARY_RECIPES_DATABASE.EGGS_OMELETTE;
  const lactose = recipeForClient(eggs, { isLactoseIntolerant: true });
  assert.ok(!lactose.prep_options.some((o) => o.free_ingredients_ar.includes("زبادي")));
  assert.equal(lactose.prep_options.length, eggs.prep_options.length - 1);
  assert.equal(recipeForClient(eggs, {}), eggs);
  const words = { isDairyExcluded: /زبادي|لبنة|جبن|زبدة(?! فول)/, isNutsExcluded: /لوز|مكسرات(?!\))/, isFishExcluded: /سمك|تونة|سلمون/ };
  for (const [flag, pattern] of Object.entries(words)) {
    for (const recipe of Object.values(CULINARY_RECIPES_DATABASE)) {
      const out = recipeForClient(recipe, { [flag]: true });
      const listed = JSON.stringify([out.prep_options || [], out.ingredients_breakdown || []]).replace(/خالي[^"()،]*من [^"()،]*/g, "");
      assert.ok(!pattern.test(listed), `${flag} ${recipe.title_en}: ${listed.match(pattern)?.[0]}`);
    }
  }
});

test("a bodyweight-only client is a home client with no machines", () => {
  const at = (training_environment) => evaluateCardioModality("stationary_bike", { training_environment });
  assert.equal(at("home_bodyweight").allowed, false);
  assert.equal(at("commercial_gym").allowed, true);
  const alternatives = (training_environment) => JSON.stringify(auditIntakeClinicalAndBiomechanicalSafety({
    training_environment, gender: "male", age: 30, height_cm: 175, weight_kg: 80,
    injuries_map: { has_injuries: true, selected_areas: ["knee"] },
  }));
  assert.equal(alternatives("home_bodyweight"), alternatives("calisthenics_bands").replaceAll("calisthenics_bands", "home_bodyweight"));
});
