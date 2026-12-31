/**
 * The training setup and injuries a client declared in the intake, for the exercise swaps: the
 * server reads them itself instead of trusting what a page sends. Also the one rule for who may
 * change a program's exercises: its client or a coach.
 */
import { User } from "../models/index.js";

// Intake training_environment -> the swap engine's setups.
const SETUP_BY_ENVIRONMENT = Object.freeze({
  commercial_gym: "GYM",
  // H7: a machines-only gym is a gym setup for swaps, not a narrower one.
  machines_only: "GYM",
  home_gym: "HOME",
  minimal_equipment: "HOME",
  calisthenics_bands: "BANDS",
  home_bodyweight: "BANDS",
});
const NARROWNESS = Object.freeze({ GYM: 0, HOME: 1, BANDS: 2 });

// The full room: a commercial-gym client who declared no equipment list (the flat form has no
// equipment question). Same list as the intake adapter's GYM default.
const FULL_ROOM_EQUIPMENT = Object.freeze([
  "DUMBBELLS", "BARBELL_AND_PLATES", "CABLE_STATION",
  "SELECTORIZED_MACHINES", "ROMAN_CHAIR", "BODYWEIGHT",
]);

// Home setups: the equipment each home room owns. Same sets as the intake adapter's home table.
const HOME_EQUIPMENT_BY_SETUP = Object.freeze({
  home_bodyweight: ["BODYWEIGHT"],
  calisthenics_bands: ["BODYWEIGHT", "RESISTANCE_BANDS"],
  minimal_equipment: ["DUMBBELLS", "RESISTANCE_BANDS", "BODYWEIGHT"],
  home_gym: ["DUMBBELLS", "ADJUSTABLE_BENCH", "RESISTANCE_BANDS", "BODYWEIGHT"],
});

// Map one declared equipment item to its adapter EquipmentCode (same includes-matching as the
// intake adapter: DUMBBELL -> DUMBBELLS, BARBELL -> BARBELL_AND_PLATES, CABLE -> CABLE_STATION,
// MACHINE -> SELECTORIZED_MACHINES, BAND -> RESISTANCE_BANDS, ROMAN -> ROMAN_CHAIR).
function mapDeclaredEquipmentItem(item) {
  if (typeof item === "string") {
    const code = item.toUpperCase();
    if (code.includes("DUMBBELL")) return "DUMBBELLS";
    if (code.includes("BARBELL")) return "BARBELL_AND_PLATES";
    if (code.includes("CABLE")) return "CABLE_STATION";
    if (code.includes("MACHINE")) return "SELECTORIZED_MACHINES";
    if (code.includes("BAND")) return "RESISTANCE_BANDS";
    if (code.includes("ROMAN")) return "ROMAN_CHAIR";
    return "BODYWEIGHT";
  }
  if (item && typeof item === "object" && item.equipmentCode) return String(item.equipmentCode).toUpperCase();
  return null;
}

/**
 * The adapter-resolved equipment set (EquipmentCodes) for the stored intake answers: an
 * explicitly declared list first (even an empty one — it fails closed on bodyweight only, never
 * silently inherits the full room), else the setup default. BODYWEIGHT is always included:
 * a client can always do a bodyweight exercise. B23-27.
 */
export function equipmentFromAnswers(answers) {
  if (!answers || typeof answers !== "object") return [...FULL_ROOM_EQUIPMENT];
  const training = answers.training || {};
  if (Array.isArray(training.equipment)) {
    const codes = new Set();
    for (const item of training.equipment) {
      const mapped = mapDeclaredEquipmentItem(item);
      if (mapped) codes.add(mapped);
    }
    codes.add("BODYWEIGHT");
    return [...codes];
  }
  const env = String(answers.training_environment || answers.training_location || "").toLowerCase();
  if (HOME_EQUIPMENT_BY_SETUP[env]) return [...HOME_EQUIPMENT_BY_SETUP[env]];
  // B23-27 Q1: machines-only narrows to selectorized machines + bodyweight for swaps (H7
  // override, swap list only; generation is unchanged). The adapter pre-normalizes this setup
  // to equipment ['SELECTORIZED_MACHINES'].
  if (env === "machines_only") return ["SELECTORIZED_MACHINES", "BODYWEIGHT"];
  if (env === "commercial_gym") return [...FULL_ROOM_EQUIPMENT];
  // Unknown setup, or no environment recorded: the adapter's GYM default is the full room.
  return [...FULL_ROOM_EQUIPMENT];
}

/** {setup, injuries, equipment} from the stored intake answers; nulls when unknown. */
export function trainingProfileFromAnswers(answers) {
  if (!answers || typeof answers !== "object") return { setup: null, injuries: [], conditions: [], equipment: [...FULL_ROOM_EQUIPMENT] };
  const setup = SETUP_BY_ENVIRONMENT[String(answers.training_environment || "").toLowerCase()] || null;
  const areas = Array.isArray(answers.injuries_map?.selected_areas) ? answers.injuries_map.selected_areas : [];
  const injuries = answers.injuries_map?.has_injuries === false
    ? []
    : areas.map((a) => String(a).trim()).filter((a) => a && a.toLowerCase() !== "none");
  return { setup, injuries, conditions: conditionsFromAnswers(answers), equipment: equipmentFromAnswers(answers) };
}

/** Declared medical condition codes, from any of the shapes the intake has been stored in. */
function conditionsFromAnswers(answers) {
  const form = answers.medical_conditions;
  const selected = Array.isArray(form) ? form : Array.isArray(form?.selected) ? form.selected : [];
  const canonical = Array.isArray(answers.medical?.conditions) ? answers.medical.conditions : [];
  const codes = [...selected, ...canonical]
    .map((c) => String(c?.conditionCode || c?.code || c || "").toUpperCase())
    .filter((c) => c && c !== "NONE");
  if (form?.hypertension || answers.medical?.hasHypertension === true) codes.push("HYPERTENSION");
  if (answers.medical?.hasHeartCondition === true) codes.push("HEART_CONDITION");
  return [...new Set(codes)];
}

/**
 * The setup to use: the client's own, narrowed further if the client asks (training at home today),
 * never widened past what they own.
 */
export function effectiveSetup(declared, requested) {
  const asked = ["GYM", "HOME", "BANDS"].includes(String(requested || "").toUpperCase()) ? String(requested).toUpperCase() : null;
  if (!declared) return asked || "GYM";
  if (!asked) return declared;
  return NARROWNESS[asked] > NARROWNESS[declared] ? asked : declared;
}

/**
 * The client a request is about: the signed-in client, or the client a coach names. Returns
 * {requester, client} (either may be null).
 */
export async function resolveRequestClient(req, clientCode) {
  const requester = req.user?.id ? await User.findByPk(req.user.id).catch(() => null) : null;
  if (!requester) return { requester: null, client: null };
  if (requester.role === "CLIENT") return { requester, client: requester };
  const code = String(clientCode || "").replace(/^#+/, "").trim();
  const client = ["COACH", "ADMIN"].includes(requester.role) && code
    ? await User.findOne({ where: { client_code: code } }).catch(() => null)
    : null;
  return { requester, client };
}

/** Only the program's own client, or a coach/admin, may change its exercises. */
export function mayEditProgram(requester, program) {
  if (!requester || !program) return false;
  if (["COACH", "ADMIN"].includes(requester.role)) return true;
  return Number(program.user_id) === Number(requester.id);
}
