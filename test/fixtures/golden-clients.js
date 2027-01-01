/**
 * The fixed clients of the golden plan matrix (test/golden-plans.test.js). Each one is the raw
 * intake form as the app submits it. Every answer is written down here, so a change of the form's
 * blank template cannot move a plan. All are inside the service scope: pregnancy, breastfeeding,
 * kidney disease, eating disorders and ages outside 14-55 get no plan at all.
 *
 * Adding or editing a client changes golden-plans.json: run UPDATE_GOLDEN=1 and review the diff.
 */

/** The clock the plans are built on (ages are derived from it). */
export const GOLDEN_NOW = "2026-09-21T08:00:00.000Z";

function form({
  gender, age, height, weight, neck, waist, hips, goal, neat = "moderate",
  conditions = [], medical = {}, allergies = ["none"], injuries = [], pain = null,
  religion = "OTHER", fastingStyle = "", meals = "3_meals_snack", fasting = "none",
  environment = "commercial_gym", days, experience, trainingAge, recent = "ACTIVE",
  budget = "MEDIUM",
}) {
  return {
    health_data_consent: { accepted: true, version: "1", accepted_at: GOLDEN_NOW },
    gender,
    age: String(age),
    height_cm: String(height),
    weight_kg: String(weight),
    circumferences: { neck_cm: String(neck), waist_cm: String(waist), hips_cm: String(hips) },
    primary_goal: goal,
    neat_level: neat,
    average_daily_steps: "",
    occupation_type: "DESK_OFFICE",
    dangerous_symptoms: ["NONE"],
    medical_conditions: {
      has_conditions: conditions.length > 0,
      selected: conditions.length > 0 ? conditions : ["none"],
      bariatric: { is_operated: conditions.includes("bariatric_surgery"), meal_capacity_grams: "", dumping_syndrome: false },
      diabetes: { type: "", uses_insulin: false, hba1c: "" },
      female_cases: { is_pcos: false, is_postpartum: false },
      ...medical,
    },
    injuries_map: {
      has_injuries: injuries.length > 0,
      selected_areas: injuries.length > 0 ? injuries : ["none"],
      pain_relieved_by_rest: injuries.length > 0 ? true : null,
      pain_level: pain,
      numbness: false,
      weakness: false,
    },
    cardio: { walkingAbility: "EASY" },
    current_meds_supplements_list: ["none"],
    current_meds_supplements: "",
    religion,
    christianFastingStyle: fastingStyle,
    strict_allergies: allergies,
    food_budget: budget,
    food_prep_ability: "FULL_KITCHEN",
    meal_structure: { meals_count: meals, intermittent_fasting: fasting },
    sleep_schedule: { pattern: "regular_night", average_hours: "6_7", bedtime_hour: "23:00" },
    smoking_status: "none",
    disliked_foods: [],
    dietary_preference: "none",
    training_environment: environment,
    training_logistics: { days_per_week: days, experience_level: experience, training_age: trainingAge, has_other_sports: false, sports_name: "none", hours_per_week: "" },
    recent_training: recent,
    focus_muscles: [],
  };
}

// coachConfirms: the engine holds this client for medical review, so the plan that reaches them is
// the one built after the coach confirms the review. Both states are recorded.
const client = (id, answers, { coachConfirms = false } = {}) => Object.freeze({ id, form: form(answers), coachConfirms });

export const GOLDEN_CLIENTS = Object.freeze([
  client("male_fat_loss_gym", {
    gender: "male", age: 30, height: 178, weight: 96, neck: 41, waist: 104, hips: 106, goal: "fat_loss",
    days: 4, experience: "intermediate", trainingAge: "1_2_years",
  }),
  client("female_recomposition_ramadan", {
    gender: "female", age: 27, height: 165, weight: 66, neck: 32, waist: 76, hips: 100, goal: "recomposition",
    religion: "MUSLIM", fasting: "ramadan", meals: "3_meals",
    days: 3, experience: "beginner", trainingAge: "under_6_months",
  }),
  client("male_lean_bulk_advanced_6days", {
    gender: "male", age: 24, height: 182, weight: 72, neck: 38, waist: 78, hips: 94, goal: "lean_bulk",
    neat: "very_active", meals: "4_to_5_meals", budget: "HIGH",
    days: 6, experience: "advanced", trainingAge: "over_4_years",
  }),
  client("female_young_underweight_asks_fat_loss", {
    gender: "female", age: 19, height: 166, weight: 46, neck: 29, waist: 60, hips: 84, goal: "fat_loss",
    environment: "home_gym", days: 3, experience: "beginner", trainingAge: "under_6_months", recent: "INCONSISTENT",
  }),
  client("male_severe_obesity_never_trained", {
    gender: "male", age: 38, height: 175, weight: 150, neck: 49, waist: 145, hips: 138, goal: "fat_loss",
    neat: "sedentary", days: 3, experience: "beginner", trainingAge: "never", recent: "RETURNING_AFTER_LONG_BREAK",
  }),
  // 55 is the oldest age the service plans for.
  client("female_55_bariatric_thyroid", {
    gender: "female", age: 55, height: 160, weight: 84, neck: 35, waist: 98, hips: 112, goal: "fat_loss",
    conditions: ["bariatric_surgery", "thyroid"], neat: "sedentary", meals: "4_to_5_meals",
    medical: { bariatric: { is_operated: true, meal_capacity_grams: "150_200", dumping_syndrome: true } },
    days: 3, experience: "beginner", trainingAge: "under_6_months", recent: "NONE_LAST_4_WEEKS",
  }, { coachConfirms: true }),
  client("male_knee_pain_5", {
    gender: "male", age: 33, height: 176, weight: 84, neck: 39, waist: 90, hips: 100, goal: "lean_bulk",
    injuries: ["knee"], pain: 5, days: 4, experience: "intermediate", trainingAge: "2_4_years",
  }),
  client("female_knee_pain_unknown", {
    gender: "female", age: 34, height: 163, weight: 70, neck: 33, waist: 82, hips: 103, goal: "fat_loss",
    injuries: ["knee"], pain: null, days: 4, experience: "intermediate", trainingAge: "1_2_years",
  }),
  client("male_back_shoulder_favism_christian_fasting", {
    gender: "male", age: 42, height: 174, weight: 88, neck: 40, waist: 98, hips: 104, goal: "recomposition",
    injuries: ["spine_back", "shoulder"], pain: 4, allergies: ["favism_g6pd"],
    religion: "CHRISTIAN", fastingStyle: "STRICT_VEGAN",
    days: 4, experience: "intermediate", trainingAge: "2_4_years",
  }),
  client("male_elbow_wrist_bands_home", {
    gender: "male", age: 29, height: 172, weight: 76, neck: 37, waist: 84, hips: 96, goal: "general_fitness",
    injuries: ["elbow", "wrist"], pain: 4, environment: "calisthenics_bands",
    days: 3, experience: "intermediate", trainingAge: "1_2_years",
  }),
  client("male_type2_diabetes_insulin", {
    gender: "male", age: 48, height: 173, weight: 95, neck: 42, waist: 108, hips: 106, goal: "fat_loss",
    conditions: ["diabetes"], medical: { diabetes: { type: "type2", uses_insulin: true, hba1c: "7.4" } },
    days: 3, experience: "beginner", trainingAge: "6_12_months", recent: "INCONSISTENT",
  }, { coachConfirms: true }),
  client("male_hypertension_gout_fasting_14_10", {
    gender: "male", age: 45, height: 177, weight: 101, neck: 43, waist: 110, hips: 108, goal: "fat_loss",
    conditions: ["hypertension", "gout"], fasting: "14_10", meals: "3_meals",
    days: 4, experience: "intermediate", trainingAge: "2_4_years",
  }),
  client("female_pcos_celiac_dairy_nuts", {
    gender: "female", age: 31, height: 162, weight: 79, neck: 34, waist: 92, hips: 110, goal: "fat_loss",
    medical: { female_cases: { is_pcos: true, is_postpartum: false } },
    allergies: ["gluten_celiac", "milk_allergy", "peanuts_tree_nuts"],
    environment: "machines_only", days: 3, experience: "beginner", trainingAge: "6_12_months",
  }),
  client("female_bodyweight_fish_eggs_soy", {
    gender: "female", age: 36, height: 158, weight: 60, neck: 31, waist: 74, hips: 96, goal: "general_fitness",
    allergies: ["fish_shellfish", "eggs", "soy"], budget: "LOW",
    environment: "home_bodyweight", days: 3, experience: "beginner", trainingAge: "under_6_months",
  }),
]);
