// Step 3: an expired or frozen subscription is locked on the server, and the coach's actions on it.
import test from "node:test";
import assert from "node:assert/strict";

import sequelize from "../src/api/config/database.js";
import { User, AppSetting } from "../src/api/models/index.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";
import { resolveEffectiveSubscription } from "../src/execution-engines/subscription-state-engine.js";
import { syncExpiredSubscriptions } from "../src/api/services/subscriptionSync.service.js";
import { applyFreezeStart, applyFreezeResume, parseFreezeHistory } from "../src/execution-engines/subscription-freeze-engine.js";

const PREFIX = "S3A_SUB_";
const DAY = 86400000;
const inDays = (n) => new Date(Date.now() + n * DAY);
let app, coach;
let seq = 0;
const ids = [];

async function client(over = {}) {
  seq++;
  const user = await User.create({
    client_code: `${PREFIX}${seq}`, phone_number: `0105554${String(seq).padStart(4, "0")}`, role: "CLIENT",
    subscription_package: "MAX_3_PLUS_1", subscription_price: 4500,
    subscription_start_date: inDays(-30), subscription_end_date: inDays(60), ...over,
  });
  ids.push(user.id);
  return user;
}
const asCoach = (method, url, body) => app.request(method, url, { token: tokenFor(coach), body });

test.before(async () => {
  await AppSetting.sync();
  await removeUsers({ client_code: Array.from({ length: 40 }, (_, i) => `${PREFIX}${i}`) });
  coach = await User.create({ client_code: `${PREFIX}0`, phone_number: "01055540000", role: "ADMIN", subscription_end_date: inDays(-100) });
  ids.push(coach.id);
  app = await startApp();
});

test.after(async () => {
  await removeUsers({ id: ids });
  await app.close();
  await sequelize.close();
});

test("the last day still works in Cairo time; a missing end date is never locked", () => {
  // 21:30 UTC on 9 January is already 23:30 on the 9th in Cairo; 22:30 UTC is the 10th.
  const user = { subscription_status: "ACTIVE", subscription_end_date: "2027-01-09T08:00:00Z" };
  assert.deepEqual(
    [resolveEffectiveSubscription(user, new Date("2027-01-09T21:30:00Z")).status, resolveEffectiveSubscription(user, new Date("2027-01-09T21:30:00Z")).days_remaining],
    ["EXPIRING_SOON", 0],
  );
  assert.equal(resolveEffectiveSubscription(user, new Date("2027-01-09T22:30:00Z")).status, "EXPIRED");
  assert.equal(resolveEffectiveSubscription(user, new Date("2027-01-02T10:00:00Z")).status, "EXPIRING_SOON");
  assert.equal(resolveEffectiveSubscription(user, new Date("2027-01-01T10:00:00Z")).status, "ACTIVE");
  for (const end of [null, "not a date"]) {
    assert.deepEqual(resolveEffectiveSubscription({ subscription_status: "EXPIRED", subscription_end_date: end }), { status: "ACTIVE", days_remaining: null, end_date: null });
  }
  assert.equal(resolveEffectiveSubscription({ subscription_status: "EXPIRED", subscription_end_date: inDays(30) }).status, "ACTIVE");
});

const LOCKED = [
  ["GET", "/api/v1/programs"], ["GET", "/api/v1/programs/active"], ["GET", "/api/v1/programs/active/1"],
  ["GET", "/api/v1/programs/mobile/1"], ["PUT", "/api/v1/programs/fasting-override"], ["PUT", "/api/v1/programs/step-target"],
  ["POST", "/api/v1/programs/swap-candidates"], ["POST", "/api/v1/programs/swap-food"], ["POST", "/api/v1/checkin"],
  ["POST", "/api/v1/checkin/workout-logs"], ["POST", "/api/v1/checkin/meal-logs"], ["POST", "/api/v1/photos/upload"],
  ["POST", "/api/v1/pdf/export"],
];

test("every locked route refuses expired and frozen clients, and lets the others through", async () => {
  const cases = [
    [await client({ subscription_end_date: inDays(-3) }), "SUBSCRIPTION_EXPIRED"],
    [await client({ subscription_status: "FROZEN" }), "SUBSCRIPTION_FROZEN"],
    [await client(), null],
    [await client({ subscription_end_date: null }), null],
    [coach, null],
  ];
  for (const [user, code] of cases) {
    for (const [method, url] of LOCKED) {
      const out = await app.request(method, url, { token: tokenFor(user), body: method === "GET" ? undefined : {} });
      if (code) {
        assert.equal(out.status, 403, `${user.client_code} ${method} ${url} ${out.status}`);
        assert.equal(out.body.code, code, `${method} ${url}`);
        assert.ok(out.body.subscription.end_date);
      } else {
        assert.ok(!String(out.body?.code || "").startsWith("SUBSCRIPTION_"), `${user.client_code} ${method} ${url} was locked`);
      }
    }
  }
  // The account screens stay open, and the profile says where the subscription stands.
  const [expired] = cases[0];
  for (const url of ["/api/v1/auth/profile", "/api/v1/auth/me"]) {
    const out = await app.request("GET", url, { token: tokenFor(expired) });
    assert.equal(out.status, 200, url);
    assert.equal(out.body.subscription.status, "EXPIRED");
    assert.equal(out.body.subscription.package_code, "MAX_3_PLUS_1");
    assert.equal(out.body.subscription.tier, "MAX");
  }
  const history = await app.request("GET", "/api/v1/programs/checkin/history", { token: tokenFor(expired) });
  assert.equal(history.status, 200);
});

test("the daily sync marks only running accounts whose end date has passed", async () => {
  const past = await client({ subscription_end_date: inDays(-2) });
  const soon = await client({ subscription_status: "EXPIRING_SOON", subscription_end_date: inDays(-2) });
  const frozen = await client({ subscription_status: "FROZEN", subscription_end_date: inDays(-2) });
  const closed = await client({ subscription_status: "DEACTIVATED", subscription_end_date: inDays(-2) });
  const open = await client({ subscription_end_date: null });
  const running = await client();
  const stamp = (await past.reload()).updatedAt.getTime();

  const { ids: changed } = await syncExpiredSubscriptions();
  assert.ok(changed.includes(past.id) && changed.includes(soon.id));
  for (const user of [frozen, closed, open, running, coach]) assert.ok(!changed.includes(user.id), user.client_code);
  assert.equal((await past.reload()).subscription_status, "EXPIRED");
  assert.equal(past.updatedAt.getTime(), stamp);
  assert.equal((await frozen.reload()).subscription_status, "FROZEN");
});

test("gift days on an expired subscription count from today and reopen it", async () => {
  const user = await client({ subscription_status: "EXPIRED", subscription_end_date: inDays(-40) });
  const out = await asCoach("POST", "/api/v1/coach/add-gift-days", { client_id: user.id, days: 7 });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  await user.reload();
  assert.equal(user.subscription_status, "ACTIVE");
  assert.equal(out.body.subscription.days_remaining, 7);
  for (const days of [0, -3, 1.5, "abc", 400]) {
    const bad = await asCoach("POST", "/api/v1/coach/add-gift-days", { client_id: user.id, days });
    assert.equal(bad.status, 400, String(days));
  }
});

test("renewal keeps the full package code and closes a freeze first", async () => {
  const user = await client({ subscription_end_date: inDays(20), subscription_package: "MAX_6M_PLUS_2" });
  let out = await asCoach("PUT", `/api/v1/subscriptions/renew/${user.client_code}`, { package_code: "MAX", amount_paid_egp: 100 });
  assert.equal(out.body.user.subscription_package, "MAX_6M_PLUS_2", JSON.stringify(out.body));
  assert.equal(out.body.user.subscription_price, 100);

  const frozen = await asCoach("POST", "/api/v1/coach/toggle-freeze", { client_id: user.id, status: "FROZEN" });
  assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
  out = await asCoach("PUT", `/api/v1/subscriptions/renew/${user.client_code}`, { package_code: "MAX_4M", start_mode: "FROM_TODAY", reopen_intake: true });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  await user.reload();
  assert.equal(user.subscription_status, "ACTIVE");
  assert.equal(user.subscription_package, "MAX_3_PLUS_1");
  assert.ok(!user.notes.includes("FREEZE_START"));
  assert.ok(user.notes.includes("INTAKE_REOPENED"));
  assert.equal(resolveEffectiveSubscription(user).days_remaining, 120);
});

test("adjust-package writes the real columns and keeps the price", async () => {
  const user = await client();
  const before = (await user.reload()).subscription_end_date.getTime();
  let out = await asCoach("POST", "/api/v1/coach/adjust-package", { client_id: user.id, package_code: "ELITE_8M" });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  await user.reload();
  assert.equal(user.subscription_package, "ELITE_6M_PLUS_2");
  assert.equal(user.subscription_price, 4500);
  assert.equal(user.subscription_end_date.getTime(), before);

  out = await asCoach("POST", "/api/v1/coach/adjust-package", { client_id: user.id, tier: "MAX", duration_months: 2 });
  await user.reload();
  assert.equal(user.subscription_package, "MAX_2M");
  assert.equal(Math.round((user.subscription_end_date - user.subscription_start_date) / DAY), 60);

  assert.equal((await asCoach("POST", "/api/v1/coach/adjust-package", { client_id: user.id, package_code: "NOPE" })).status, 400);
});

test("freezing twice keeps the coach's notes, repairs broken ones, and refuses an expired account", async () => {
  let state = {
    subscription_status: "ACTIVE", subscription_end_date: inDays(200), subscription_package: "MAX_6M_PLUS_2",
    // What the old removal left behind: the tail of a history block.
    notes: 'ملاحظة مهمة [VIP]\n,"used_days":3,"last_updated":"2026-01-01T00:00:00.000Z"}]\nملاحظة ثانية',
  };
  for (let i = 0; i < 2; i++) {
    const base = Date.now() + i * 4 * DAY;
    const start = applyFreezeStart({ client: state, now: new Date(base) });
    assert.equal(start.success, true, start.error);
    state = { ...state, notes: start.updated_notes, subscription_status: "FROZEN" };
    const resume = applyFreezeResume({ client: state, now: new Date(base + 2 * DAY), options: { reason: "عودة }] {" } });
    state = { ...state, notes: resume.updated_notes, subscription_status: "ACTIVE" };
  }
  assert.equal(parseFreezeHistory(state.notes).records.length, 2);
  assert.equal(parseFreezeHistory(state.notes).used_days, 4);
  const rest = state.notes.split("\n").filter((line) => !line.startsWith("[FREEZE_HISTORY:"));
  assert.deepEqual(rest.filter(Boolean), ["ملاحظة مهمة [VIP]", "ملاحظة ثانية"]);

  const expired = await client({ subscription_end_date: inDays(-5) });
  const out = await asCoach("POST", "/api/v1/coach/toggle-freeze", { client_id: expired.id, status: "FROZEN" });
  assert.equal(out.status, 400, JSON.stringify(out.body));
  assert.equal(out.body.reason_code, "SUBSCRIPTION_EXPIRED");
});
