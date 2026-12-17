#!/usr/bin/env node

/**
 * Z Coaching — isolated restore of a full operational backup (B38).
 *
 * Usage:
 *   BACKUP_ENCRYPTION_KEY=... DB_HOST=127.0.0.1 DB_USER=... DB_PASSWORD=... \
 *   node scripts/maintenance/restore-backup.js \
 *     --db-file backups/db/db_<timestamp>.json.gz \
 *     --photos-file backups/photos/photos_<timestamp>.tar.gz.enc \
 *     --target-db z_b38_dst \
 *     --photos-target-dir /path/to/restore-uploads
 *
 * Safety:
 * - Refuses production unless --i-understand-production AND
 *   --confirm-target=<exact db name> are both given.
 * - Refuses a non-test target database unless --confirm-target names
 *   it exactly.
 * - BACKUP_ENCRYPTION_KEY must be set explicitly (no ephemeral key);
 *   decryption + full validation happen before any write.
 * - --dry-run decrypts and validates only; writes nothing.
 * - The target schema is created with sequelize.sync() (no alter, no
 *   drop) and the target tables must be empty unless
 *   --allow-non-empty is given.
 */

import fs from "fs";
import path from "path";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      args[arg.slice(2, eq)] = arg.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      args[arg.slice(2)] = argv[++i];
    } else {
      args[arg.slice(2)] = true;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dbFile = args["db-file"];
  const photosFile = args["photos-file"];
  const targetDb = args["target-db"];
  const photosTargetDir = args["photos-target-dir"];
  const dryRun = args["dry-run"] === true;

  if (!dbFile || !targetDb) {
    console.error(
      "Usage: restore-backup.js --db-file <file> --target-db <name> " +
        "[--photos-file <file> --photos-target-dir <dir>] [--dry-run] " +
        "[--confirm-target=<name>] [--i-understand-production] [--allow-non-empty]"
    );
    process.exit(2);
  }
  if (photosFile && !photosTargetDir) {
    console.error("--photos-file requires --photos-target-dir");
    process.exit(2);
  }
  if (!process.env.BACKUP_ENCRYPTION_KEY) {
    console.error(
      "Restore refused: BACKUP_ENCRYPTION_KEY must be set explicitly for a restore"
    );
    process.exit(2);
  }

  // Point the model layer at the target database BEFORE importing it.
  process.env.DB_NAME = targetDb;

  const { assertRestoreAllowed, decryptAndParseBackup, restoreBackupData, restorePhotosArchive } =
    await import("../../src/api/services/backupRestore.service.js");
  const { BACKUP_TABLES } = await import("../../src/api/services/backup.service.js");

  assertRestoreAllowed({
    nodeEnv: process.env.NODE_ENV,
    dbName: targetDb,
    confirmProduction: args["i-understand-production"] === true,
    confirmTargetName: typeof args["confirm-target"] === "string" ? args["confirm-target"] : null,
  });

  // Decrypt and validate everything before any write.
  const payload = decryptAndParseBackup(fs.readFileSync(dbFile));
  console.log(`Backup ${payload.backup_id} (version ${payload.version}) decrypted and validated.`);
  if (payload.legacy_missing_tables) {
    console.warn(
      `WARNING: legacy backup is missing tables (${payload.legacy_missing_tables.join(", ")}); ` +
        "they will restore as empty. Pre-3.0.0 backups may also be redacted."
    );
  }
  for (const t of BACKUP_TABLES) {
    console.log(`  ${t.tableName}: ${payload.data[t.key].length} rows`);
  }

  if (dryRun) {
    if (photosFile) {
      // Validate the photos archive decrypts; extract nowhere.
      const { decryptBackupPayload } = await import("../../src/api/services/backup.service.js");
      decryptBackupPayload(fs.readFileSync(photosFile));
      console.log("Photos archive decrypted successfully (dry run, nothing extracted).");
    }
    console.log("Dry run complete: nothing was written.");
    return;
  }

  const sequelize = (await import("../../src/api/config/database.js")).default;
  const modelsModule = await import("../../src/api/models/index.js");
  const models = Object.fromEntries(BACKUP_TABLES.map((t) => [t.key, t.model]));
  void modelsModule;

  await sequelize.authenticate();
  await sequelize.sync(); // create missing tables only; never alter or drop

  const counts = await restoreBackupData(payload, {
    sequelize,
    models,
    allowNonEmpty: args["allow-non-empty"] === true,
  });
  const totalRows = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(
    `Database restore complete: ${BACKUP_TABLES.length} tables, ${totalRows} rows into ${targetDb}.`
  );

  if (photosFile) {
    const result = await restorePhotosArchive(fs.readFileSync(photosFile), {
      targetDir: path.resolve(photosTargetDir),
    });
    console.log(
      `Photos restore complete: ${result.verified}/${result.files} files fingerprint-verified ` +
        `(${result.totalBytes} bytes) under ${path.resolve(photosTargetDir)}.`
    );
  }

  await sequelize.close();
}

main().catch((err) => {
  console.error("Restore failed:", err.message);
  process.exit(1);
});
