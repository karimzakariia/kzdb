// Step 3: packages and coach settings are edited in the dashboard and stored in app_settings.
import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";

import sequelize from "../src/api/config/database.js";
import { User, AppSetting } from "../src/api/models/index.js";
import { removeUsers, tokenFor, startApp } from "./step1-helpers.js";
import { loadAppSettings, resetAppSettingsCache, getPackages, getSystemSettings, stripPlaceholders } from "../src/api/services/appSettings.service.js";
import { DEFAULT_PACKAGES, resolvePackageFrom } from "../src/api/services/packageCatalog.js";
import { resolveClientCadenceDays } from "../src/api/services/checkinScheduleService.js";
import { BACKUP_TABLES, buildBackupPayload, encryptBackupPayload, collectBackupData } from "../src/api/services/backup.service.js";
import { decryptAndParseBackup, restoreBackupData } from "../src/api/services/backupRestore.service.js";

const CODES = ["S3A_PKG_COACH", "S3A_PKG_OLD"];
const PACKAGE = "MAX_S3A_TEST";
let app, coach, oldClient, originalSystem;
const created = [];

const draft = (over = {}) => ({
  id: PACKAGE, tier: "MAX", name_ar: "باقة اختبار", duration_months: 2, free_months: 0,
  price_egp: 3333, renewal_price_egp: 3111, checkin_interval_days: 10, features: ["ميزة"], active: true, ...over,
});
const asCoach = (method, url, body) => app.request(method, url, { token: tokenFor(coach), body });

test.before(async () => {
  await AppSetting.sync();
  await removeUsers({ client_code: CODES });
  coach = await User.create({ client_code: CODES[0], phone_number: "01055530001", full_name: "Coach S3A", role: "ADMIN" });
  oldClient = await User.create({
    client_code: CODES[1], phone_number: "01055530002", full_name: "Old Price", role: "CLIENT",
    subscription_package: PACKAGE, subscription_price: 2222,
  });
  app = await startApp();
  await loadAppSettings({ force: true });
  originalSystem = (await AppSetting.findByPk("system")).value;
});

test.after(async () => {
  await removeUsers({ id: created });
  await removeUsers({ client_code: CODES });
  await asCoach("DELETE", `/api/v1/admin-settings/packages/${PACKAGE}`);
  await AppSetting.update({ value: originalSystem }, { where: { key: "system" } });
  await app.close();
  await sequelize.close();
});

test("a package saved in the dashboard reaches the public list, new clients, renewals and the cadence", async () => {
  const saved = await asCoach("POST", "/api/v1/admin-settings/packages", draft());
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.package.total_days, 60);

  const publicList = await app.request("GET", "/api/v1/public/settings");
  const shown = publicList.body.packages.find((p) => p.id === PACKAGE);
  assert.equal(shown.price_egp, 3333);

  const added = await asCoach("POST", "/api/v1/clients", { phone_number: "01055530003", subscription_package: PACKAGE });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  const client = await User.findByPk(added.body.client.id);
  created.push(client.id);
  assert.equal(client.subscription_price, 3333);
  assert.equal(Math.round((client.subscription_end_date - client.subscription_start_date) / 86400000), 60);
  assert.equal(resolveClientCadenceDays(client), 10);

  const renewed = await asCoach("PUT", `/api/v1/subscriptions/renew/${client.client_code}`, { package_code: PACKAGE });
  assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
  assert.equal(renewed.body.user.subscription_package, PACKAGE);
  assert.equal(renewed.body.user.subscription_price, 3111);

  // Editing the price never touches what a current client pays.
  await asCoach("POST", "/api/v1/admin-settings/packages", draft({ price_egp: 4444 }));
  assert.equal((await oldClient.reload()).subscription_price, 2222);

  const overview = await asCoach("GET", "/api/v1/subscriptions/overview");
  const row = overview.body.clients.find((c) => c.id === oldClient.id);
  assert.equal(row.package_details.price_egp, 4444);
  assert.equal(row.package_details.duration_days, 60);
});

test("a hidden package leaves the public list, a used one cannot be deleted, bad input is refused", async () => {
  await asCoach("POST", "/api/v1/admin-settings/packages", draft({ active: false }));
  const publicList = await app.request("GET", "/api/v1/public/settings");
  assert.ok(!publicList.body.packages.some((p) => p.id === PACKAGE));

  const refused = await asCoach("DELETE", `/api/v1/admin-settings/packages/${PACKAGE}`);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.ok(getPackages().some((p) => p.id === PACKAGE));

  for (const bad of [{ price_egp: 0 }, { checkin_interval_days: 61 }, { tier: "ELITE" }, { duration_months: 0 }]) {
    const out = await asCoach("POST", "/api/v1/admin-settings/packages", draft(bad));
    assert.equal(out.status, 400, `${JSON.stringify(bad)} ${out.status}`);
  }
  const asClient = await app.request("POST", "/api/v1/admin-settings/packages", { token: tokenFor(oldClient), body: draft() });
  assert.equal(asClient.status, 403);
});

test("saved settings survive a restart and seeding does not overwrite them", async () => {
  const save = await asCoach("POST", "/api/v1/admin-settings/system", { coachName: "S3A Coach", instapayAddress: "s3a@test", notASetting: "x" });
  assert.equal(save.status, 200, JSON.stringify(save.body));
  resetAppSettingsCache();
  await loadAppSettings({ force: true });
  assert.equal(getSystemSettings().coachName, "S3A Coach");
  assert.equal(getSystemSettings().instapayAddress, "s3a@test");
  assert.equal(getSystemSettings().notASetting, undefined);
  assert.ok(getPackages().some((p) => p.id === PACKAGE));
});

test("the public settings answer a visitor with the public fields only", async () => {
  await asCoach("POST", "/api/v1/admin-settings/system", { instapayAddress: "karim@instapay", bankDetails: "بنك - 1000XXXXXXXX" });
  const out = await app.request("GET", "/api/v1/public/settings");
  assert.equal(out.status, 200);
  assert.deepEqual(Object.keys(out.body).sort(), [
    "bankDetails", "brandTitle", "coachName", "coachTitle", "instapayAddress",
    "packages", "paymentInstructions", "success", "whatsappNumber",
  ]);
  assert.equal(out.body.instapayAddress, "");
  assert.equal(out.body.bankDetails, "");
  assert.deepEqual(stripPlaceholders({ instapayAddress: "real@instapay", bankDetails: "IBAN 1" }), { instapayAddress: "real@instapay", bankDetails: "IBAN 1" });
});

test("stored legacy codes resolve by tier and never fail", () => {
  const read = (code) => resolvePackageFrom(code, DEFAULT_PACKAGES);
  assert.equal(read("MAX").id, "MAX_3_PLUS_1");
  assert.equal(read("3_MONTHS_MAX").tier, "MAX");
  assert.equal(read("MAX_1M_TRIAL").total_days, 30);
  assert.equal(read("ELITE_8M").id, "ELITE_6M_PLUS_2");
  for (const code of ["", null, "SOMETHING_OLD"]) {
    assert.equal(read(code).tier, "ELITE");
    assert.equal(read(code).checkin_interval_days, 14);
    assert.equal(resolveClientCadenceDays({ subscription_package: code }), 14);
  }
});

test("app_settings is backed up, and a backup made before it existed still restores", async () => {
  const data = await collectBackupData();
  assert.ok(data.appSettings.some((r) => r.key === "packages"));

  const key = "test-only-fake-backup-key-0123456789abcdef";
  const old = buildBackupPayload(Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, []])), "db_old");
  delete old.data.appSettings;
  delete old.table_counts.appSettings;
  const parsed = decryptAndParseBackup(encryptBackupPayload(zlib.gzipSync(Buffer.from(JSON.stringify(old))), { key }), { key });
  assert.deepEqual(parsed.data.appSettings, []);

  // The target already holds seeded settings: the restore goes ahead and leaves them alone.
  const touched = [];
  const models = Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, {
    count: async () => (t.key === "appSettings" ? 2 : 0),
    destroy: async () => touched.push(t.key),
    bulkCreate: async () => touched.push(t.key),
  }]));
  const counts = await restoreBackupData(parsed, { sequelize: { transaction: (fn) => fn({}) }, models });
  assert.equal(counts.appSettings, 0);
  assert.deepEqual(touched, []);
});
