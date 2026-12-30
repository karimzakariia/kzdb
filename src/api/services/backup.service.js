import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import crypto from "crypto";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import {
  User,
  Program,
  IntakeSubmission,
  CheckinSubmission,
  ProgressPhoto,
  WorkoutLog,
  MealLog,
  Order,
  NutritionPlan,
  WorkoutPlan,
  RateLimitLog,
  Notification,
  DeviceToken,
  AppSetting
} from "../models/index.js";
import { BACKUP_ENCRYPTION_KEY_MIN_LENGTH } from "../config/productionSecretsGuard.js";
import { getBackupsDir, getUploadsDir } from "../config/storagePaths.js";

export { BACKUP_ENCRYPTION_KEY_MIN_LENGTH };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "../../../");
const backupsDir = getBackupsDir(process.env, rootDir);
const dbBackupsDir = path.resolve(backupsDir, "db");
const photosBackupsDir = path.resolve(backupsDir, "photos");
const manifestPath = path.resolve(backupsDir, "backup-manifest.json");

// P1-B12: manifest history keeps the same 12 months (365 days) as the
// backup files themselves — the owner's locked retention decision.
const BACKUP_MANIFEST_RETENTION_DAYS = 365;

/**
 * B38 item 2 — full operational backup (owner decision 2026-12-17).
 *
 * The backup is a COMPLETE copy of every model table, including password
 * hashes, emails, phone numbers, health data and meal logs, so a restore
 * brings the service back exactly as it was. Nothing is redacted; the
 * protection is whole-file AES-256-GCM encryption under a strong
 * BACKUP_ENCRYPTION_KEY (required at production boot, minimum 32 chars).
 * Sensitive data must therefore never touch disk or logs in plaintext:
 * payloads are built and encrypted in memory, file names carry only a
 * timestamp, and log lines carry only ids, counts and error messages.
 *
 * Registry order is foreign-key order (parents before children) so the
 * restore can insert in the same order inside one transaction. Every
 * Sequelize model table must appear here exactly once — a test compares
 * this registry against the model index.
 */
export const BACKUP_TABLES = [
  { key: "users", tableName: "users", model: User },
  { key: "programs", tableName: "programs", model: Program },
  { key: "intakes", tableName: "intake_submissions", model: IntakeSubmission },
  { key: "checkins", tableName: "checkin_submissions", model: CheckinSubmission },
  { key: "photos", tableName: "progress_photos", model: ProgressPhoto },
  { key: "workoutLogs", tableName: "workout_logs", model: WorkoutLog },
  { key: "mealLogs", tableName: "meal_logs", model: MealLog },
  { key: "orders", tableName: "orders", model: Order },
  { key: "nutritionPlans", tableName: "nutrition_plans", model: NutritionPlan },
  { key: "workoutPlans", tableName: "workout_plans", model: WorkoutPlan },
  { key: "notifications", tableName: "notifications", model: Notification },
  { key: "deviceTokens", tableName: "device_tokens", model: DeviceToken },
  { key: "rateLimits", tableName: "rate_limit_logs", model: RateLimitLog },
  // Optional: backups made before this table existed restore without it and leave it untouched.
  { key: "appSettings", tableName: "app_settings", model: AppSetting, optional: true },
];

// التأكد من وجود مجلدات النسخ الاحتياطي
for (const dir of [backupsDir, dbBackupsDir, photosBackupsDir]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * مفتاح تشفير النسخ الاحتياطي (S4-6, P1-B12, B38)
 *
 * P1-B12: NEW backups use ONLY their own key (BACKUP_ENCRYPTION_KEY).
 * The old fallback to MEDICAL_ENCRYPTION_KEY was key reuse across
 * purposes (medical answers and backups under one key). In production a
 * missing or short backup key is fatal; outside production the key is a
 * random per-process secret (cached for the process lifetime so encrypt
 * and decrypt agree within one run) — never a deterministic string
 * anyone with the code could derive.
 */
let ephemeralBackupKey = null;
export function getBackupEncryptionKey() {
  const rawKey = process.env.BACKUP_ENCRYPTION_KEY;
  if (!rawKey) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error("FATAL: BACKUP_ENCRYPTION_KEY must be defined in production");
    }
    if (!ephemeralBackupKey) {
      ephemeralBackupKey = crypto.randomBytes(32);
    }
    return ephemeralBackupKey;
  }
  if (
    process.env.NODE_ENV === 'production' &&
    (String(rawKey).length < BACKUP_ENCRYPTION_KEY_MIN_LENGTH ||
      String(rawKey).includes("REPLACE_WITH"))
  ) {
    throw new Error(
      `FATAL: BACKUP_ENCRYPTION_KEY must be at least ${BACKUP_ENCRYPTION_KEY_MIN_LENGTH} characters in production`
    );
  }
  return crypto.createHash('sha256').update(String(rawKey)).digest();
}

function deriveKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest();
}

/**
 * Keys that may decrypt a backup, newest first. Old backups were
 * encrypted under the medical key (the pre-B12 fallback); they must
 * still restore, so decryption tries the backup key first and the
 * medical key second. Encryption never uses the medical key anymore.
 */
function getBackupDecryptionKeys() {
  // Built independently of getBackupEncryptionKey: a production deployment
  // that has not set BACKUP_ENCRYPTION_KEY yet must still restore old
  // backups (encrypted under the medical key) instead of throwing.
  const keys = [];
  const backupRaw = process.env.BACKUP_ENCRYPTION_KEY;
  if (backupRaw) {
    keys.push(deriveKey(backupRaw));
  } else if (process.env.NODE_ENV !== 'production') {
    keys.push(getBackupEncryptionKey()); // ephemeral, cached per process
  }
  const legacyRaw = process.env.MEDICAL_ENCRYPTION_KEY;
  if (legacyRaw) {
    const legacy = deriveKey(legacyRaw);
    if (!keys.some((k) => k.equals(legacy))) keys.push(legacy);
  }
  if (keys.length === 0) {
    throw new Error("FATAL: BACKUP_ENCRYPTION_KEY must be defined in production");
  }
  return keys;
}

/**
 * تشفير مصفوفة البايتات بخوارزمية AES-256-GCM
 * An explicit { key } (raw string) overrides the environment key; the
 * restore tool and tests use it so a wrong key fails deterministically.
 */
export function encryptBackupPayload(buffer, { key } = {}) {
  const keyBuffer = key ? deriveKey(key) : getBackupEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

/**
 * فك تشفير مصفوفة البايتات بخوارزمية AES-256-GCM
 * GCM authentication makes any tampering or wrong key throw here,
 * before a single byte is parsed or written anywhere.
 */
export function decryptBackupPayload(encryptedBuffer, { key } = {}) {
  if (!Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length < 28) {
    throw new Error("Backup file is too short to be an encrypted backup");
  }
  const iv = encryptedBuffer.subarray(0, 12);
  const tag = encryptedBuffer.subarray(12, 28);
  const data = encryptedBuffer.subarray(28);
  const keys = key ? [deriveKey(key)] : getBackupDecryptionKeys();
  let lastError = null;
  for (const candidate of keys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', candidate, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/**
 * Atomic file write (B38): write to a temp file in the SAME directory,
 * fsync, then rename over the target. A crash mid-write can only leave
 * the temp file (cleaned up on failure here, and never mistaken for a
 * backup because of its name), never a truncated file that looks like
 * a finished backup.
 */
export function writeFileAtomic(filePath, buffer) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(
    dir,
    `.tmp-${process.pid}-${crypto.randomBytes(8).toString("hex")}`
  );
  try {
    const fd = fs.openSync(tmpPath, "w", 0o600);
    try {
      fs.writeFileSync(fd, buffer);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // best effort; the original error is the one that matters
    }
    throw err;
  }
  return filePath;
}

/**
 * تنظيف ملفات النسخ الاحتياطي الأقدم من فترة الاحتفاظ المحددة (12 شهراً = 365 يوماً)
 * @param {number} retentionDays - عدد الأيام (افتراضياً 365 يوماً وفق قرار صاحب المشروع)
 * @returns {number} عدد الملفات المحذوفة
 */
export function cleanOldBackupsFromDisk(retentionDays = 365) {
  const cutoffTime = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  let deletedCount = 0;

  for (const dir of [dbBackupsDir, photosBackupsDir]) {
    if (!fs.existsSync(dir)) continue;
    try {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const filePath = path.join(dir, file);
        try {
          const stat = fs.statSync(filePath);
          if (stat.isFile() && stat.mtimeMs < cutoffTime) {
            fs.unlinkSync(filePath);
            deletedCount++;
          }
        } catch (e) {
          console.warn(`Could not stat/delete backup file ${filePath}:`, e.message);
        }
      }
    } catch (e) {
      console.warn(`Could not read dir ${dir}:`, e.message);
    }
  }

  try {
    const manifest = getBackupManifest();
    if (Array.isArray(manifest.backups)) {
      const beforeCount = manifest.backups.length;
      manifest.backups = manifest.backups.filter((b) => {
        if (!b.timestamp) return true;
        const ts = new Date(b.timestamp).getTime();
        return ts >= cutoffTime;
      });
      if (manifest.backups.length !== beforeCount) {
        saveBackupManifest(manifest);
      }
    }
  } catch (e) {
    console.warn("Could not prune manifest:", e.message);
  }

  return deletedCount;
}

/**
 * قراءة سجل النسخ الاحتياطية (Manifest)
 */
export const getBackupManifest = (manifestFile = manifestPath) => {
  try {
    if (fs.existsSync(manifestFile)) {
      const data = fs.readFileSync(manifestFile, "utf-8");
      return JSON.parse(data);
    }
  } catch (err) {
    console.warn("Could not read backup manifest, creating new:", err.message);
  }
  return { last_backup: null, backups: [] };
};

/**
 * تحديث وحفظ سجل النسخ الاحتياطية
 */
const saveBackupManifest = (manifest, manifestFile = manifestPath) => {
  try {
    writeFileAtomic(manifestFile, Buffer.from(JSON.stringify(manifest, null, 2), "utf-8"));
  } catch (err) {
    console.error("Failed to save backup manifest:", err.message);
  }
};

/**
 * Read every table for the backup. B38: NO silent failure — if any
 * table cannot be read, the whole backup fails and names the table.
 * The old `.catch(() => [])` turned a broken table (or a dead database)
 * into an empty table inside a backup reported as successful.
 *
 * `sources` is injectable for tests: [{ key, tableName, findAll }].
 * The default reads each model with raw:true and NO attribute
 * exclusion — the full operational copy includes credentials.
 */
export async function collectBackupData(sources = null) {
  const effective =
    sources ||
    BACKUP_TABLES.map((t) => ({
      key: t.key,
      tableName: t.tableName,
      findAll: () => t.model.findAll({ raw: true }),
    }));
  const data = {};
  await Promise.all(
    effective.map(async (source) => {
      try {
        data[source.key] = await source.findAll();
      } catch (err) {
        throw new Error(
          `Backup failed: table ${source.tableName} could not be read: ${err.message}`
        );
      }
    })
  );
  return data;
}

/**
 * Build the backup payload (in memory only; it is gzipped and encrypted
 * before anything reaches disk). Version 3.0.0 = full operational copy.
 * 2.1.0 was the redacted privacy archive; 2.0.0 predates redaction.
 */
export function buildBackupPayload(data, backupId) {
  const tableCounts = {};
  for (const t of BACKUP_TABLES) {
    tableCounts[t.key] = Array.isArray(data[t.key]) ? data[t.key].length : 0;
  }
  return {
    version: "3.0.0",
    format: "full-operational-encrypted",
    created_at: new Date().toISOString(),
    backup_id: backupId,
    server_timezone: process.env.TZ || "Africa/Cairo",
    table_counts: tableCounts,
    statistics: {
      total_users: tableCounts.users,
      total_programs: tableCounts.programs,
      total_intake_submissions: tableCounts.intakes,
      total_checkins: tableCounts.checkins,
      total_photos_indexed: tableCounts.photos,
      total_workout_logs: tableCounts.workoutLogs,
      total_meal_logs: tableCounts.mealLogs,
      total_orders: tableCounts.orders,
      total_notifications: tableCounts.notifications,
      total_device_tokens: tableCounts.deviceTokens,
      total_rate_limit_logs: tableCounts.rateLimits,
    },
    data,
  };
}

/**
 * 1. نسخ احتياطي مشفر ومضغوط لقاعدة البيانات بكافة جداولها وسجلاتها
 * Options are for tests/isolation: { outputDir, sources }.
 */
export const performDatabaseBackup = async ({ outputDir = dbBackupsDir, sources = null } = {}) => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupId = `db_${timestamp}`;
  const gzPath = path.join(outputDir, `${backupId}.json.gz`);

  try {
    const data = await collectBackupData(sources);
    const backupPayload = buildBackupPayload(data, backupId);
    const jsonString = JSON.stringify(backupPayload);

    // ضغط ثم تشفير في الذاكرة؛ لا يلمس القرص إلا النص المشفر، وبكتابة ذرية
    const compressedBuffer = zlib.gzipSync(Buffer.from(jsonString, "utf-8"));
    const encryptedBuffer = encryptBackupPayload(compressedBuffer);
    writeFileAtomic(gzPath, encryptedBuffer);

    // حساب الـ Hash للتحقق من سلامة النسخة وعدم تلفها
    const sha256Hash = crypto.createHash("sha256").update(encryptedBuffer).digest("hex");

    return {
      success: true,
      backupId,
      filePath: gzPath,
      fileName: `${backupId}.json.gz`,
      sizeBytes: encryptedBuffer.length,
      uncompressedSizeBytes: Buffer.byteLength(jsonString),
      sha256: sha256Hash,
      is_encrypted: true,
      encryption_algorithm: "AES-256-GCM",
      table_counts: backupPayload.table_counts,
      statistics: backupPayload.statistics
    };
  } catch (err) {
    console.error("Database backup failed:", err.message);
    throw new Error("فشل إجراء النسخ الاحتياطي لقاعدة البيانات: " + err.message);
  }
};

function walkPhotoFiles(uploadsPhotosPath) {
  const entries = [];
  if (!fs.existsSync(uploadsPhotosPath)) return entries;
  for (const clientCode of fs.readdirSync(uploadsPhotosPath)) {
    const clientDirPath = path.join(uploadsPhotosPath, clientCode);
    if (!fs.statSync(clientDirPath).isDirectory()) continue;
    for (const f of fs.readdirSync(clientDirPath)) {
      const filePath = path.join(clientDirPath, f);
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) continue;
      const content = fs.readFileSync(filePath);
      entries.push({
        // Path inside the archive; client codes appear only inside the
        // encrypted archive and its encrypted manifest, never in a
        // plaintext file name or log line.
        path: `progress_photos/${clientCode}/${f}`,
        sizeBytes: stat.size,
        sha256: crypto.createHash("sha256").update(content).digest("hex"),
      });
    }
  }
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return entries;
}

/**
 * 2. نسخ وأرشفة مجلد صور المشتركين، مشفرة بالكامل (P0-A5, B38).
 * The tar stream is piped through gzip and AES-256-GCM straight into a
 * temp file in the target directory, then renamed into place — no
 * plaintext archive ever exists on disk, and a crash mid-write leaves
 * only an unnamed temp file, never a truncated "finished" backup.
 * The archive carries backup-manifest.json (relative path + size +
 * sha256 per photo) so restore can verify every file's fingerprint.
 */
export const performPhotosBackup = async ({
  outputDir = photosBackupsDir,
  uploadsDir = getUploadsDir(process.env, rootDir),
} = {}) => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupId = `photos_${timestamp}`;
  // Encrypted bytes, not gzip: the .enc suffix says so.
  const archivePath = path.join(outputDir, `${backupId}.tar.gz.enc`);
  const uploadsPhotosPath = path.resolve(uploadsDir, "progress_photos");

  if (!fs.existsSync(uploadsPhotosPath)) {
    fs.mkdirSync(uploadsPhotosPath, { recursive: true });
  }
  fs.mkdirSync(outputDir, { recursive: true });

  const entries = walkPhotoFiles(uploadsPhotosPath);
  const totalPhotos = entries.length;
  const totalBytes = entries.reduce((sum, e) => sum + e.sizeBytes, 0);
  const clientsCount = new Set(entries.map((e) => e.path.split("/")[1])).size;

  const manifestJson = JSON.stringify(
    { version: "1.0.0", created_at: new Date().toISOString(), files: entries },
    null,
    2
  );
  // The manifest lists client folder names, so it is fed to tar via a
  // temp file that is deleted immediately after; it never survives.
  const manifestTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "b38-photo-manifest-"));
  const manifestTmpPath = path.join(manifestTmpDir, "backup-manifest.json");
  fs.writeFileSync(manifestTmpPath, manifestJson, { mode: 0o600 });

  const tmpPath = path.join(
    outputDir,
    `.tmp-${process.pid}-${crypto.randomBytes(8).toString("hex")}`
  );

  try {
    const key = getBackupEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

    const fd = fs.openSync(tmpPath, "w", 0o600);
    let sizeBytes = 0;
    try {
      // File layout matches encryptBackupPayload: iv | tag | ciphertext.
      // The tag is only known at the end, so reserve its slot now and
      // patch it in before the rename.
      fs.writeSync(fd, iv);
      fs.writeSync(fd, Buffer.alloc(16));
      sizeBytes = 28;

      const tar = spawn(
        "tar",
        [
          "-cf", "-",
          "-C", uploadsDir, "progress_photos",
          "-C", manifestTmpDir, "backup-manifest.json",
        ],
        { stdio: ["ignore", "pipe", "pipe"] }
      );
      let tarStderr = "";
      tar.stderr.on("data", (chunk) => {
        tarStderr += chunk.toString();
      });

      const gzip = zlib.createGzip();
      await new Promise((resolve, reject) => {
        let settled = false;
        const fail = (err) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        };
        tar.on("error", fail);
        gzip.on("error", fail);
        cipher.on("error", fail);
        cipher.on("data", (chunk) => {
          try {
            fs.writeSync(fd, chunk);
            sizeBytes += chunk.length;
          } catch (err) {
            fail(err);
          }
        });
        cipher.on("end", () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        });
        tar.on("close", (code) => {
          if (code !== 0) {
            fail(new Error(`Photo archive failed: tar exited ${code}: ${tarStderr.trim()}`));
          }
        });
        tar.stdout.pipe(gzip).pipe(cipher);
      });

      const tag = cipher.getAuthTag();
      fs.writeSync(fd, tag, 0, 16, 12);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    fs.renameSync(tmpPath, archivePath);
    return {
      success: true,
      backupId,
      archivePath,
      fileName: `${backupId}.tar.gz.enc`,
      sizeBytes,
      totalPhotos,
      totalBytes,
      clientsCount,
      type: "TAR_GZ_ENC",
      is_encrypted: true,
      encryption_algorithm: "AES-256-GCM",
    };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // best effort cleanup
    }
    throw err;
  } finally {
    try {
      fs.rmSync(manifestTmpDir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
};

/**
 * 3. تشغيل النسخ الاحتياطي الشامل (قاعدة بيانات + صور) وتحديث السجل
 * B38: a failure is recorded in the manifest as FAILED (error message
 * only, never data) and rethrown — never reported as success.
 */
export const performFullBackup = async (triggerType = "AUTOMATED_CRON", options = {}) => {
  const startTime = Date.now();
  const manifestFile = options.manifestPath || manifestPath;
  try {
    const dbResult = await performDatabaseBackup(options.db || {});
    const photosResult = await performPhotosBackup(options.photos || {});

    const durationMs = Date.now() - startTime;
    const backupEntry = {
      id: `backup_${new Date().toISOString().replace(/[:.]/g, "-")}`,
      timestamp: new Date().toISOString(),
      trigger_type: triggerType,
      duration_ms: durationMs,
      db: dbResult,
      photos: photosResult,
      status: "SUCCESS"
    };

    const manifest = getBackupManifest(manifestFile);
    manifest.last_backup = backupEntry.timestamp;
    manifest.backups.unshift(backupEntry);

    // P1-B12: manifest retention matches file retention (12 months =
    // 365 days, the owner's locked decision). The old cap kept only the
    // last 90 ENTRIES, so after 90 backups the manifest no longer
    // described the files on disk (files live 365 days). Entries without
    // a timestamp are kept, matching the prune step's rule.
    const manifestCutoff = Date.now() - BACKUP_MANIFEST_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    manifest.backups = manifest.backups.filter((b) => {
      if (!b.timestamp) return true;
      return new Date(b.timestamp).getTime() >= manifestCutoff;
    });

    saveBackupManifest(manifest, manifestFile);
    console.log(`[BACKUP] Full backup completed successfully in ${durationMs}ms:`, backupEntry.id);
    return backupEntry;
  } catch (err) {
    const failedEntry = {
      id: `backup_${new Date().toISOString().replace(/[:.]/g, "-")}`,
      timestamp: new Date().toISOString(),
      trigger_type: triggerType,
      duration_ms: Date.now() - startTime,
      status: "FAILED",
      error: err.message,
    };
    try {
      const manifest = getBackupManifest(manifestFile);
      manifest.backups.unshift(failedEntry);
      saveBackupManifest(manifest, manifestFile);
    } catch {
      // The original failure is what the caller must see.
    }
    console.error("[BACKUP ERROR]:", err.message);
    throw err;
  }
};

/**
 * 4. جدولة النسخ الاحتياطي اليومي تلقائياً (Daily Backup Cron)
 * يتم التشغيل كل 24 ساعة الساعة 03:00 فجراً بتوقيت القاهرة
 */
let dailyBackupTimer = null;

export const initDailyBackupScheduler = () => {
  if (dailyBackupTimer) {
    clearInterval(dailyBackupTimer);
  }

  dailyBackupTimer = setInterval(async () => {
    const now = new Date();
    const cairoHour = new Date(now.toLocaleString("en-US", { timeZone: "Africa/Cairo" })).getHours();

    if (cairoHour === 3) {
      const manifest = getBackupManifest();
      const lastBackupDate = manifest.last_backup ? manifest.last_backup.split("T")[0] : null;
      const todayDate = now.toISOString().split("T")[0];

      if (lastBackupDate !== todayDate) {
        console.log("[SCHEDULER] Triggering scheduled 03:00 AM full backup...");
        try {
          await performFullBackup("DAILY_CRON_03_00_AM");
        } catch (err) {
          console.error("[SCHEDULER ERROR] Daily backup failed:", err.message);
        }
      }
    }
  }, 1000 * 60 * 30); // فحص كل 30 دقيقة

  console.log("[BACKUP SCHEDULER] Initialized: Daily snapshots scheduled for 03:00 AM Africa/Cairo.");
};
