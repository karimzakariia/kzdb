// A signed-in API caller, used to set a journey up and to read back what was saved.
import { request as playwrightRequest, expect } from "@playwright/test";
import { EMPTY_MASTER_INTAKE } from "../../frontend/src/pages/FullIntakeForm.template.js";
import { buildHealthDataConsent } from "../../frontend/src/config/healthDataConsent.js";

export const INTAKE_WEIGHT_KG = 90;

async function apiSession(baseURL, path, body, prepare) {
  const context = await playwrightRequest.newContext({ baseURL });
  const csrf = (await (await context.get("/api/v1/auth/csrf-token")).json()).csrf_token;
  if (prepare) await prepare(context);
  let token;
  const call = async (method, url, data) => {
    const response = await context.fetch(url, {
      method,
      data,
      headers: { "X-CSRF-Token": csrf, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    return { status: response.status(), body: await response.json().catch(() => null) };
  };
  const signedIn = await call("POST", path, body);
  expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200);
  token = signedIn.body.token;
  return { call, dispose: () => context.dispose() };
}

export const clientApi = (baseURL, client) => apiSession(baseURL, "/api/v1/auth/login-fast",
  { client_code: client.code, phone_number: client.phone, password: client.password });

export const coachApi = (baseURL, coach) => apiSession(baseURL, "/api/v1/auth/login-email",
  { email: coach.email, password: coach.password },
  (context) => context.get("/zc", { maxRedirects: 0 }));

const intakeAnswers = () => ({
  ...EMPTY_MASTER_INTAKE,
  health_data_consent: buildHealthDataConsent(),
  gender: "male", age: "30", height_cm: "178", weight_kg: String(INTAKE_WEIGHT_KG),
  primary_goal: "fat_loss", neat_level: "sedentary",
  dangerous_symptoms: ["NONE"],
  medical_conditions: { has_conditions: false, selected: ["none"] },
  injuries_map: { has_injuries: false, selected_areas: ["none"] },
  strict_allergies: ["none"],
  training_environment: "commercial_gym",
  training_logistics: { days_per_week: 3, training_age: "1_2_years", experience_level: "intermediate" },
  recent_training: "ACTIVE",
});

/** A live plan the way production makes one: intake, engine draft, publish. */
export async function publishPlan(baseURL, coach, client) {
  const asClient = await clientApi(baseURL, client);
  const asCoach = await coachApi(baseURL, coach);
  const sent = await asClient.call("POST", "/api/v1/intake/submit",
    { client_code: client.code, phone_number: client.phone, ...intakeAnswers() });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
  const draft = await asCoach.call("POST", `/api/v1/intake/${sent.body.submission_id}/generate-draft`);
  expect(draft.status, JSON.stringify(draft.body)).toBe(200);
  const published = await asCoach.call("PUT", "/api/v1/programs/update-custom", {
    user_id: client.code, program_data: draft.body.master_program, publish: true,
    medical_review_confirmed: true, acknowledge_held_slots: true,
  });
  expect(published.status, JSON.stringify(published.body)).toBe(200);
  await asClient.dispose();
  await asCoach.dispose();
}
