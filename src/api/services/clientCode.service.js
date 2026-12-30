import sequelize from "../config/database.js";
import { User } from "../models/index.js";

const MAX_ATTEMPTS = 25;

function isCodeTaken(err) {
  const where = [
    ...Object.keys(err?.fields || {}),
    ...(err?.errors || []).map((e) => e.path),
    err?.parent?.sqlMessage,
  ].join(" ");
  if (err?.name === "SequelizeUniqueConstraintError") return where.includes("client_code");
  return err?.parent?.code === "ER_LOCK_DEADLOCK";
}

/**
 * Creates a client with the next sequential client_code (from 1001). The code is read and written in
 * one transaction; when a concurrent creation takes it first, the unique index refuses the insert and
 * the whole step runs again.
 */
export async function createClientWithNextCode(values) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await sequelize.transaction(async (transaction) => {
        const clients = await User.findAll({ where: { role: "CLIENT" }, attributes: ["client_code"], transaction });
        let next = clients.reduce((max, c) => {
          const num = parseInt(c.client_code, 10);
          return !isNaN(num) && num > max ? num : max;
        }, 1000) + 1;
        // A code held by a non-client account would otherwise be refused on every attempt.
        while (await User.findOne({ where: { client_code: String(next) }, attributes: ["id"], transaction })) next += 1;
        return User.create({ ...values, role: "CLIENT", client_code: String(next) }, { transaction });
      });
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !isCodeTaken(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 20 * Math.min(attempt, 5)));
    }
  }
}
