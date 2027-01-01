import { test, expect } from "./support/fixtures.js";
import { createClient, createCoach } from "./support/seed.js";
import { clientApi, publishPlan } from "./support/api.js";
import { openSessionDay, signInClient, signInCoach } from "./support/ui.js";
import { getExerciseDisplayNames } from "../frontend/src/utils/exerciseTranslator.js";
import { getItemPortionMeta } from "../frontend/src/utils/kitchenYieldEngine.js";
import { cleanItemName } from "../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js";

async function activePlan(baseURL, client) {
  const api = await clientApi(baseURL, client);
  const { body } = await api.call("GET", "/api/v1/programs/active");
  await api.dispose();
  expect(body.has_program, JSON.stringify(body)).toBe(true);
  return {
    meals: body.master_program.nutrition_program.culinary_meals,
    session: body.master_program.training_program.weeks[0].sessions[0],
  };
}

const gramsText = (grams) => new RegExp(`(^|[^\\d.])${grams}\\s*جم`);

/** A gram-measured food whose name appears once in the whole day, so its row is unambiguous. */
function pickFood(meals) {
  const items = meals.flatMap((meal) => meal.items);
  const found = items.find((item) => Number(item.portion_g) >= 100 && (item.unit || "جم") === "جم"
    && items.filter((other) => other.name_ar === item.name_ar).length === 1);
  expect(found, "no gram-measured food to edit").toBeTruthy();
  return found;
}

// The innermost block holding both the food's name and `has`.
const foodRow = (scope, nameLocator, has) => scope.locator("div").filter({ has: nameLocator }).filter(has).last();

test("a coach's exercise swap and food amount reach the editor, the client app and the PDF", async ({ openAs, baseURL }) => {
  const coach = await createCoach();
  const client = await createClient({ withPassword: true });
  await publishPlan(baseURL, coach, client);

  const before = await activePlan(baseURL, client);
  const food = pickFood(before.meals);
  const newGrams = Number(food.portion_g) + 35;
  const oldExercise = before.session.exercises[0];

  const desk = await openAs("coach");
  await signInCoach(desk, coach);
  await desk.goto(`/coach/editor/${client.code}`);

  await desk.getByTitle("تبديل التمرين الذكي بنفس الزاوية والأمان").first().click();
  await desk.getByRole("button", { name: /^(اختيار البديل التوأم|استبدال ميكانيكياً)$/ }).first().click();

  await desk.getByRole("button", { name: /الخطة الغذائية والماكروز/ }).click();
  const amountInput = (page) => foodRow(page, page.getByTitle(food.name_ar, { exact: true }), { has: page.locator("input") })
    .locator("input").first();
  await expect(amountInput(desk)).toHaveValue(String(food.portion_g));
  await amountInput(desk).fill(String(newGrams));
  await amountInput(desk).press("Enter");

  const [saved] = await Promise.all([
    desk.waitForResponse((r) => r.url().includes("/api/v1/programs/update-custom")),
    desk.getByRole("button", { name: "تحديث الخطة المنشورة" }).click(),
  ]);
  expect(saved.status(), await saved.text()).toBe(200);

  const after = await activePlan(baseURL, client);
  const newExercise = after.session.exercises[0];
  expect(newExercise.exercise_code).not.toBe(oldExercise.exercise_code);
  const savedFood = after.meals.flatMap((meal) => meal.items).find((item) => item.name_ar === food.name_ar);
  expect(Number(savedFood.portion_g)).toBe(newGrams);
  const oldName = getExerciseDisplayNames(oldExercise).nameEn;
  const newName = getExerciseDisplayNames(newExercise).nameEn;
  expect(newName).not.toBe(oldName);

  await desk.reload();
  await expect(desk.getByText(newName, { exact: false }).first()).toBeVisible();
  await expect(desk.getByText(oldName, { exact: true })).toHaveCount(0);
  await desk.getByRole("button", { name: /الخطة الغذائية والماكروز/ }).click();
  await expect(amountInput(desk)).toHaveValue(String(newGrams));

  const phone = await openAs("client");
  await signInClient(phone, client);
  const main = phone.getByRole("main");
  await openSessionDay(phone, after.session);
  await expect(main.getByRole("heading", { name: `1. ${newName}` })).toBeVisible();
  await expect(main.getByText(oldName, { exact: true })).toHaveCount(0);
  await expect(main.getByRole("heading", { name: `1. ${oldName}` })).toHaveCount(0);

  await phone.goto("/client/today?tab=meals");
  const clientRow = foodRow(main, phone.getByText(cleanItemName(food.name_ar), { exact: true }), { hasText: "kcal" });
  await expect(clientRow).toContainText(gramsText(newGrams));
  await expect(clientRow).not.toContainText(gramsText(food.portion_g));

  await phone.goto(`/pdf?user_id=${client.code}`);
  await expect(phone.getByText(newName).first()).toBeVisible();
  await expect(phone.getByText(oldName, { exact: true })).toHaveCount(0);
  const badge = getItemPortionMeta(savedFood).badge_text;
  const pdfFood = phone.locator("td span").filter({ hasText: food.name_ar });
  await expect(pdfFood).toContainText(badge);
  await expect(pdfFood).not.toContainText(getItemPortionMeta(food).badge_text);
});
