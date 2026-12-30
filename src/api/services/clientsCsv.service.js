import { User, IntakeSubmission, Program, CheckinSubmission } from "../models/index.js";
import { decryptMedicalData } from "../../utils/crypto.js";

/** One CSV cell: always quoted, and never read by a spreadsheet as a formula. */
export function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

const GOALS_AR = { fat_loss: "نزول دهون ووزن", muscle_gain: "زيادة عضل ووزن", recomposition: "نزول دهون مع شد وبناء عضل", recomp: "نزول دهون مع شد وبناء عضل", general_fitness: "صحة عامة ولياقة", health: "صحة عامة ولياقة" };
const GENDERS_AR = { male: "ذكر", female: "أنثى" };

const newest = (rows) => (rows || []).slice().sort((a, b) => b.id - a.id);

function intakeAnswers(rows) {
  const sorted = newest(rows);
  const stored = (sorted.find((s) => s.status !== "IN_PROGRESS") || sorted[0])?.answers;
  if (!stored) return {};
  try {
    const raw = stored._isEncrypted ? stored.data : stored;
    const decoded = typeof raw === "string" ? decryptMedicalData(raw) : raw;
    return decoded?.answers || decoded || {};
  } catch {
    return {};
  }
}

/** Clients only. Goal, weight, calories and gender come from the latest intake and plan; unknown stays blank. */
export async function buildClientsCsv() {
  const clients = await User.findAll({
    where: { role: "CLIENT" },
    order: [["createdAt", "DESC"]],
    include: [
      { model: IntakeSubmission, as: "intakeSubmissions", attributes: ["id", "status", "answers"], separate: true },
      { model: Program, as: "programs", attributes: ["id", "program_data"], where: { status: "ACTIVE" }, required: false, separate: true },
      { model: CheckinSubmission, as: "checkinSubmissions", attributes: ["id", "week_number", "average_weight_kg"], separate: true },
    ],
  });

  const headers = ["المعرف", "الكود", "الاسم", "الهاتف", "النوع", "الهدف", "الوزن الحالي (كجم)", "السعرات المستهدفة", "حالة الاشتراك"];
  const rows = clients.map((client) => {
    const answers = intakeAnswers(client.intakeSubmissions);
    const plan = newest(client.programs)[0]?.program_data || {};
    const goal = answers.primary_goal || plan.client_profile?.goal || "";
    const checkin = (client.checkinSubmissions || [])
      .filter((c) => Number(c.average_weight_kg) > 0)
      .sort((a, b) => b.week_number - a.week_number || b.id - a.id)[0];
    const nutrition = plan.nutrition_program || {};
    const calories = nutrition.macro_targets?.calories_kcal || nutrition.targets?.target_calories
      || nutrition.targets?.total_calories || nutrition.targets?.calories_kcal
      || nutrition.daily_targets?.calories || plan.nutrition?.targets?.calories || "";
    return [
      client.id,
      client.client_code,
      client.full_name,
      client.phone_number,
      GENDERS_AR[String(answers.gender || "").toLowerCase()] || answers.gender,
      GOALS_AR[String(goal).toLowerCase()] || goal,
      checkin ? Number(checkin.average_weight_kg) : answers.weight_kg || answers.weight,
      calories,
      client.subscription_status,
    ];
  });

  return {
    count: clients.length,
    content: "\uFEFF" + [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n"),
  };
}
