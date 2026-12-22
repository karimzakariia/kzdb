import test from "node:test";
import assert from "node:assert/strict";

// B38 item 2 SUPERSEDES B3-3: the owner decided (2026-12-17) that the
// backup is a complete operational copy protected by whole-file
// AES-256-GCM encryption, so coach notes and health data are KEPT in
// the payload — a restore must bring the service back exactly. The old
// redaction tests are replaced by retention tests; plaintext exposure
// is prevented by encryption, verified in batch38-backup-restore.

process.env.BACKUP_ENCRYPTION_KEY =
  process.env.BACKUP_ENCRYPTION_KEY || "test-only-fake-backup-key-0123456789abcdef";

const { BACKUP_TABLES, buildBackupPayload, encryptBackupPayload, decryptBackupPayload } =
  await import("../src/api/services/backup.service.js");

function emptyData() {
  return Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, []]));
}

function programWithNotes() {
  return {
    id: 1,
    user_id: 7,
    program_data: {
      client: { name: "Fake Client", allergies: ["PEANUT"] },
      medical_review_confirmation: { confirmed: true },
      coach_notes: "Fake coach note about a fake condition.",
      notes: "Fake free-text note.",
    },
  };
}

test("B38: coach notes are retained in the full operational payload", () => {
  const data = emptyData();
  data.programs = [programWithNotes()];
  const payload = buildBackupPayload(data, "db_test");
  assert.equal(
    payload.data.programs[0].program_data.coach_notes,
    "Fake coach note about a fake condition."
  );
});

test("B38: health fields inside program_data are retained for restore", () => {
  const data = emptyData();
  data.programs = [programWithNotes()];
  const payload = buildBackupPayload(data, "db_test");
  assert.deepEqual(payload.data.programs[0].program_data.client.allergies, ["PEANUT"]);
  assert.deepEqual(payload.data.programs[0].program_data.medical_review_confirmation, {
    confirmed: true,
  });
});

test("B38: retained notes never appear in the encrypted file bytes", () => {
  const data = emptyData();
  data.programs = [programWithNotes()];
  const payload = buildBackupPayload(data, "db_test");
  const encrypted = encryptBackupPayload(Buffer.from(JSON.stringify(payload)));
  assert.equal(encrypted.includes(Buffer.from("Fake coach note")), false);
  const decrypted = JSON.parse(decryptBackupPayload(encrypted).toString("utf8"));
  assert.equal(
    decrypted.data.programs[0].program_data.coach_notes,
    "Fake coach note about a fake condition."
  );
});

test("B38: a clean program round-trips unchanged", () => {
  const data = emptyData();
  const clean = { id: 2, user_id: 8, program_data: { client: { name: "Fake" } } };
  data.programs = [clean];
  const payload = buildBackupPayload(data, "db_test");
  assert.deepEqual(payload.data.programs[0], clean);
});

test.after(async () => {
  const sequelize = (await import("../src/api/config/database.js")).default;
  await sequelize.close().catch(() => {});
});
