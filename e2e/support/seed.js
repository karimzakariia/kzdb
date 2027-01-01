// Accounts for one journey, created through the models. Passwords live in memory only.
import { randomBytes, randomInt } from "node:crypto";
import bcrypt from "bcrypt";
import dotenv from "dotenv";
import { assertThrowawayDatabase } from "./guard.js";

dotenv.config({ quiet: true });

// Imported after the guard: loading the models opens the database connection settings.
async function models() {
  assertThrowawayDatabase();
  return import("../../src/api/models/index.js");
}

const password = () => randomBytes(12).toString("base64url");
const digits = (length) => String(randomInt(10 ** (length - 1), 10 ** length));

export async function createCoach() {
  const { User } = await models();
  const secret = password();
  const email = `coach-${digits(9)}@e2e.test`;
  await User.create({
    client_code: `E2E_COACH_${digits(9)}`, phone_number: `011${digits(8)}`, email, role: "COACH",
    password: await bcrypt.hash(secret, 10),
  });
  return { email, password: secret };
}

/** A paid client as the coach creates one. Without `withPassword` they choose it at first sign-in. */
export async function createClient({ withPassword = false } = {}) {
  const { User } = await models();
  const secret = password();
  const code = digits(6);
  const phone = `010${digits(8)}`;
  const name = `سامي رحلة ${code}`;
  const user = await User.create({
    client_code: code, phone_number: phone, full_name: name, role: "CLIENT",
    password: withPassword ? await bcrypt.hash(secret, 10) : null,
    payment_status: "PAID", subscription_status: "ACTIVE",
    subscription_end_date: new Date(Date.now() + 120 * 86400000),
  });
  return { id: user.id, code, phone, name, password: secret };
}

export async function closeDatabase() {
  const { default: sequelize } = await import("../../src/api/config/database.js");
  await sequelize.close();
}
