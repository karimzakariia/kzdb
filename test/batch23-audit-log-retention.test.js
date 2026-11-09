// B23-28: audit-log retention, 12 months (365 days).
// Audit logs are one JSONL file per day in backups/audit/ (audit-YYYY-MM-DD.log).
// cleanOldAuditLogs deletes files whose FILENAME date is strictly older than
// today - 365 days. Tests use fs.mkdtemp temp dirs only and NEVER touch the
// real backups/audit/ dir — except case 7, which asserts the AUDIT_LOG_PRUNED
// event lands in today's real file (the same pattern the tier-1 audit test
// uses when it writes TEST_ADMIN_ACTION there).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import sequelize from '../src/api/config/database.js';
import {
  cleanOldAuditLogs,
  AUDIT_LOG_RETENTION_DAYS,
  readRecentAuditEvents,
} from '../src/api/services/auditLog.service.js';
import {
  runDailyPurgeNow,
  pruneAuditLogsStep,
} from '../src/api/services/deletionLifecycle.service.js';

// Standing rule: a test file that pulls in the Sequelize models registers ONE
// close hook before any setup, so the pool never hangs the run.
test.after(async () => {
  await sequelize.close().catch(() => {});
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const realAuditDir = path.join(repoRoot, 'backups', 'audit');

// Snapshot of the real audit dir before any test runs — the isolation pin
// (last test) proves no pre-existing real audit file disappeared.
const realDirBefore = fs.existsSync(realAuditDir)
  ? new Set(fs.readdirSync(realAuditDir))
  : new Set();

function utcDateStr(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return d.toISOString().split('T')[0];
}
const todayStr = () => new Date().toISOString().split('T')[0];

function makeTmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b23-28-audit-'));
  assert.ok(dir.startsWith(os.tmpdir()), 'temp dir must live under the OS temp dir');
  assert.notEqual(path.resolve(dir), path.resolve(realAuditDir), 'temp dir must never be the real audit dir');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeAuditFile(dir, dateStr, content = '{"event":"OLD"}\n') {
  fs.writeFileSync(path.join(dir, `audit-${dateStr}.log`), content, 'utf-8');
}

test('B23-28: retention constant is 365 days (12 months, the owner-locked decision)', () => {
  assert.equal(AUDIT_LOG_RETENTION_DAYS, 365);
});

test('B23-28 THE PROOF: 400-day-old file deleted; 364-day, exactly-365-day and today survive', (t) => {
  const dir = makeTmpDir(t);
  writeAuditFile(dir, utcDateStr(400));
  writeAuditFile(dir, utcDateStr(364));
  writeAuditFile(dir, utcDateStr(365));
  writeAuditFile(dir, todayStr());

  const deleted = cleanOldAuditLogs(365, dir);

  assert.equal(deleted, 1, 'exactly one file (the 400-day-old one) must be deleted');
  assert.equal(fs.existsSync(path.join(dir, `audit-${utcDateStr(400)}.log`)), false);
  assert.equal(fs.existsSync(path.join(dir, `audit-${utcDateStr(364)}.log`)), true);
  assert.equal(fs.existsSync(path.join(dir, `audit-${utcDateStr(365)}.log`)), true, 'a file dated exactly 365 days ago survives its anniversary day (strict less-than)');
  assert.equal(fs.existsSync(path.join(dir, `audit-${todayStr()}.log`)), true, "today's file is never deleted");
});

test("B23-28: today's file alone survives the purge (returns 0)", (t) => {
  const dir = makeTmpDir(t);
  writeAuditFile(dir, todayStr());
  assert.equal(cleanOldAuditLogs(365, dir), 0);
  assert.equal(fs.existsSync(path.join(dir, `audit-${todayStr()}.log`)), true);
});

test('B23-28: non-audit files in the dir are left alone', (t) => {
  const dir = makeTmpDir(t);
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'do not touch', 'utf-8');
  fs.writeFileSync(path.join(dir, 'random.log'), 'do not touch', 'utf-8');
  fs.writeFileSync(path.join(dir, 'audit-badname.log'), 'do not touch', 'utf-8');
  writeAuditFile(dir, utcDateStr(400));

  const deleted = cleanOldAuditLogs(365, dir);

  assert.equal(deleted, 1, 'only the old audit file is deleted');
  assert.equal(fs.existsSync(path.join(dir, 'notes.txt')), true);
  assert.equal(fs.existsSync(path.join(dir, 'random.log')), true);
  assert.equal(fs.existsSync(path.join(dir, 'audit-badname.log')), true);
});

test('B23-28: a name that does not parse as a real date is left alone (fail-closed)', (t) => {
  const dir = makeTmpDir(t);
  // Matches the audit-YYYY-MM-DD.log shape but 13 is not a month and
  // 2025-02-30 is not a day — neither can be dated, so neither is deleted.
  fs.writeFileSync(path.join(dir, 'audit-2025-13-45.log'), 'do not touch', 'utf-8');
  fs.writeFileSync(path.join(dir, 'audit-2025-02-30.log'), 'do not touch', 'utf-8');
  fs.writeFileSync(path.join(dir, 'audit-not-a-date.log'), 'do not touch', 'utf-8');
  writeAuditFile(dir, utcDateStr(400));

  const deleted = cleanOldAuditLogs(365, dir);

  assert.equal(deleted, 1, 'only the genuinely old, parseable audit file is deleted');
  assert.equal(fs.existsSync(path.join(dir, 'audit-2025-13-45.log')), true);
  assert.equal(fs.existsSync(path.join(dir, 'audit-2025-02-30.log')), true);
  assert.equal(fs.existsSync(path.join(dir, 'audit-not-a-date.log')), true);
});

test('B23-28: missing audit dir returns 0 and never throws', () => {
  const missing = path.join(os.tmpdir(), `b23-28-missing-${Date.now()}`);
  assert.equal(fs.existsSync(missing), false);
  assert.equal(cleanOldAuditLogs(365, missing), 0);
});

test('B23-28: runDailyPurgeNow return object carries the audit prune count', async (t) => {
  const dir = makeTmpDir(t);
  writeAuditFile(dir, utcDateStr(400));
  writeAuditFile(dir, todayStr());

  // The daily purge is NOT called with its real account/backup steps here:
  // purgeExpiredDeletedAccounts would purge real deactivated users and
  // cleanOldBackupsFromDisk would delete real old backup files while other
  // test files run in parallel (the stage-2 test asserts purge_count >= 1
  // on its own 95-day-old user; the backup test asserts its 400-day dummy
  // exists before cleanup). The audit step is the real one, on a temp dir.
  const result = await runDailyPurgeNow({
    purgeAccounts: async () => ({ purged_count: 0, financial_records_retained: 0, related_records_deleted: 0, photo_files_deleted: 0 }),
    pruneBackups: () => 0,
    pruneAudit: () => pruneAuditLogsStep({ dir }),
  });

  assert.equal(result.pruned_audit_logs, 1, 'the audit prune count flows into the daily-purge return object');
  assert.equal(result.pruned_backups, 0);
  assert.equal(result.purge.purged_count, 0);
  assert.equal(fs.existsSync(path.join(dir, `audit-${utcDateStr(400)}.log`)), false);
  assert.equal(fs.existsSync(path.join(dir, `audit-${todayStr()}.log`)), true);
});

test('B23-28: the purge records an AUDIT_LOG_PRUNED event with the deleted count in today\'s file', (t) => {
  const dir = makeTmpDir(t);
  writeAuditFile(dir, utcDateStr(400));
  writeAuditFile(dir, utcDateStr(500));

  const beforeIso = new Date().toISOString();
  const pruned = pruneAuditLogsStep({ dir });

  assert.equal(pruned, 2);
  const recent = readRecentAuditEvents({ limit: 50 });
  const mine = recent.filter(
    (e) => e.event === 'AUDIT_LOG_PRUNED'
      && e.timestamp >= beforeIso
      && e.details && e.details.pruned_count === 2
  );
  assert.equal(mine.length, 1, 'exactly one AUDIT_LOG_PRUNED event for this run must be in today\'s file');
  assert.equal(mine[0].details.retention_days, 365);
});

test('B23-28 ISOLATION PIN: no real audit file disappeared and no stray file appeared in backups/audit/', () => {
  const after = fs.existsSync(realAuditDir) ? new Set(fs.readdirSync(realAuditDir)) : new Set();
  for (const f of realDirBefore) {
    assert.ok(after.has(f), `real audit file ${f} must survive the test run`);
  }
  for (const f of after) {
    if (!realDirBefore.has(f)) {
      assert.equal(f, `audit-${todayStr()}.log`, `no new file may appear in the real audit dir except today's log, found ${f}`);
    }
  }
});
