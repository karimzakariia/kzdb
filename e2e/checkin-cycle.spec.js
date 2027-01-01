import { test, expect } from "./support/fixtures.js";
import { createClient, createCoach } from "./support/seed.js";
import { coachApi, publishPlan, INTAKE_WEIGHT_KG } from "./support/api.js";
import { signInClient, signInCoach } from "./support/ui.js";

const REPORTED_KG = 88.4;
const CORRECTED_KG = 87.1;

test("a weekly check-in is corrected, approved, and leaves the starting weight alone", async ({ openAs, baseURL }) => {
  const coach = await createCoach();
  const client = await createClient({ withPassword: true });
  // The first cycle opens at publishing, so the check-in is allowed today.
  await publishPlan(baseURL, coach, client);

  const phone = await openAs("client");
  await signInClient(phone, client);
  await phone.goto("/check-in");
  await phone.getByPlaceholder("مثال: 78.5").fill(String(REPORTED_KG));
  const adherence = phone.getByRole("spinbutton", { name: "اكتب نسبة الالتزام" });
  await adherence.fill("90");
  await adherence.press("Enter");
  await phone.getByRole("button", { name: "3", exact: true }).click();
  // Joint pain, chest pain, fainting: all "no".
  const noButtons = phone.getByRole("button", { name: "لا", exact: true });
  await expect(noButtons).toHaveCount(3);
  for (const no of await noButtons.all()) await no.click();
  const [sent] = await Promise.all([
    phone.waitForResponse((r) => r.url().endsWith("/api/v1/checkin") && r.request().method() === "POST"),
    phone.getByRole("button", { name: "إرسال التقييم للكوتش" }).click(),
  ]);
  expect(sent.ok(), await sent.text()).toBe(true);

  const desk = await openAs("coach");
  await signInCoach(desk, coach);
  const queued = desk.getByText(client.name);
  const openReview = async () => {
    await desk.goto("/coach/checkin-review");
    await queued.first().click();
  };
  // The calorie difference reads "unknown" until the client's current targets are on screen.
  const targetsShown = () => expect(desk.getByText("فرق السعرات", { exact: true }).locator("..")).toContainText("0 سعرة");
  // Hold the targets back so that they arrive after the coach has typed.
  const targetsUrl = `**/api/v1/programs/active/${client.code}`;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await desk.route(targetsUrl, async (route) => {
    await held;
    await route.continue();
  });
  await openReview();

  await desk.getByRole("button", { name: "تعديل القياسات" }).click();
  const weight = desk.getByPlaceholder("مثال: 81.8");
  await weight.fill(String(CORRECTED_KG));
  release();
  await targetsShown();
  await expect(weight).toHaveValue(String(CORRECTED_KG));
  await desk.unroute(targetsUrl);
  const [corrected] = await Promise.all([
    desk.waitForResponse((r) => r.url().includes("/measurements")),
    desk.getByRole("button", { name: "حفظ وتوثيق القياسات" }).click(),
  ]);
  expect(corrected.status(), await corrected.text()).toBe(200);

  await openReview();
  await targetsShown();
  await expect(desk.getByText("مصحح", { exact: true })).toBeVisible();
  await desk.getByRole("button", { name: "استوديو التحليل البياني والتاريخي" }).click();
  await expect(desk.getByText(`البداية: ${INTAKE_WEIGHT_KG} كجم`)).toBeVisible();

  await desk.locator("textarea").first().fill("شغل ممتاز، كمل على نفس الالتزام.");
  const [approved] = await Promise.all([
    desk.waitForResponse((r) => r.url().endsWith("/approve")),
    desk.getByRole("button", { name: "اعتماد وتحديث الخطة" }).click(),
  ]);
  expect(approved.status(), await approved.text()).toBe(200);
  expect((await approved.json()).program_adapted).toBe(true);

  const api = await coachApi(baseURL, coach);
  const queue = await api.call("GET", "/api/v1/programs/checkin/pending");
  const waiting = queue.body.checkins;
  expect(waiting.map((c) => c.user?.client_code)).not.toContain(client.code);
  await desk.reload();
  // The count shows the reloaded queue has rendered.
  await expect(desk.getByText(`${waiting.length} تقييم بانتظار المراجعة`)).toBeAttached();
  await expect(queued).toHaveCount(0);

  await phone.goto("/client/today?tab=meals");
  const main = phone.getByRole("main");
  await expect(main.getByText(/\d+ جم/).first()).toBeVisible();
  await expect(main).not.toContainText("قيد المراجعة");

  // The client page's progress summary is where the coach reads the starting weight.
  await desk.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await desk.goto(`/customers/${client.code}`);
  await expect(desk.getByText(`${CORRECTED_KG} كجم`).first()).toBeVisible();
  await desk.getByRole("button", { name: "نسخ ملخص التطور" }).click();
  await expect.poll(() => desk.evaluate(() => navigator.clipboard.readText()))
    .toContain(`الوزن الأولي: ${INTAKE_WEIGHT_KG} كجم | الوزن الحالي: ${CORRECTED_KG} كجم`);

  const { body } = await api.call("GET", `/api/v1/programs/active/${client.code}`);
  await api.dispose();
  expect(Number(body.master_program.client_profile.starting_weight)).toBe(INTAKE_WEIGHT_KG);
});
