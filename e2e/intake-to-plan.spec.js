import { test, expect } from "./support/fixtures.js";
import { createClient, createCoach } from "./support/seed.js";
import { clientApi } from "./support/api.js";
import { openSessionDay, signInCoach } from "./support/ui.js";
import { getExerciseDisplayNames } from "../frontend/src/utils/exerciseTranslator.js";
import { cleanItemName } from "../frontend/src/pages/ClientInteractiveApp/utils/programAdapters.js";

// "بيض" as a food, not the "بيض" inside أبيض or بيضاء.
const EGG_AR = /(^|[\s(]|و|ال)بيض(?!اء|ا)|أومليت|اومليت|شكشوكة/;
const EGG_CODE = /(^|_)EGGS?($|_)|SHAKSHOUKA|OMELET/;
const LEG_PRESS = /LEG[_ ]PRESS|ليج برس|دفع الرجل|مكبس الأرجل/i;

async function fillIntake(page) {
  await page.getByRole("checkbox").first().click();
  await page.getByRole("button", { name: "ذكر (Male)" }).click();
  await page.getByPlaceholder("مثال: 26").fill("30");
  await page.getByPlaceholder("مثال: 180").fill("178");
  await page.getByPlaceholder("مثال: 82.5").fill("90");
  await page.getByText("نزول دهون ووزن").click();
  await page.getByText("خامل / عمل مكتبي").click();
  await page.getByRole("button", { name: "التالي" }).click();

  await page.getByRole("button", { name: "لا توجد أي أعراض مقلقة (طبيعي)" }).click();
  await page.locator('[data-field="medical_conditions"]').getByRole("button", { name: "لا", exact: true }).click();
  await page.locator('[data-field="injuries"]').getByRole("button", { name: "نعم", exact: true }).first().click();
  await page.getByRole("button", { name: /إصابات الركبة/ }).click();
  await page.getByRole("button", { name: "التالي" }).click();

  await page.getByRole("button", { name: "حساسية بيض" }).click();
  await page.getByRole("button", { name: "التالي" }).click();

  await page.getByText("جيم تجاري متكامل").click();
  await page.getByRole("button", { name: "3 أيام" }).click();
  for (const [field, option] of [["training_age", "من سنة لسنتين"], ["recent_training", "أتمرن حالياً بانتظام"]]) {
    await page.locator(`[data-field="${field}"]`).getByRole("button").click();
    await page.getByRole("option", { name: option }).click();
  }
}

/** Publishes from the editor, answering the confirmations the server asks for. */
async function publishFromEditor(editor) {
  let button = editor.getByRole("button", { name: "اعتماد ونشر الخطة" });
  for (let round = 0; round < 3; round += 1) {
    const [response] = await Promise.all([
      editor.waitForResponse((r) => r.url().includes("/api/v1/programs/update-custom")),
      button.click(),
    ]);
    if (response.ok()) return;
    const body = await response.json();
    if (body.code === "MEDICAL_REVIEW_CONFIRMATION_REQUIRED") button = editor.getByRole("button", { name: "راجعت الحالة مع الطبيب، اعتمد الخطة" });
    else if (body.code === "HELD_SLOTS_UNFILLED") button = editor.getByRole("button", { name: "انشر بدونها" });
    else throw new Error(`publish refused: ${response.status()} ${JSON.stringify(body)}`);
  }
  throw new Error("publish still asks for confirmation after three rounds");
}

test("a submitted intake becomes a published plan the client can read", async ({ openAs, baseURL }) => {
  const coach = await createCoach();
  const client = await createClient();

  const phone = await openAs("client");
  await phone.goto(`/intake/form?code=${client.code}&phone=${client.phone}`);
  // A first visit chooses the password, then comes back to the form.
  await phone.getByPlaceholder("010XXXXXXXX").fill(client.phone);
  await phone.getByPlaceholder("مثال: 1 أو 84902").fill(client.code);
  await phone.getByRole("button", { name: "متابعة" }).click();
  await phone.getByPlaceholder("كلمة مرور جديدة").fill(client.password);
  await phone.getByPlaceholder("أعد كتابة كلمة المرور").fill(client.password);
  await phone.getByRole("button", { name: "حفظ كلمة المرور والدخول" }).click();

  await fillIntake(phone);
  await phone.getByRole("button", { name: "إرسال الاستمارة واعتماد البيانات" }).click();
  await expect(phone.getByRole("heading", { name: /تم استلام استمارتك/ })).toBeVisible();

  const desk = await openAs("coach");
  await signInCoach(desk, coach);
  await desk.goto("/intake/submissions");
  const row = desk.getByRole("row").filter({ hasText: client.code });
  const [editor] = await Promise.all([
    desk.waitForEvent("popup"),
    row.getByRole("button", { name: "توليد الخطة" }).click(),
  ]);
  await publishFromEditor(editor);

  const api = await clientApi(baseURL, client);
  const { body } = await api.call("GET", "/api/v1/programs/active");
  await api.dispose();
  expect(body.has_program, JSON.stringify(body)).toBe(true);
  const meals = body.master_program.nutrition_program.culinary_meals;
  const sessions = body.master_program.training_program.weeks[0].sessions;
  expect(meals.length).toBeGreaterThan(0);
  expect(sessions.length).toBe(3);
  const items = meals.flatMap((meal) => meal.items);
  expect(items.filter((i) => EGG_CODE.test(i.food_code) || EGG_AR.test(i.name_ar))).toEqual([]);
  const planned = body.master_program.training_program.weeks.flatMap((week) => week.sessions.flatMap((s) => s.exercises));
  expect(planned.map((e) => `${e.exercise_code} ${e.name_en} ${e.name_ar}`).filter((text) => LEG_PRESS.test(text))).toEqual([]);

  await phone.goto("/client/today?tab=meals");
  const main = phone.getByRole("main");
  for (const item of items) {
    await expect(main.getByText(cleanItemName(item.name_ar)).first()).toBeVisible();
  }
  await expect(main.getByText(/\d+ جم/).first()).toBeVisible();
  await expect(main).not.toContainText(EGG_AR);
  await expect(main).not.toContainText("قيد المراجعة");

  for (const session of sessions) {
    await openSessionDay(phone, session);
    for (const exercise of session.exercises) {
      await expect(main.getByText(getExerciseDisplayNames(exercise).nameEn).first()).toBeVisible();
    }
    await expect(main).not.toContainText(LEG_PRESS);
  }
});
