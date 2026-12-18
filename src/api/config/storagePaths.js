import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, "../../../");

/**
 * B39: optional persistent storage locations.
 * UPLOADS_DIR / BACKUPS_DIR let production keep progress photos and
 * backups OUTSIDE the deployed project folder, so a Git auto-deploy
 * can never overwrite them. Unset (or blank) keeps the historical
 * in-project defaults: <root>/uploads and <root>/backups.
 * Relative values resolve against the project root.
 */
export function resolveStorageDir(envValue, defaultName, rootDir = PROJECT_ROOT) {
  const raw = typeof envValue === "string" ? envValue.trim() : "";
  if (!raw) return path.resolve(rootDir, defaultName);
  return path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(rootDir, raw);
}

export function getUploadsDir(env = process.env, rootDir = PROJECT_ROOT) {
  return resolveStorageDir(env.UPLOADS_DIR, "uploads", rootDir);
}

export function getBackupsDir(env = process.env, rootDir = PROJECT_ROOT) {
  return resolveStorageDir(env.BACKUPS_DIR, "backups", rootDir);
}

export const UPLOADS_DIR = getUploadsDir();
export const PROGRESS_PHOTOS_DIR = path.resolve(UPLOADS_DIR, "progress_photos");
export const BACKUPS_DIR = getBackupsDir();
