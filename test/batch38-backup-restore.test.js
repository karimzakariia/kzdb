import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

// B38 item 2: full operational encrypted backup + isolated restore.
// Owner decision (2026-12-17): the backup is a COMPLETE operational copy
// (password hashes, phones, emails, health data, meal logs) protected by
// whole-file AES-256-GCM encryption with a strong key. No redaction.

process.env.BACKUP_ENCRYPTION_KEY =
  process.env.BACKUP_ENCRYPTION_KEY || "test-only-fake-backup-key-0123456789abcdef";

const backup = await import("../src/api/services/backup.service.js");
const models = await import("../src/api/models/index.js");
const { findInsecureProductionSecrets } = await import(
  "../src/api/config/productionSecretsGuard.js"
);
const restore = await import("../src/api/services/backupRestore.service.js");

const {
  BACKUP_TABLES,
  BACKUP_ENCRYPTION_KEY_MIN_LENGTH,
  collectBackupData,
  buildBackupPayload,
  writeFileAtomic,
  encryptBackupPayload,
  decryptBackupPayload,
  performDatabaseBackup,
} = backup;

test("B38: backup registry covers every Sequelize model table, meal logs included", () => {
  const modelTables = Object.values(models)
    .filter((m) => m && m.rawAttributes && m.tableName)
    .map((m) => m.tableName);
  const uniqueModelTables = [...new Set(modelTables)].sort();
  const backupTables = BACKUP_TABLES.map((t) => t.tableName).sort();
  assert.deepEqual(backupTables, uniqueModelTables);
  assert.ok(backupTables.includes("meal_logs"), "meal_logs must be backed up");
  assert.equal(BACKUP_TABLES.length, 14); // step 3 added app_settings
});

test("B38: a failing table fails the whole collection loudly, naming the table", async () => {
  const sources = [
    { key: "users", tableName: "users", findAll: async () => [{ id: 1 }] },
    {
      key: "mealLogs",
      tableName: "meal_logs",
      findAll: async () => {
        throw new Error("Table 'z.meal_logs' doesn't exist");
      },
    },
  ];
  await assert.rejects(
    () => collectBackupData(sources),
    /meal_logs/,
    "table failure must propagate instead of becoming an empty table"
  );
});

test("B38: full payload keeps sensitive fields (encrypted file is the protection)", () => {
  const data = Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, []]));
  data.users = [
    {
      id: 1,
      client_code: "1001",
      password: "$2b$10$fakehashfakehashfakehashfakehashfakehashfakeha",
      email: "fake@example.com",
      phone_number: "01000000000",
    },
  ];
  data.intakes = [{ id: 1, user_id: 1, answers: { conditions: ["fake"] }, coach_notes: "fake note" }];
  data.mealLogs = [{ id: 1, user_id: 1, action_id: "act_fake", meal_title: "fake meal" }];
  const payload = buildBackupPayload(data, "db_test");
  assert.equal(payload.data.users[0].password, data.users[0].password);
  assert.equal(payload.data.users[0].email, "fake@example.com");
  assert.equal(payload.data.users[0].phone_number, "01000000000");
  assert.deepEqual(payload.data.intakes[0].answers, { conditions: ["fake"] });
  assert.equal(payload.data.mealLogs.length, 1);
  assert.equal(payload.table_counts.mealLogs, 1);
  assert.equal(payload.table_counts.users, 1);
  for (const t of BACKUP_TABLES) {
    assert.ok(Array.isArray(payload.data[t.key]), `${t.key} present in payload`);
  }
});

test("B38: database backup writes atomically and leaves no temp file behind", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b38-backup-"));
  const sources = BACKUP_TABLES.map((t) => ({
    key: t.key,
    tableName: t.tableName,
    findAll: async () => (t.key === "users" ? [{ id: 7, password: "fake-hash" }] : []),
  }));
  const result = await performDatabaseBackup({ outputDir: dir, sources });
  assert.equal(result.success, true);
  const files = fs.readdirSync(dir);
  assert.deepEqual(files, [result.fileName], "exactly one final file, no temp leftovers");
  // The file on disk is ciphertext: the fake hash must not appear in plaintext.
  const raw = fs.readFileSync(result.filePath);
  assert.equal(raw.includes(Buffer.from("fake-hash")), false);
  const payload = JSON.parse(zlib.gunzipSync(decryptBackupPayload(raw)).toString("utf8"));
  assert.equal(payload.data.users[0].password, "fake-hash");
});

test("B38: failed database backup writes no file at all", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b38-backup-fail-"));
  const sources = BACKUP_TABLES.map((t) => ({
    key: t.key,
    tableName: t.tableName,
    findAll: async () => {
      if (t.key === "mealLogs") throw new Error("boom");
      return [];
    },
  }));
  await assert.rejects(() => performDatabaseBackup({ outputDir: dir, sources }), /meal_logs/);
  assert.deepEqual(fs.readdirSync(dir), [], "no partial or temp file may remain");
});

test("B38: writeFileAtomic replaces via rename and cleans its temp on failure", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "b38-atomic-"));
  const target = path.join(dir, "final.bin");
  writeFileAtomic(target, Buffer.from("v1"));
  writeFileAtomic(target, Buffer.from("v2-longer"));
  assert.equal(fs.readFileSync(target, "utf8"), "v2-longer");
  assert.deepEqual(fs.readdirSync(dir), ["final.bin"]);
  // Failure: target is an existing directory, rename must fail and temp be cleaned.
  const dirTarget = path.join(dir, "subdir");
  fs.mkdirSync(dirTarget);
  assert.throws(() => writeFileAtomic(dirTarget, Buffer.from("x")));
  assert.deepEqual(fs.readdirSync(dir).sort(), ["final.bin", "subdir"]);
});

test("B38: wrong key and tampered ciphertext both fail decryption", () => {
  const plain = Buffer.from("fake operational payload");
  const encrypted = encryptBackupPayload(plain, { key: "test-only-fake-key-A-0123456789abcdef" });
  assert.deepEqual(
    decryptBackupPayload(encrypted, { key: "test-only-fake-key-A-0123456789abcdef" }),
    plain
  );
  assert.throws(() =>
    decryptBackupPayload(encrypted, { key: "test-only-fake-key-B-0123456789abcdef" })
  );
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() =>
    decryptBackupPayload(tampered, { key: "test-only-fake-key-A-0123456789abcdef" })
  );
});

test("B38: production boot requires a strong BACKUP_ENCRYPTION_KEY", () => {
  assert.equal(BACKUP_ENCRYPTION_KEY_MIN_LENGTH, 32);
  const base = {
    NODE_ENV: "production",
    JWT_SECRET: "a".repeat(40),
    MEDICAL_ENCRYPTION_KEY: "b".repeat(40),
  };
  const missing = findInsecureProductionSecrets({ ...base });
  assert.ok(missing.some((p) => p.includes("BACKUP_ENCRYPTION_KEY")), "missing key flagged");
  const short = findInsecureProductionSecrets({ ...base, BACKUP_ENCRYPTION_KEY: "short" });
  assert.ok(short.some((p) => p.includes("BACKUP_ENCRYPTION_KEY")), "short key flagged");
  const placeholder = findInsecureProductionSecrets({
    ...base,
    BACKUP_ENCRYPTION_KEY: "REPLACE_WITH_RANDOM_64_HEX_CHARS",
  });
  assert.ok(placeholder.some((p) => p.includes("BACKUP_ENCRYPTION_KEY")), "placeholder flagged");
  const strong = findInsecureProductionSecrets({
    ...base,
    BACKUP_ENCRYPTION_KEY: "c".repeat(64),
  });
  assert.deepEqual(strong, []);
  // Local/test environments are not broken by the production rule.
  assert.deepEqual(findInsecureProductionSecrets({ NODE_ENV: "test" }), []);
  assert.deepEqual(findInsecureProductionSecrets({ NODE_ENV: "development" }), []);
});

test("B38: .env.example documents BACKUP_ENCRYPTION_KEY as a placeholder", () => {
  const example = fs.readFileSync(new URL("../.env.example", import.meta.url), "utf8");
  const line = example.split(/\r?\n/).find((l) => l.startsWith("BACKUP_ENCRYPTION_KEY="));
  assert.ok(line, "BACKUP_ENCRYPTION_KEY missing from .env.example");
  assert.match(line, /=REPLACE_WITH_/);
});

test("B38: restore refuses production and non-test targets without explicit confirmation", () => {
  const { assertRestoreAllowed } = restore;
  // Test target outside production: allowed.
  assert.doesNotThrow(() =>
    assertRestoreAllowed({ nodeEnv: "test", dbName: "z_b38_dst" })
  );
  // Production: refused even for a test-named database.
  assert.throws(
    () => assertRestoreAllowed({ nodeEnv: "production", dbName: "z_b38_dst" }),
    /production/i
  );
  // Non-test target outside production: refused.
  assert.throws(
    () => assertRestoreAllowed({ nodeEnv: "development", dbName: "z" }),
    /test/i
  );
  assert.throws(
    () => assertRestoreAllowed({ nodeEnv: "development", dbName: "z_production" }),
    /test/i
  );
  // Explicit confirmation naming the exact target unlocks a non-test target.
  assert.doesNotThrow(() =>
    assertRestoreAllowed({
      nodeEnv: "development",
      dbName: "z",
      confirmTargetName: "z",
    })
  );
  // A confirmation naming a different database does not unlock anything.
  assert.throws(() =>
    assertRestoreAllowed({
      nodeEnv: "development",
      dbName: "z",
      confirmTargetName: "something_else",
    })
  );
  // Production needs BOTH the production flag and the exact target name.
  assert.throws(() =>
    assertRestoreAllowed({
      nodeEnv: "production",
      dbName: "z",
      confirmTargetName: "z",
    })
  );
  assert.throws(() =>
    assertRestoreAllowed({
      nodeEnv: "production",
      dbName: "z",
      confirmProduction: true,
    })
  );
  assert.doesNotThrow(() =>
    assertRestoreAllowed({
      nodeEnv: "production",
      dbName: "z",
      confirmProduction: true,
      confirmTargetName: "z",
    })
  );
});

test("B38: restore payload validation rejects missing tables before any write", () => {
  const { decryptAndParseBackup } = restore;
  const key = "test-only-fake-key-A-0123456789abcdef";
  const incomplete = { version: "3.0.0", data: { users: [] } };
  const encrypted = encryptBackupPayload(
    zlib.gzipSync(Buffer.from(JSON.stringify(incomplete))),
    { key }
  );
  assert.throws(() => decryptAndParseBackup(encrypted, { key }), /mealLogs|missing/i);
  // Wrong key fails at decryption, before parsing or writing.
  const data = Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, []]));
  const good = encryptBackupPayload(
    zlib.gzipSync(Buffer.from(JSON.stringify(buildBackupPayload(data, "db_test")))),
    { key }
  );
  assert.throws(() =>
    decryptAndParseBackup(good, { key: "test-only-fake-key-B-0123456789abcdef" })
  );
  const parsed = decryptAndParseBackup(good, { key });
  assert.equal(parsed.version, "3.0.0");
});

test.after(async () => {
  const sequelize = (await import("../src/api/config/database.js")).default;
  await sequelize.close().catch(() => {});
});
