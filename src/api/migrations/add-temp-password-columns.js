/**
 * Batch 37 item 1 migration: temporary-password columns on `users`.
 *
 * DEPLOY NOTE (read before publishing): the two new columns do NOT appear
 * on the production database by themselves. Before deploying the batch-37
 * code (the User model reads these columns on ordinary queries), take a
 * verified backup, then run this migration on the server:
 *
 *   node src/api/migrations/add-temp-password-columns.js
 *   (or: npm run db:migrate:temp-password)
 *
 * It is explicit and idempotent: each column is added only when missing,
 * so running it twice is safe and the second run adds nothing. It fails
 * loudly (exit 1) instead of pretending success. Verify afterwards that
 * `users` has must_change_password and temp_password_expires_at before
 * restarting the app on the new code.
 */
import { DataTypes } from "sequelize";
import { pathToFileURL } from "node:url";
import sequelize from "../config/database.js";

const COLUMNS = {
  must_change_password: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  temp_password_expires_at: {
    type: DataTypes.DATE,
    allowNull: true,
  },
};

export async function ensureTempPasswordColumns(sequelizeInstance) {
  const queryInterface = sequelizeInstance.getQueryInterface();
  const existing = await queryInterface.describeTable("users");
  const added = [];
  for (const [name, definition] of Object.entries(COLUMNS)) {
    if (!existing[name]) {
      await queryInterface.addColumn("users", name, definition);
      added.push(name);
    }
  }
  return { added };
}

async function main() {
  await sequelize.authenticate();
  const { added } = await ensureTempPasswordColumns(sequelize);
  const after = await sequelize.getQueryInterface().describeTable("users");
  for (const name of Object.keys(COLUMNS)) {
    if (!after[name]) {
      throw new Error(`migration verification failed: users.${name} is still missing`);
    }
  }
  console.log(
    added.length
      ? `Added columns: ${added.join(", ")}`
      : "Nothing to add: both temporary-password columns already exist."
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
    .then(() => sequelize.close())
    .catch(async (err) => {
      console.error("add-temp-password-columns migration failed:", err.message);
      await sequelize.close().catch(() => {});
      process.exit(1);
    });
}
