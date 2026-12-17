/**
 * B37-2 one-time restore: old plans of fasting clients that were
 * published before the fasting protocol survived adaptation carry the
 * ordinary BALANCED_HIGH_PROTEIN framework and no eating window, and
 * every later edit preserves the stored framework — so they would stay
 * wrong forever. This script restores ONLY the framework and the
 * eating window on those plans, from the client's latest intake.
 * Calories, macros and meals are never touched.
 *
 * Dry-run is the default and only reports. Nothing is written without
 * --apply. Run it once, read the report, then apply:
 *
 *   node --env-file=.env scripts/maintenance/restore-fasting-framework.mjs
 *   node --env-file=.env scripts/maintenance/restore-fasting-framework.mjs --apply
 *
 * Skipped, with a reason in the report: no fasting protocol on the
 * intake, the plan already fasting, a clinical framework (LOW_FODMAP /
 * TARGETED_LOW_CARB — the condition decides the composition; the
 * engine now preserves the window and marks the conflict on rebuild),
 * and clients fasting is contraindicated for (post-bariatric, type 1 /
 * insulin-dependent diabetes).
 */
import { pathToFileURL } from "node:url";
import { readFastingProtocol, buildFastingWindowConfig } from "../../src/master-engine-v2/fasting-window.js";

function fastingContraindicated(answers) {
  const med = answers?.medical_conditions;
  if (!med || typeof med !== "object") return null;
  const selected = Array.isArray(med.selected) ? med.selected.map((s) => String(s).toLowerCase()) : [];
  if (selected.includes("bariatric_surgery") || med.bariatric?.is_operated === true) return "post-bariatric";
  if (med.diabetes?.type === "type1" || med.diabetes?.uses_insulin === true) return "insulin-dependent diabetes";
  return null;
}

/** Decide one plan: restore, or skip with a reason. Pure. */
export function planFastingRestore(answers, programData) {
  const protocol = readFastingProtocol(answers || {});
  if (!protocol) return { action: "skip", reason: "intake has no fasting protocol" };
  const contraindication = fastingContraindicated(answers);
  if (contraindication) return { action: "skip", reason: `fasting contraindicated (${contraindication})`, protocol };
  const framework = programData?.nutrition_program?.targets?.diet_framework || null;
  if (framework === "INTERMITTENT_FASTING") return { action: "skip", reason: "plan already fasting", protocol };
  if (framework !== "BALANCED_HIGH_PROTEIN") {
    return { action: "skip", reason: `plan framework is ${framework || "missing"}, not the ordinary framework`, protocol };
  }
  return { action: "restore", protocol };
}

/** The restored program_data: framework + window only. Pure, no mutation. */
export function applyFastingRestore(programData, protocol) {
  const next = structuredClone(programData);
  next.nutrition_program.targets.diet_framework = "INTERMITTENT_FASTING";
  next.nutrition_program.targets.fasting_window = buildFastingWindowConfig(protocol);
  next.nutrition_program.targets.fasting_restored = {
    source: "B37-2 one-time restore from the intake fasting protocol",
    protocol,
  };
  return next;
}

/**
 * Run over rows of { id, user_id, answers, program_data }. `save(row,
 * nextProgramData)` is called only when dryRun is false. Returns the
 * report either way.
 */
export async function runFastingRestore({ rows, dryRun = true, save }) {
  const report = { dry_run: dryRun, examined: rows.length, restored: [], skipped: [] };
  for (const row of rows) {
    const decision = planFastingRestore(row.answers, row.program_data);
    if (decision.action !== "restore") {
      report.skipped.push({ program_id: row.id, user_id: row.user_id, reason: decision.reason });
      continue;
    }
    if (!dryRun) await save(row, applyFastingRestore(row.program_data, decision.protocol));
    report.restored.push({ program_id: row.id, user_id: row.user_id, protocol: decision.protocol });
  }
  return report;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const [{ default: Program }, { loadLatestIntakeAnswers }] = await Promise.all([
    import("../../src/api/models/Program.js"),
    import("../../src/api/controllers/program.controller.js"),
  ]);
  const programs = await Program.findAll({ order: [["id", "ASC"]] });
  const rows = [];
  for (const program of programs) {
    const answers = await loadLatestIntakeAnswers(program.user_id).catch(() => null);
    rows.push({ id: program.id, user_id: program.user_id, answers, program_data: program.program_data, row: program });
  }
  const report = await runFastingRestore({
    rows,
    dryRun: !apply,
    save: async (row, nextProgramData) => {
      row.row.program_data = nextProgramData;
      if (typeof row.row.changed === "function") row.row.changed("program_data", true);
      await row.row.save();
    },
  });
  console.log(JSON.stringify(report, null, 2));
  console.log(apply
    ? `Applied: ${report.restored.length} plan(s) restored, ${report.skipped.length} skipped.`
    : `Dry-run only, nothing written: ${report.restored.length} plan(s) would be restored, ${report.skipped.length} skipped. Re-run with --apply to write.`);
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error("restore-fasting-framework failed:", err.message);
    process.exit(1);
  });
}
