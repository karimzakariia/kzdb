import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";
import { parseUserUnitPreferences } from "../../../frontend/src/utils/unitConverter.js";
import { GENERIC_CLIENT_PLACEHOLDER_NAMES } from "../utils/clientDisplayName.js";

const User = sequelize.define("User", {
  id: {
    type: DataTypes.INTEGER,
    autoIncrement: true,
    primaryKey: true,
  },
  client_code: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  phone_number: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  email: {
    type: DataTypes.STRING,
    allowNull: true,
    unique: true,
  },
  password: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  token_version: {
    type: DataTypes.INTEGER,
    defaultValue: 1,
    allowNull: false,
  },
  // Batch 37 item 1: coach reset mints a temporary password (stored only
  // as the bcrypt hash in `password`); the client must replace it before
  // any session opens, and it dies at temp_password_expires_at (48h).
  // Columns are added by src/api/migrations/add-temp-password-columns.js —
  // run that migration BEFORE deploying code that reads them.
  must_change_password: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    allowNull: false,
  },
  temp_password_expires_at: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  full_name: {
    type: DataTypes.STRING,
    allowNull: true,
    // B26-C5: a generic placeholder stored as a name is not a name. The
    // intake / plan create paths used to persist "متدرب جديد" (and its
    // draft variant) when no name was supplied, and every display then
    // showed it. A stored placeholder reads back as no name, so no
    // surface can present it as the client's name again. The stored value
    // itself is left untouched (history is not rewritten); writes still
    // store exactly what was assigned.
    get() {
      const raw = this.getDataValue("full_name");
      if (raw == null) return null;
      const cleaned = String(raw).replace(/\s+/g, " ").trim();
      if (!cleaned || GENERIC_CLIENT_PLACEHOLDER_NAMES.has(cleaned)) return null;
      return raw;
    },
  },
  role: {
    type: DataTypes.ENUM("ADMIN", "COACH", "CLIENT"),
    defaultValue: "CLIENT",
    allowNull: false,
  },
  package_tier: {
    type: DataTypes.VIRTUAL,
    get() {
      return this.getDataValue('subscription_package') || 'ELITE';
    },
    set(val) {
      this.setDataValue('package_tier', val);
      this.setDataValue('subscription_package', val);
    }
  },
  duration_months: {
    type: DataTypes.VIRTUAL,
    get() {
      return this.getDataValue('_duration_months') || 4;
    },
    set(val) {
      this.setDataValue('_duration_months', val);
    }
  },
  subscription_package: {
    type: DataTypes.STRING,
    defaultValue: "ELITE",
    allowNull: true,
  },
  subscription_price: {
    type: DataTypes.FLOAT,
    defaultValue: 2500,
    allowNull: true,
  },
  payment_status: {
    type: DataTypes.STRING,
    defaultValue: "PENDING", // PENDING | PAID | UNPAID
    allowNull: true,
  },
  payment_method: {
    type: DataTypes.STRING,
    defaultValue: "INSTAPAY", // B28 (P13 / K4) canonical: CASH | VCASH | INSTAPAY | VISA; legacy reads: VODAFONE_CASH -> VCASH, CARD -> VISA
    allowNull: true,
  },
  plan_approval_status: {
    type: DataTypes.STRING,
    defaultValue: "PENDING_COACH_REVIEW", // PENDING_COACH_REVIEW | DRAFT | APPROVED | PUBLISHED
    allowNull: true,
  },
  subscription_start_date: {
    type: DataTypes.DATE,
    defaultValue: DataTypes.NOW,
    allowNull: true,
  },
  subscription_end_date: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  subscription_status: {
    type: DataTypes.STRING,
    defaultValue: "ACTIVE", // ACTIVE | EXPIRING_SOON | EXPIRED
    allowNull: true,
  },
  avatar: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  enable_rest_timer: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    allowNull: false,
  },
  enable_weight_logging: {
    type: DataTypes.BOOLEAN,
    defaultValue: false,
    allowNull: false,
  },
}, {
  tableName: "users",
  timestamps: true,
});

// Never serialize the password hash into API responses (raw queries such as backups are unaffected).
User.prototype.toJSON = function toJSON() {
  const values = { ...this.get({ plain: true }) };
  delete values.password;
  delete values.must_change_password;
  delete values.temp_password_expires_at;
  values.preferences = parseUserUnitPreferences(values.notes);
  return values;
};

export default User;
