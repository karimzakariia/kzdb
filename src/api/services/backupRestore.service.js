import fs from "fs";
import path from "path";
import zlib from "zlib";
import crypto from "crypto";
import { spawn } from "child_process";
import { BACKUP_TABLES, decryptBackupPayload } from "./backup.service.js";

/**
 * B38 item 2 — isolated restore for the full operational backup.
 *
 * Safety rules (all enforced before any write):
 * - Production is refused unless BOTH confirmProduction is set AND the
 *   operator typed the exact target database name.
 * - A non-test target database is refused unless the operator typed its
 *   exact name. Test targets are names containing "test" or a batch /
 *   sim / ci marker (z_b38_dst, z_test, ...). The production name "z"
 *   and anything like "z_production" are NOT test targets.
 * - The file is decrypted (AES-256-GCM authentication rejects a wrong
 *   key or any tampering) and fully validated — every registry table
 *   present as an array, counts matching the header — before the first
 *   row is written.
 * - Rows are inserted in foreign-key order inside ONE transaction; any
 *   failure rolls the whole restore back.
 * - The target must be empty unless allowNonEmpty is explicitly set.
 * - Photos are extracted only after every archive entry passes a path
 *   check, then each file's sha256 is verified against the manifest
 *   embedded in the (encrypted) archive.
 */

const TEST_DB_PATTERN = /(test|_b\d+(_|$)|_sim(_|\d|$)|_ci(_|$))/i;

export function isTestDatabaseName(dbName) {
  return TEST_DB_PATTERN.test(String(dbName || ""));
}

export function assertRestoreAllowed({
  nodeEnv = process.env.NODE_ENV,
  dbName,
  confirmProduction = false,
  confirmTargetName = null,
} = {}) {
  if (!dbName) {
    throw new Error("Restore refused: no target database name given");
  }
  const nameConfirmed = confirmTargetName !== null && confirmTargetName === dbName;
  if (nodeEnv === "production") {
    if (!confirmProduction || !nameConfirmed) {
      throw new Error(
        "Restore refused: production restore requires --i-understand-production " +
          "and --confirm-target=<exact database name>"
      );
    }
    return;
  }
  if (!isTestDatabaseName(dbName) && !nameConfirmed) {
    throw new Error(
      `Restore refused: target database "${dbName}" is not a test database. ` +
        "Pass --confirm-target=<exact database name> only if this is truly intended."
    );
  }
}

/**
 * Decrypt + gunzip + parse + validate a database backup buffer.
 * Throws before returning anything partial; callers write only after
 * this succeeds. An explicit { key } restricts decryption to that key.
 */
export function decryptAndParseBackup(encryptedBuffer, { key } = {}) {
  const compressed = decryptBackupPayload(encryptedBuffer, { key });
  let payload;
  try {
    payload = JSON.parse(zlib.gunzipSync(compressed).toString("utf8"));
  } catch (err) {
    throw new Error(`Backup payload is corrupt (gunzip/JSON failed): ${err.message}`);
  }
  if (!payload || typeof payload !== "object" || !payload.data) {
    throw new Error("Backup payload is missing its data section");
  }
  for (const t of BACKUP_TABLES) {
    if (t.optional && payload.data[t.key] === undefined) payload.data[t.key] = [];
  }
  const missing = BACKUP_TABLES.filter((t) => !Array.isArray(payload.data[t.key])).map(
    (t) => t.key
  );
  if (missing.length > 0) {
    // Legacy 2.x backups predate meal-log/device-token coverage (and
    // 2.1.0 was redacted). They may still restore, but explicitly as
    // legacy: missing tables become empty and the caller must surface
    // payload.legacy_missing_tables instead of pretending completeness.
    if (String(payload.version || "").startsWith("2.")) {
      for (const key of missing) payload.data[key] = [];
      payload.legacy_missing_tables = missing;
    } else {
      throw new Error(
        `Backup payload is incomplete, missing tables: ${missing.join(", ")}`
      );
    }
  }
  if (payload.table_counts) {
    for (const t of BACKUP_TABLES) {
      const declared = payload.table_counts[t.key];
      if (declared !== undefined && declared !== payload.data[t.key].length) {
        throw new Error(
          `Backup payload count mismatch for ${t.key}: header ${declared}, actual ${payload.data[t.key].length}`
        );
      }
    }
  }
  return payload;
}

/**
 * Insert a validated payload into the target database.
 * `models` maps backup keys to Sequelize models; `sequelize` is the
 * target connection. Returns per-table inserted counts.
 */
export async function restoreBackupData(payload, { sequelize, models, allowNonEmpty = false }) {
  const counts = {};
  await sequelize.transaction(async (transaction) => {
    if (!allowNonEmpty) {
      // Settings are seeded by any boot, so their rows do not make a target "in use".
      for (const t of BACKUP_TABLES.filter((x) => !x.optional)) {
        const existing = await models[t.key].count({ transaction });
        if (existing > 0) {
          throw new Error(
            `Restore refused: target table ${t.tableName} already has ${existing} rows ` +
              "(pass allowNonEmpty only for an intentional overwrite restore)"
          );
        }
      }
    }
    for (const t of BACKUP_TABLES) {
      const rows = payload.data[t.key];
      if (t.optional && rows.length > 0) {
        // The backup's settings replace the seeded ones; a backup without any leaves them alone.
        await models[t.key].destroy({ where: { key: rows.map((r) => r.key) }, transaction });
      }
      if (rows.length > 0) {
        await models[t.key].bulkCreate(rows, { transaction, validate: false });
      }
      counts[t.key] = rows.length;
    }
  });
  return counts;
}

function runTar(args, inputBuffer) {
  return new Promise((resolve, reject) => {
    const tar = spawn("tar", args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdout = [];
    let stderr = "";
    tar.stdout.on("data", (chunk) => stdout.push(chunk));
    tar.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    tar.on("error", reject);
    tar.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout));
      else reject(new Error(`tar exited ${code}: ${stderr.trim()}`));
    });
    tar.stdin.end(inputBuffer);
  });
}

function assertSafeArchiveEntry(entry) {
  const normalized = entry.replace(/\\/g, "/");
  if (
    normalized.startsWith("/") ||
    normalized.split("/").includes("..") ||
    !(
      normalized === "backup-manifest.json" ||
      normalized === "progress_photos" ||
      normalized === "progress_photos/" ||
      normalized.startsWith("progress_photos/")
    )
  ) {
    throw new Error(`Restore refused: unsafe photo archive entry "${entry}"`);
  }
}

/**
 * Decrypt a photos archive, verify entry paths, extract under
 * targetDir (which will contain progress_photos/), then verify every
 * manifest fingerprint. Returns { files, verified, totalBytes }.
 * A fingerprint mismatch throws AFTER extraction so the operator sees
 * exactly which file is wrong; nothing is silently accepted.
 */
export async function restorePhotosArchive(encryptedBuffer, { key, targetDir } = {}) {
  if (!targetDir) throw new Error("Restore refused: no photo target directory given");
  const tarGz = decryptBackupPayload(encryptedBuffer, { key });

  const listing = (await runTar(["-tzf", "-"], tarGz)).toString("utf8");
  const entries = listing.split(/\r?\n/).filter(Boolean);
  for (const entry of entries) assertSafeArchiveEntry(entry);

  fs.mkdirSync(targetDir, { recursive: true });
  await runTar(["-xzf", "-", "-C", targetDir], tarGz);

  const manifestPath = path.join(targetDir, "backup-manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(
      "Photo archive has no backup-manifest.json; fingerprints cannot be verified"
    );
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const files = Array.isArray(manifest.files) ? manifest.files : [];
  let verified = 0;
  let totalBytes = 0;
  for (const file of files) {
    assertSafeArchiveEntry(file.path);
    const filePath = path.join(targetDir, file.path);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Restored photo missing: ${file.path}`);
    }
    const content = fs.readFileSync(filePath);
    const sha256 = crypto.createHash("sha256").update(content).digest("hex");
    if (sha256 !== file.sha256 || content.length !== file.sizeBytes) {
      throw new Error(`Restored photo fingerprint mismatch: ${file.path}`);
    }
    verified++;
    totalBytes += content.length;
  }
  return { files: files.length, verified, totalBytes };
}
