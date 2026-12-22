import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { BACKUPS_DIR } from '../config/storagePaths.js';

const auditDir = path.resolve(BACKUPS_DIR, 'audit');

// Ensure audit log directory exists
if (!fs.existsSync(auditDir)) {
  try {
    fs.mkdirSync(auditDir, { recursive: true });
  } catch (e) {
    console.error('Failed to create audit log directory:', e);
  }
}

/**
 * Get current date log file path (YYYY-MM-DD.log)
 */
function getDailyLogFilePath(dateStr) {
  const d = dateStr || new Date().toISOString().split('T')[0];
  return path.join(auditDir, `audit-${d}.log`);
}

/**
 * Record an administrative / security audit event to an immutable JSONL file.
 */
export function recordAuditEvent({
  event,
  req,
  status = 'SUCCESS',
  details = {},
  userId = null,
  userRole = null
}) {
  try {
    const ip = req?.headers?.['x-forwarded-for'] 
      || req?.socket?.remoteAddress 
      || req?.ip 
      || '127.0.0.1';
    
    const userAgent = req?.headers?.['user-agent'] || 'UNKNOWN';
    const effectiveUserId = userId ?? req?.user?.id ?? 'SYSTEM_OR_ANONYMOUS';
    const effectiveRole = userRole ?? req?.user?.role ?? 'UNAUTHENTICATED';

    const logEntry = {
      timestamp: new Date().toISOString(),
      event,
      userId: String(effectiveUserId),
      userRole: effectiveRole,
      ip: String(ip).substring(0, 45),
      userAgent: String(userAgent).substring(0, 255),
      status,
      details
    };

    const filePath = getDailyLogFilePath();
    fs.appendFileSync(filePath, JSON.stringify(logEntry) + '\n', 'utf-8');
    return logEntry;
  } catch (err) {
    console.error('Failed to write audit log entry:', err);
    return null;
  }
}

/**
 * Read recent audit events from today's log or specific date
 */
export function readRecentAuditEvents({ limit = 50, dateStr = null } = {}) {
  try {
    const filePath = getDailyLogFilePath(dateStr);
    if (!fs.existsSync(filePath)) {
      return [];
    }

    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.trim().split('\n').filter(Boolean);
    const parsed = lines.map(line => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    }).filter(Boolean);

    return parsed.slice(-limit);
  } catch (err) {
    console.error('Failed to read audit log:', err);
    return [];
  }
}

// B23-28: audit-log retention, 12 months (365 days) — the owner's locked
// retention decision, matching the 12-month backup retention
// (BACKUP_MANIFEST_RETENTION_DAYS). Audit files are one JSONL file per day,
// named audit-YYYY-MM-DD.log; the filename IS the date of the events inside,
// so the cutoff is computed from the filename date (deterministic, immune to
// mtime changes from a copy/restore). Deletion is permanent: audit files are
// in no backup.
export const AUDIT_LOG_RETENTION_DAYS = 365;

const AUDIT_FILE_RE = /^audit-(\d{4})-(\d{2})-(\d{2})\.log$/;

/**
 * Parse the date out of an audit file name. Returns the UTC-midnight
 * timestamp, or null when the name is not a real audit date (fail-closed:
 * never delete what cannot be dated).
 */
function parseAuditFileDate(fileName) {
  const m = AUDIT_FILE_RE.exec(fileName);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const utc = Date.UTC(year, month - 1, day);
  const dt = new Date(utc);
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return utc;
}

/**
 * Delete audit log files whose filename date is strictly older than
 * today - retentionDays (a file dated exactly retentionDays ago survives
 * its anniversary day and is deleted the next day — the same strict
 * less-than semantics as cleanOldBackupsFromDisk). Only files matching
 * audit-YYYY-MM-DD.log with a real date are ever deleted; anything else is
 * left alone. Never throws: a missing dir returns 0, per-file errors warn
 * and continue. Returns the number of files deleted.
 */
export function cleanOldAuditLogs(retentionDays = AUDIT_LOG_RETENTION_DAYS, dir = auditDir) {
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const cutoffUtc = todayUtc - retentionDays * 24 * 60 * 60 * 1000;
  let deletedCount = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch (e) {
    console.warn(`Could not read audit log dir ${dir}:`, e.message);
    return 0;
  }
  for (const file of entries) {
    const fileUtc = parseAuditFileDate(file);
    if (fileUtc === null) continue;
    if (fileUtc >= cutoffUtc) continue;
    const filePath = path.join(dir, file);
    try {
      if (!fs.statSync(filePath).isFile()) continue;
      fs.unlinkSync(filePath);
      deletedCount++;
    } catch (e) {
      console.warn(`Could not stat/delete audit log file ${filePath}:`, e.message);
    }
  }
  return deletedCount;
}
