// Sign-in through the real pages.

export async function signInCoach(page, coach) {
  await page.goto("/zc");
  await page.getByPlaceholder("البريد الإلكتروني للكوتش").fill(coach.email);
  const form = page.locator("form").filter({ has: page.getByPlaceholder("البريد الإلكتروني للكوتش") });
  await form.locator('input[type="password"]').fill(coach.password);
  await form.locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/");
}

export async function signInClient(page, client) {
  await page.goto("/login");
  await page.getByPlaceholder("010XXXXXXXX").fill(client.phone);
  await page.getByPlaceholder("مثال: 1 أو 84902").fill(client.code);
  await page.getByRole("button", { name: "متابعة" }).click();
  await page.getByPlaceholder("كلمة المرور").fill(client.password);
  await page.getByRole("button", { name: "دخول للاستمارة والبرنامج" }).click();
  await page.waitForURL(/\/client\/today/);
}

/** The session's day button on the workout tab; the client week starts on Saturday. */
const CLIENT_DAYS = { SATURDAY: "السبت", SUNDAY: "الأحد", MONDAY: "الإثنين", TUESDAY: "الثلاثاء", WEDNESDAY: "الأربعاء", THURSDAY: "الخميس", FRIDAY: "الجمعة" };

export async function openSessionDay(page, session) {
  await page.goto("/client/today?tab=workout");
  await page.getByRole("button", { name: CLIENT_DAYS[String(session.scheduled_day).toUpperCase()] }).click();
}
