import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";

/**
 * Coach settings that must survive a redeploy (identity, payment details, packages).
 * `value` is a JSON string; appSettings.service.js is the only reader and writer.
 * A plain string column, so the backup copies it as is (raw read, raw insert).
 */
const AppSetting = sequelize.define(
  "AppSetting",
  {
    key: { type: DataTypes.STRING(64), primaryKey: true },
    value: { type: DataTypes.TEXT("long"), allowNull: false },
  },
  { tableName: "app_settings", timestamps: true },
);

export default AppSetting;
