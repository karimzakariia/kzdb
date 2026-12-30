/**
 * Coach settings and packages, stored in the app_settings table so a redeploy cannot wipe them.
 *
 * Readers use the synchronous getters over an in-memory copy (loaded at boot, refreshed on save
 * and re-read after a short time). A database failure serves the last copy or the defaults and
 * never fails a request. Seeding inserts only when a row is absent.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import AppSetting from "../models/AppSetting.js";
import { DEFAULT_PACKAGES, resolvePackageFrom } from "./packageCatalog.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// The file the dashboard used to write. Read once, to seed the table with the coach's live values.
const LEGACY_SYSTEM_FILE = path.join(__dirname, "../../../data/settings/system_settings.json");
const TTL_MS = 30 * 1000;

export const DEFAULT_SYSTEM_SETTINGS = Object.freeze({
  primaryColor: "#0F172A",
  hoverColor: "#334155",
  paletteId: "slate-navy",
  coachName: "Karim Zakaria",
  coachTitle: "أخصائي تغذية رياضية وإعداد بدني معتمد",
  brandTitle: "Z COACHING",
  phone: "01001060503",
  whatsappNumber: "201001060503",
  instapayAddress: "",
  bankDetails: "",
  paymentInstructions: "",
  instagramUrl: "https://instagram.com/zcoaching",
  welcomeMessage: "أهلاً بك في عائلة Z Coaching! تم تجهيز وتخصيص خطتك التدريبية والغذائية بعناية فائقة لتناسب أهدافك الحيوية.",
  signatureText: "معاً نحو نسختك الأقوى • كابتن Karim Zakaria",
  defaultDailySteps: 8000,
  defaultWaterLiters: 3.5,
  defaultRIR: 2,
  smartAdaptationEnabled: true,
  autoSaveIntake: true,
});

/** The shipped example payment values are not real accounts: they read as empty. */
export function stripPlaceholders(settings) {
  const out = { ...settings };
  if (String(out.instapayAddress || "").trim().toLowerCase() === "karim@instapay") out.instapayAddress = "";
  if (/x{4}/i.test(String(out.bankDetails || ""))) out.bankDetails = "";
  return out;
}

function legacySystemSettings() {
  try {
    if (!fs.existsSync(LEGACY_SYSTEM_FILE)) return {};
    return JSON.parse(fs.readFileSync(LEGACY_SYSTEM_FILE, "utf8")) || {};
  } catch (err) {
    console.warn("[SETTINGS] legacy settings file unreadable:", err.message);
    return {};
  }
}

const SEEDS = {
  system: () => ({ ...DEFAULT_SYSTEM_SETTINGS, ...legacySystemSettings() }),
  packages: () => DEFAULT_PACKAGES,
};

let cache = { system: null, packages: null, loadedAt: 0 };
let loading = null;
let writeQueue = Promise.resolve();

async function readOrSeed(key) {
  let row = await AppSetting.findByPk(key);
  if (!row) {
    [row] = await AppSetting.findOrCreate({ where: { key }, defaults: { value: JSON.stringify(SEEDS[key]()) } });
  }
  return JSON.parse(row.value);
}

async function reload() {
  const system = await readOrSeed("system");
  const packages = await readOrSeed("packages");
  if (!Array.isArray(packages)) throw new Error("stored packages are not a list");
  cache = { system, packages, loadedAt: Date.now() };
}

/** Refresh the copy when it is older than the TTL. Never throws. */
export async function loadAppSettings({ force = false } = {}) {
  if (!force && cache.loadedAt && Date.now() - cache.loadedAt < TTL_MS) return;
  if (!loading) {
    loading = reload()
      .catch((err) => {
        console.warn("[SETTINGS] could not read app_settings, using the last known values:", err.message);
        cache.loadedAt = Date.now();
      })
      .finally(() => { loading = null; });
  }
  await loading;
}

function refreshInBackground() {
  if (cache.loadedAt && Date.now() - cache.loadedAt >= TTL_MS) loadAppSettings().catch(() => {});
}

export function getSystemSettings() {
  refreshInBackground();
  const stored = cache.system || SEEDS.system();
  return stripPlaceholders({ ...DEFAULT_SYSTEM_SETTINGS, ...stored });
}

export function getPackages() {
  refreshInBackground();
  const list = cache.packages || DEFAULT_PACKAGES;
  return [...list].sort((a, b) => (a.order || 0) - (b.order || 0));
}

export function resolvePackage(code) {
  return resolvePackageFrom(code, getPackages());
}

/** One write at a time, from the stored row. A read failure throws: defaults never overwrite. */
function update(key, change) {
  const run = writeQueue.then(async () => {
    const current = await readOrSeed(key);
    const next = change(current);
    await AppSetting.update({ value: JSON.stringify(next) }, { where: { key } });
    cache = { ...cache, [key]: next, loadedAt: cache.loadedAt || 1 };
    return next;
  });
  writeQueue = run.catch(() => {});
  return run;
}

export async function saveSystemSettings(partial = {}) {
  const known = Object.fromEntries(
    Object.entries(partial || {}).filter(([k, v]) => k in DEFAULT_SYSTEM_SETTINGS && v !== undefined && v !== null),
  );
  await update("system", (current) => ({ ...current, ...known }));
  return getSystemSettings();
}

export function updatePackages(change) {
  return update("packages", change);
}

/** Tests only: drop the copy so the next read comes from the database. */
export function resetAppSettingsCache() {
  cache = { system: null, packages: null, loadedAt: 0 };
}
