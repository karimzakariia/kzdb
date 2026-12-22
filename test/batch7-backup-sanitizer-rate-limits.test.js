import test from "node:test";
import assert from "node:assert/strict";

// B38 item 2 SUPERSEDES B7-4: the owner decided (2026-12-17) that the
// backup is a complete operational copy of EVERY model table protected
// by whole-file AES-256-GCM encryption. Rate-limit rows, credentials,
// contacts and meal logs are therefore included; plaintext exposure is
// prevented by encryption, verified in batch38-backup-restore.

process.env.BACKUP_ENCRYPTION_KEY =
  process.env.BACKUP_ENCRYPTION_KEY || "test-only-fake-backup-key-0123456789abcdef";

const { BACKUP_TABLES, buildBackupPayload, encryptBackupPayload } = await import(
  "../src/api/services/backup.service.js"
);

function fullData() {
  const data = Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, []]));
  data.users = [
    {
      id: 1,
      client_code: "1001",
      email: "fake@example.com",
      password: "$2b$10$fakehashfakehashfakehashfakehashfakehashfakeha",
      phone_number: "01000000000",
    },
  ];
  data.rateLimits = [
    { id: 1, ip_address: "192.0.2.1", attempted_code: "1001", attempt_count: 3 },
  ];
  data.mealLogs = [{ id: 1, user_id: 1, action_id: "act_fake", meal_title: "Fake meal" }];
  data.deviceTokens = [{ id: 1, user_id: 1, client_code: "1001", token: "fake-token" }];
  return data;
}

test("B38: rate-limit rows are part of the complete operational backup", () => {
  const payload = buildBackupPayload(fullData(), "db_test");
  assert.equal(payload.data.rateLimits.length, 1);
  assert.equal(payload.table_counts.rateLimits, 1);
});

test("B38: credentials and contacts are retained for a working restore", () => {
  const payload = buildBackupPayload(fullData(), "db_test");
  assert.ok(payload.data.users[0].password.startsWith("$2b$"));
  assert.equal(payload.data.users[0].email, "fake@example.com");
  assert.equal(payload.data.users[0].phone_number, "01000000000");
});

test("B38: meal logs and device tokens are included", () => {
  const payload = buildBackupPayload(fullData(), "db_test");
  assert.equal(payload.data.mealLogs.length, 1);
  assert.equal(payload.data.deviceTokens.length, 1);
});

test("B38: none of the sensitive values appear in the encrypted bytes", () => {
  const payload = buildBackupPayload(fullData(), "db_test");
  const encrypted = encryptBackupPayload(Buffer.from(JSON.stringify(payload)));
  for (const secret of ["fake@example.com", "01000000000", "fake-token", "192.0.2.1"]) {
    assert.equal(encrypted.includes(Buffer.from(secret)), false, `${secret} leaked`);
  }
});

test.after(async () => {
  const sequelize = (await import("../src/api/config/database.js")).default;
  await sequelize.close().catch(() => {});
});
