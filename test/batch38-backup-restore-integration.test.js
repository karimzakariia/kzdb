import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

// B38 item 2 — full local restore drill on throwaway databases.
// Gated: runs only with B38_RESTORE_IT=1 against the local MariaDB,
// using fixed test database names (z_b38_src / z_b38_dst / z_b38_dst2)
// and fake data only. It drops and recreates those three databases.

const enabled = process.env.B38_RESTORE_IT === "1";
const require = createRequire(import.meta.url);
const mysql = require("mysql2/promise");

const FAKE_KEY = "test-only-fake-backup-key-0123456789abcdef";
const WRONG_KEY = "test-only-fake-wrong-key-0123456789abcdef0";
const SRC = "z_b38_src";
const DST = "z_b38_dst";
const DST2 = "z_b38_dst2";

async function rootConnection() {
  return mysql.createConnection({ host: "127.0.0.1", user: "root" });
}

async function recreateDb(conn, name) {
  await conn.query(`DROP DATABASE IF EXISTS ${name}`);
  await conn.query(
    `CREATE DATABASE ${name} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await conn.query(`GRANT ALL PRIVILEGES ON ${name}.* TO 'ztest'@'%'`);
  await conn.query(`GRANT ALL PRIVILEGES ON ${name}.* TO 'ztest'@'127.0.0.1'`).catch(() => {});
}

async function tableCounts(conn, db) {
  const [tables] = await conn.query(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? ORDER BY 1",
    [db]
  );
  const counts = {};
  for (const { t } of tables) {
    const [[row]] = await conn.query(`SELECT COUNT(*) AS c FROM ${db}.${t}`);
    counts[t] = Number(row.c);
  }
  return counts;
}

function runRestore(args, envOverrides = {}) {
  return spawnSync(
    process.execPath,
    ["scripts/maintenance/restore-backup.js", ...args],
    {
      cwd: path.resolve(path.dirname(new URL(import.meta.url).pathname), ".."),
      env: {
        ...process.env,
        DB_HOST: "127.0.0.1",
        DB_USER: "ztest",
        DB_PASSWORD: "ztest-local-2026",
        BACKUP_ENCRYPTION_KEY: FAKE_KEY,
        NODE_ENV: "test",
        ...envOverrides,
      },
      encoding: "utf8",
    }
  );
}

let drillSequelize = null;
let drillConn = null;
test.after(async () => {
  if (drillSequelize) await drillSequelize.close().catch(() => {});
  if (drillConn) await drillConn.end().catch(() => {});
});

test(
  "B38 drill: full backup -> isolated restore -> counts, hashes, negatives",
  { skip: !enabled && "set B38_RESTORE_IT=1 with local MariaDB running" },
  async () => {
    const conn = await rootConnection();
    drillConn = conn;
    for (const db of [SRC, DST, DST2]) await recreateDb(conn, db);
    await conn.query("FLUSH PRIVILEGES");

    process.env.DB_NAME = SRC;
    process.env.DB_USER = "ztest";
    process.env.DB_PASSWORD = "ztest-local-2026";
    process.env.DB_HOST = "127.0.0.1";
    process.env.BACKUP_ENCRYPTION_KEY = FAKE_KEY;

    const sequelize = (await import("../src/api/config/database.js")).default;
    drillSequelize = sequelize;
    const m = await import("../src/api/models/index.js");
    const backup = await import("../src/api/services/backup.service.js");

    await sequelize.sync();
    const srcTables = await tableCounts(conn, SRC);
    assert.equal(Object.keys(srcTables).length, 13, "source schema has 13 tables");

    // ---- seed fake operational data in every table ----
    const user = await m.User.create({
      client_code: "9001",
      phone_number: "01000000001",
      email: "fake1@example.com",
      password: "$2b$10$fakehashfakehashfakehashfakehashfakehashfakeha",
      full_name: "Fake One",
    });
    const user2 = await m.User.create({
      client_code: "9002",
      phone_number: "01000000002",
      email: "fake2@example.com",
      password: "$2b$10$fakehashfakehashfakehashfakehashfakehashfakehb",
      full_name: "Fake Two",
    });
    const program = await m.Program.create({
      user_id: user.id,
      program_data: { client: { name: "Fake One", allergies: ["PEANUT"] }, coach_notes: "fake" },
      status: "PUBLISHED",
    });
    await m.IntakeSubmission.create({
      user_id: user.id,
      answers: { conditions: ["fake-condition"], weight_kg: 80 },
      coach_notes: "fake intake note",
    });
    await m.CheckinSubmission.create({
      user_id: user.id,
      week_number: 1,
      daily_weights_kg: [80, 79.8],
      average_weight_kg: 79.9,
      biofeedback: { sleep: 7 },
      analysis_output: { verdict: "fake" },
      adapted_program_id: program.id,
      coach_notes: "fake checkin note",
    });
    await m.ProgressPhoto.create({
      user_id: user.id,
      week_number: 1,
      pose: "FRONT",
      photo_url: "progress_photos/9001/front.jpg",
      notes: "fake photo note",
    });
    await m.WorkoutLog.create({
      user_id: user.id,
      program_id: program.id,
      week_number: 1,
      day_number: 1,
      session_title: "Fake session",
      notes: "fake workout note",
    });
    for (let i = 1; i <= 3; i++) {
      await m.MealLog.create({
        user_id: user.id,
        action_id: `act_fake_${i}`,
        day_number: 1,
        week_number: 1,
        meal_id: `meal_${i}`,
        meal_title: `Fake meal ${i}`,
        completed: true,
      });
    }
    await m.Order.create({
      id: "ORD-FAKE-1",
      client_id: user.id,
      customer_name: "Fake One",
      phone_number: "01000000001",
      package_tier: "ELITE",
      payment_method: "INSTAPAY",
      amount_paid: 1000,
      payment_status: "COMPLETED",
    });
    await m.NutritionPlan.create({
      user_id: user.id,
      target_calories: 2000,
      protein_grams: 150,
      carbs_grams: 200,
      fats_grams: 60,
      meals_data: [{ title: "Fake meal" }],
    });
    await m.WorkoutPlan.create({
      user_id: user.id,
      split_name: "Fake split",
      schedule_data: { days: [] },
    });
    await m.Notification.create({
      user_id: user.id,
      client_code: "9001",
      title: "Fake notification",
      body: "Fake body",
    });
    await m.DeviceToken.create({
      user_id: user.id,
      client_code: "9001",
      token: "fake-device-token",
      platform: "android",
    });
    await m.RateLimitLog.create({
      ip_address: "192.0.2.1",
      attempted_code: "9001",
      attempt_count: 2,
    });
    void user2;

    const srcCounts = await tableCounts(conn, SRC);
    const srcTotal = Object.values(srcCounts).reduce((a, b) => a + b, 0);
    console.log("B38 drill source counts:", JSON.stringify(srcCounts), "total", srcTotal);

    // ---- fake photos on disk ----
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "b38-drill-"));
    const uploadsDir = path.join(workDir, "uploads");
    const photoFiles = {
      "9001/front.jpg": Buffer.from("fake-jpeg-front-".repeat(64)),
      "9001/side.jpg": Buffer.from("fake-jpeg-side-".repeat(64)),
      "9002/front.jpg": Buffer.from("fake-jpeg-two-".repeat(64)),
    };
    for (const [rel, content] of Object.entries(photoFiles)) {
      const p = path.join(uploadsDir, "progress_photos", rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, content);
    }
    const srcHashes = Object.fromEntries(
      Object.entries(photoFiles).map(([rel, content]) => [
        rel,
        crypto.createHash("sha256").update(content).digest("hex"),
      ])
    );

    // ---- full backup ----
    const dbDir = path.join(workDir, "backups-db");
    const photosDir = path.join(workDir, "backups-photos");
    const manifestPath = path.join(workDir, "backup-manifest.json");
    const entry = await backup.performFullBackup("B38_DRILL", {
      manifestPath,
      db: { outputDir: dbDir },
      photos: { outputDir: photosDir, uploadsDir },
    });
    assert.equal(entry.status, "SUCCESS");
    assert.deepEqual(fs.readdirSync(dbDir), [entry.db.fileName], "no temp files in db dir");
    assert.deepEqual(
      fs.readdirSync(photosDir),
      [entry.photos.fileName],
      "no plaintext/temp files in photos dir"
    );
    const dbBytes = fs.readFileSync(entry.db.filePath);
    for (const secret of ["fake1@example.com", "01000000001", "fake-condition", "fake-device-token"]) {
      assert.equal(dbBytes.includes(Buffer.from(secret)), false, `${secret} in plaintext`);
    }
    const photoBytes = fs.readFileSync(entry.photos.archivePath);
    assert.equal(photoBytes.includes(Buffer.from("fake-jpeg-front")), false);

    // ---- restore into the empty target via the script ----
    const photosTarget = path.join(workDir, "restored-uploads");
    const restoreRun = runRestore([
      "--db-file", entry.db.filePath,
      "--photos-file", entry.photos.archivePath,
      "--target-db", DST,
      "--photos-target-dir", photosTarget,
    ]);
    console.log(restoreRun.stdout);
    assert.equal(restoreRun.status, 0, restoreRun.stderr);

    const dstCounts = await tableCounts(conn, DST);
    console.log("B38 drill target counts:", JSON.stringify(dstCounts));
    assert.equal(Object.keys(dstCounts).length, 13, "target schema has 13 tables");
    assert.deepEqual(dstCounts, srcCounts, "every table row count matches source");

    const [[restoredUser]] = await conn.query(
      `SELECT password, email, phone_number FROM ${DST}.users WHERE client_code = '9001'`
    );
    assert.equal(restoredUser.email, "fake1@example.com");
    assert.equal(restoredUser.phone_number, "01000000001");
    assert.ok(restoredUser.password.startsWith("$2b$10$fakehash"));
    const [[intake]] = await conn.query(`SELECT answers FROM ${DST}.intake_submissions`);
    const answers = typeof intake.answers === "string" ? JSON.parse(intake.answers) : intake.answers;
    assert.deepEqual(answers.conditions, ["fake-condition"]);
    const [[orphans]] = await conn.query(
      `SELECT
         (SELECT COUNT(*) FROM ${DST}.meal_logs ml LEFT JOIN ${DST}.users u ON u.id = ml.user_id WHERE u.id IS NULL) +
         (SELECT COUNT(*) FROM ${DST}.workout_logs wl LEFT JOIN ${DST}.programs p ON p.id = wl.program_id WHERE wl.program_id IS NOT NULL AND p.id IS NULL) +
         (SELECT COUNT(*) FROM ${DST}.checkin_submissions cs LEFT JOIN ${DST}.programs p ON p.id = cs.adapted_program_id WHERE cs.adapted_program_id IS NOT NULL AND p.id IS NULL)
       AS c`
    );
    assert.equal(Number(orphans.c), 0, "zero FK orphans");

    let verifiedHashes = 0;
    for (const [rel, hash] of Object.entries(srcHashes)) {
      const restored = fs.readFileSync(path.join(photosTarget, "progress_photos", rel));
      assert.equal(crypto.createHash("sha256").update(restored).digest("hex"), hash);
      verifiedHashes++;
    }
    console.log(`B38 drill photos verified: ${verifiedHashes}/${Object.keys(srcHashes).length}`);

    // ---- negative 1: wrong key writes nothing ----
    const wrongKeyRun = runRestore(
      ["--db-file", entry.db.filePath, "--target-db", DST2],
      { BACKUP_ENCRYPTION_KEY: WRONG_KEY }
    );
    assert.notEqual(wrongKeyRun.status, 0, "wrong key must fail");
    const dst2Counts = await tableCounts(conn, DST2);
    assert.equal(
      Object.values(dst2Counts).reduce((a, b) => a + b, 0),
      0,
      "wrong-key restore wrote zero rows"
    );

    // ---- negative 2: tampered file fails ----
    const tamperedPath = path.join(workDir, "tampered.json.gz");
    const tampered = Buffer.from(dbBytes);
    tampered[tampered.length - 5] ^= 0xff;
    fs.writeFileSync(tamperedPath, tampered);
    const tamperedRun = runRestore([
      "--db-file", tamperedPath,
      "--target-db", DST2,
      "--dry-run",
    ]);
    assert.notEqual(tamperedRun.status, 0, "tampered file must fail");

    // ---- negative 3: non-test target and production are refused ----
    const nonTestRun = runRestore([
      "--db-file", entry.db.filePath,
      "--target-db", "z",
      "--dry-run",
    ]);
    assert.notEqual(nonTestRun.status, 0, "non-test target must be refused");
    assert.match(nonTestRun.stderr + nonTestRun.stdout, /not a test database/);
    const prodRun = runRestore(
      ["--db-file", entry.db.filePath, "--target-db", DST2, "--dry-run"],
      { NODE_ENV: "production" }
    );
    assert.notEqual(prodRun.status, 0, "production restore must be refused");
    assert.match(prodRun.stderr + prodRun.stdout, /production/);

    // ---- negative 4: broken source table fails the backup loudly ----
    const dbFilesBefore = fs.readdirSync(dbDir).length;
    await conn.query(`RENAME TABLE ${SRC}.meal_logs TO ${SRC}.meal_logs_broken`);
    try {
      await assert.rejects(
        () =>
          backup.performFullBackup("B38_DRILL_BROKEN", {
            manifestPath,
            db: { outputDir: dbDir },
            photos: { outputDir: photosDir, uploadsDir },
          }),
        /meal_logs/
      );
    } finally {
      await conn.query(`RENAME TABLE ${SRC}.meal_logs_broken TO ${SRC}.meal_logs`);
    }
    assert.equal(fs.readdirSync(dbDir).length, dbFilesBefore, "no partial backup file written");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.backups[0].status, "FAILED", "failure recorded in manifest");
    assert.equal(manifest.backups[1].status, "SUCCESS");

    await sequelize.close();
    await conn.query(`DROP DATABASE IF EXISTS ${DST2}`);
    await conn.end();
    console.log(
      `B38 drill summary: tables 13/13, rows ${srcTotal}/${srcTotal}, ` +
        `photos ${verifiedHashes}/${verifiedHashes} hashes, orphans 0, negatives 4/4`
    );
  }
);
