import fs from "fs";
import path from "path";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import sequelize from "../config/database.js";
import { User, DeviceToken } from "../models/index.js";
import { recordAuthFailedAttempt, resetAuthAttempts } from "../middlewares/rateLimiter.js";
import { recordAuditEvent } from "../services/auditLog.service.js";
import { generateCsrfToken } from "../middlewares/csrfProtection.js";
import { serializeUserUnitPreferences, parseUserUnitPreferences } from "../../../frontend/src/utils/unitConverter.js";
import { restoreClientAccountService, isPurged } from "../services/deletionLifecycle.service.js";
import { isCoachEntryAllowed, COACH_ENTRY_COOKIE, coachEntryCookieOptions } from "../utils/coachEntry.js";
import { loadAppSettings, resolvePackage } from "../services/appSettings.service.js";
import { resolveEffectiveSubscription } from "../../execution-engines/subscription-state-engine.js";
import { userWithIntakeStatus } from "../utils/intakeStatus.js";

// Compared when there is no hash to check, so every refused email login does
// the same work. Same cost (10) as the stored password hashes.
const DUMMY_PASSWORD_HASH = "$2b$10$uBsxktoPSZNQpVXeHuOfveTp0XVSl4zhOdDUGu.b0Vzm5UyJAEVZ.";

const generateToken = (userOrId, tokenVersion = 1) => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("FATAL: JWT_SECRET environment variable is not defined");
  }
  const id = (userOrId && typeof userOrId === 'object') ? userOrId.id : userOrId;
  const version = (userOrId && typeof userOrId === 'object') ? (userOrId.token_version || 1) : (tokenVersion || 1);
  return jwt.sign({ id, token_version: version }, secret, {
    expiresIn: "30d",
  });
};

// Batch 37 item 1: server-generated temporary password for a coach reset.
// 16 chars from an unambiguous alphabet (no 0/O, 1/l/I look-alikes), drawn
// with crypto.randomInt. The plaintext exists only in the reset response
// (shown to the coach once) — storage is the bcrypt hash in `password`,
// and it is never written to audit/error logs or browser storage.
const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
const TEMP_PASSWORD_LENGTH = 16;
const TEMP_PASSWORD_TTL_MS = 48 * 60 * 60 * 1000;
const generateTemporaryPassword = () =>
  Array.from({ length: TEMP_PASSWORD_LENGTH }, () =>
    TEMP_PASSWORD_ALPHABET[crypto.randomInt(TEMP_PASSWORD_ALPHABET.length)]
  ).join("");

const isTempPasswordExpired = (user) =>
  !user.temp_password_expires_at ||
  new Date(user.temp_password_expires_at).getTime() <= Date.now();

// Same strength rules as changePassword: min 8 chars, common-password blocklist.
const WEAK_PASSWORDS = ["123456", "12345678", "123456789", "password", "admin", "root", "toor", "12345", "qwerty", "secret"];
const newPasswordProblem = (candidate) => {
  if (!candidate || String(candidate).length < 8) return "يجب ألا تقل كلمة المرور الجديدة عن 8 أحرف";
  if (WEAK_PASSWORDS.includes(String(candidate).toLowerCase())) return "كلمة المرور ضعيفة جداً وشائعة، يرجى اختيار كلمة مرور قوية";
  return null;
};

// Shared client lookup for the code + phone flows: the code is cleaned the
// same way loginFast always cleaned it, and the phone matches on full digits
// or the last 8 digits either way (the same lenient matching loginFast used
// before passwords existed). Returns the user or null; never throws for a
// missing user, so callers answer with the same generic 401 either way.
const findClientByCodeAndPhone = async (client_code, phone_number) => {
  const cleanCode = String(client_code).trim().replace(/^#+/, '').replace(/^client[-_]?/i, '');
  const cleanPhoneDigits = String(phone_number).replace(/\D/g, '');

  const user = await User.findOne({ where: { client_code: cleanCode } }) ||
             await User.findOne({ where: { id: isNaN(parseInt(cleanCode, 10)) ? 0 : parseInt(cleanCode, 10) } });
  if (!user) return null;

  const userPhoneDigits = String(user.phone_number || '').replace(/\D/g, '');
  const isPhoneMatch = (
    user.phone_number === String(phone_number).trim() ||
    userPhoneDigits === cleanPhoneDigits ||
    (cleanPhoneDigits.length >= 8 && userPhoneDigits.endsWith(cleanPhoneDigits.slice(-8))) ||
    (userPhoneDigits.length >= 8 && cleanPhoneDigits.endsWith(userPhoneDigits.slice(-8)))
  );
  return isPhoneMatch ? user : null;
};

// Pre-launch item 4: the public client form must refuse a staff code
// outright, with a neutral generic message. The old flow only recognised
// a staff account after the phone matched, so the coach code with any
// other phone answered the generic 401 — and the client form reads 401
// as "existing account, ask for the password", advancing the coach code
// to the password step. The code alone now decides: a staff code is
// refused (403, same neutral wording as wrong credentials, nothing
// revealed) before any phone matching, with or without the /zc gate —
// staff sign in through the coach form, never the client form.
const GENERIC_CLIENT_LOGIN_ERROR = "بيانات الدخول غير صحيحة. يرجى التأكد من كتابة كود المشترك ورقم الهاتف المسجل بشكل دقيق.";
const findStaffByClientCode = async (client_code) => {
  const cleanCode = String(client_code).trim().replace(/^#+/, '').replace(/^client[-_]?/i, '');
  if (!cleanCode) return null;
  const user = await User.findOne({ where: { client_code: cleanCode } }) ||
             await User.findOne({ where: { id: isNaN(parseInt(cleanCode, 10)) ? 0 : parseInt(cleanCode, 10) } });
  return (user && (user.role === 'ADMIN' || user.role === 'COACH')) ? user : null;
};
// Returns true when the request was refused as a staff code.
const refuseStaffClientCode = async (req, res, ip, client_code, flow) => {
  const staff = await findStaffByClientCode(client_code);
  if (!staff) return false;
  await recordAuthFailedAttempt(ip, client_code);
  recordAuditEvent({
    event: 'STAFF_CLIENT_FORM_BLOCKED',
    req,
    status: 'BLOCKED',
    details: { flow, coach_entry_gate: isCoachEntryAllowed(req) },
    userId: staff.id
  });
  res.status(403).json({ error: GENERIC_CLIENT_LOGIN_ERROR });
  return true;
};

// Pre-launch item 4: coach logout clears BOTH cookies — the session
// cookie and the /zc gate cookie. The gate cookie used to survive
// logout for its full 12 hours, so the client login page kept showing
// the coach form to whoever opened it next.
const clearCoachCookies = (res) => {
  const isProduction = process.env.NODE_ENV === 'production';
  res.clearCookie('coach_token', {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/'
  });
  const { maxAge, ...gateOptions } = coachEntryCookieOptions();
  res.clearCookie(COACH_ENTRY_COOKIE, gateOptions);
};

// S4-2: one-time password setup for accounts created without one (coach
// addClient / intake / program generation all create password-less users).
// Proved by the same code + phone pair loginFast used to accept, usable only
// while the account has NO password: once a password exists, changing it
// requires an authenticated session (changePassword) or a coach reset, so
// code + phone alone can never overwrite a chosen secret.
export const setClientPassword = async (req, res) => {
  const ip = req.clientIp || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  try {
    const { client_code, phone_number, new_password } = req.body;

    if (!client_code || !phone_number || !new_password) {
      return res.status(400).json({ error: "يرجى إدخال كود المشترك ورقم الهاتف وكلمة المرور الجديدة معاً" });
    }

    if (await refuseStaffClientCode(req, res, ip, client_code, 'set-password')) return;

    const user = await findClientByCodeAndPhone(client_code, phone_number);

    if (!user) {
      await recordAuthFailedAttempt(ip, client_code);
      return res.status(401).json({
        error: "بيانات الدخول غير صحيحة. يرجى التأكد من كتابة كود المشترك ورقم الهاتف المسجل بشكل دقيق."
      });
    }

    // Staff accounts must never be set up through the client flow.
    if (user.role === 'ADMIN' || user.role === 'COACH') {
      await recordAuthFailedAttempt(ip, client_code);
      return res.status(403).json({
        error: GENERIC_CLIENT_LOGIN_ERROR
      });
    }

    if (user.subscription_status === 'DEACTIVATED') {
      return res.status(403).json({
        error: "تم إغلاق هذا الحساب بناءً على طلبكم المسبق لحذف الحساب. لإعادة التفعيل واستعادة البيانات يرجى التواصل مع الإدارة."
      });
    }

    if (user.password) {
      return res.status(403).json({
        code: "PASSWORD_ALREADY_SET",
        error: "هذا الحساب له كلمة مرور بالفعل. لتغييرها سجّل الدخول ثم غيّرها من حسابك، أو اطلب من الكوتش إعادة تعيينها."
      });
    }

    // Same strength rules as changePassword: min 8 chars, common-password blocklist.
    const weakPasswords = ["123456", "12345678", "123456789", "password", "admin", "root", "toor", "12345", "qwerty", "secret"];
    if (new_password.length < 8) {
      return res.status(400).json({ error: "يجب ألا تقل كلمة المرور الجديدة عن 8 أحرف" });
    }
    if (weakPasswords.includes(new_password.toLowerCase())) {
      return res.status(400).json({ error: "كلمة المرور ضعيفة جداً وشائعة، يرجى اختيار كلمة مرور قوية" });
    }

    const hashedPassword = await bcrypt.hash(new_password, 10);
    const nextVersion = (user.token_version || 1) + 1;
    await user.update({ password: hashedPassword, token_version: nextVersion, must_change_password: false, temp_password_expires_at: null });

    recordAuditEvent({
      event: 'CLIENT_PASSWORD_SET',
      req,
      status: 'SUCCESS',
      details: { userId: user.id }
    });

    resetAuthAttempts(ip);
    const token = generateToken(user.id, nextVersion);
    return res.status(200).json({ user: await userWithIntakeStatus(user), token });
  } catch (err) {
    console.error("setClientPassword error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

// Batch 37 item 1: coach/admin reset of a client's password. The server
// generates a 16-char unambiguous temporary password, returns it to the
// coach exactly once (no retrieval path exists), stores only its bcrypt
// hash, and forces the client to replace it within 48 hours before any
// session opens (loginFast/loginEmail refuse a token, requireAuth refuses
// flagged accounts). The coach confirms by typing the client code; every
// session is revoked (token_version) and the client's device notification
// tokens are wiped, so a stolen device stops receiving notifications.
// A fresh reset overwrites the hash, killing any earlier temporary.
export const resetClientPassword = async (req, res) => {
  try {
    const { user_id, client_code, confirmation_client_code } = req.body || {};

    if (!user_id && !client_code) {
      return res.status(400).json({ error: "معرّف العميل (user_id أو client_code) مطلوب" });
    }

    const user = user_id
      ? await User.findByPk(user_id)
      : await User.findOne({ where: { client_code: String(client_code).trim() } });
    if (!user) {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }

    if (isPurged(user)) {
      return res.status(410).json({ error: "تم مسح هذا الحساب نهائياً ولا يمكن تعديله." });
    }

    if (user.role !== "CLIENT") {
      return res.status(403).json({ error: "إعادة تعيين كلمة المرور من هنا متاحة لحسابات المتدربين فقط." });
    }

    if (user.subscription_status === 'DEACTIVATED') {
      return res.status(403).json({
        error: "تم إغلاق هذا الحساب بناءً على طلبكم المسبق لحذف الحساب. لإعادة التفعيل واستعادة البيانات يرجى التواصل مع الإدارة."
      });
    }

    const normalizeCode = (value) => String(value ?? "").trim().replace(/^#+/, '').replace(/^client[-_]?/i, '');
    if (!confirmation_client_code || normalizeCode(confirmation_client_code) !== normalizeCode(user.client_code)) {
      recordAuditEvent({
        event: 'CLIENT_PASSWORD_RESET_BY_COACH',
        req,
        status: 'FAILED',
        details: { userId: user.id, resetBy: req.user?.id, reason: 'confirmation_mismatch' }
      });
      return res.status(400).json({
        code: "CONFIRMATION_MISMATCH",
        error: "كود العميل المكتوب للتأكيد غير مطابق. اكتب كود العميل نفسه لإتمام التصفير."
      });
    }

    const temporaryPassword = generateTemporaryPassword();
    const hashedPassword = await bcrypt.hash(temporaryPassword, 10);
    const nextVersion = (user.token_version || 1) + 1;
    const expiresAt = new Date(Date.now() + TEMP_PASSWORD_TTL_MS);

    const deviceTokensRemoved = await sequelize.transaction(async (transaction) => {
      await user.update({
        password: hashedPassword,
        token_version: nextVersion,
        must_change_password: true,
        temp_password_expires_at: expiresAt
      }, { transaction });
      return DeviceToken.destroy({ where: { user_id: user.id }, transaction });
    });

    recordAuditEvent({
      event: 'CLIENT_PASSWORD_RESET_BY_COACH',
      req,
      status: 'SUCCESS',
      details: { userId: user.id, resetBy: req.user?.id, deviceTokensRemoved, expiresAt: expiresAt.toISOString() }
    });

    return res.status(200).json({
      success: true,
      temporary_password: temporaryPassword,
      expires_at: expiresAt.toISOString(),
      client_code: user.client_code,
      message: "تم تصفير كلمة مرور المتدرب وإلغاء جميع جلساته. كلمة المرور المؤقتة تظهر مرة واحدة فقط وصالحة 48 ساعة، وسيُجبر المتدرب على تغييرها قبل فتح أي جلسة."
    });
  } catch (err) {
    console.error("resetClientPassword error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

// Batch 37 item 1: the ONLY way out of a temporary password. Proved by
// code + phone + the temporary itself; usable only while the account is
// flagged must_change_password (this is not an optional change screen).
// On success the flag and expiry clear, sessions rotate, and the normal
// session token is issued.
export const completeTempPasswordChange = async (req, res) => {
  const ip = req.clientIp || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  try {
    const { client_code, phone_number, temporary_password, new_password } = req.body || {};

    if (!client_code || !phone_number || !temporary_password || !new_password) {
      return res.status(400).json({ error: "يرجى إدخال كود المشترك ورقم الهاتف وكلمة المرور المؤقتة وكلمة المرور الجديدة معاً" });
    }

    if (await refuseStaffClientCode(req, res, ip, client_code, 'complete-temp-password-change')) return;

    const user = await findClientByCodeAndPhone(client_code, phone_number);
    if (!user) {
      await recordAuthFailedAttempt(ip, client_code);
      return res.status(401).json({
        error: "بيانات الدخول غير صحيحة. يرجى التأكد من كتابة كود المشترك ورقم الهاتف وكلمة المرور بشكل دقيق."
      });
    }

    if (user.role === 'ADMIN' || user.role === 'COACH') {
      await recordAuthFailedAttempt(ip, client_code);
      return res.status(403).json({
        error: GENERIC_CLIENT_LOGIN_ERROR
      });
    }

    if (user.subscription_status === 'DEACTIVATED') {
      return res.status(403).json({
        error: "تم إغلاق هذا الحساب بناءً على طلبكم المسبق لحذف الحساب. لإعادة التفعيل واستعادة البيانات يرجى التواصل مع الإدارة."
      });
    }

    if (!user.must_change_password || !user.password) {
      return res.status(403).json({
        code: "PASSWORD_CHANGE_NOT_REQUIRED",
        error: "هذا الحساب لا يحتاج تغيير كلمة مرور مؤقتة. سجّل الدخول بكلمة مرورك الحالية."
      });
    }

    const isTemporaryMatch = await bcrypt.compare(String(temporary_password), user.password);
    if (!isTemporaryMatch) {
      await recordAuthFailedAttempt(ip, client_code);
      recordAuditEvent({
        event: 'TEMP_PASSWORD_CHANGE_FAILED',
        req,
        status: 'FAILED',
        details: { reason: 'wrong_temporary' },
        userId: user.id
      });
      return res.status(401).json({
        error: "بيانات الدخول غير صحيحة. يرجى التأكد من كتابة كود المشترك ورقم الهاتف وكلمة المرور بشكل دقيق."
      });
    }

    if (isTempPasswordExpired(user)) {
      recordAuditEvent({
        event: 'TEMP_PASSWORD_CHANGE_FAILED',
        req,
        status: 'FAILED',
        details: { reason: 'temp_expired' },
        userId: user.id
      });
      return res.status(403).json({
        code: "TEMP_PASSWORD_EXPIRED",
        error: "انتهت صلاحية كلمة المرور المؤقتة. اطلب من الكوتش تصفيراً جديداً."
      });
    }

    if (String(new_password) === String(temporary_password)) {
      return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون مختلفة عن كلمة المرور المؤقتة" });
    }
    const problem = newPasswordProblem(new_password);
    if (problem) {
      return res.status(400).json({ error: problem });
    }

    const hashedPassword = await bcrypt.hash(String(new_password), 10);
    const nextVersion = (user.token_version || 1) + 1;
    await user.update({
      password: hashedPassword,
      token_version: nextVersion,
      must_change_password: false,
      temp_password_expires_at: null
    });

    recordAuditEvent({
      event: 'CLIENT_TEMP_PASSWORD_CHANGED',
      req,
      status: 'SUCCESS',
      details: { userId: user.id }
    });

    resetAuthAttempts(ip);
    const token = generateToken(user.id, nextVersion);
    return res.status(200).json({ success: true, user: await userWithIntakeStatus(user), token });
  } catch (err) {
    console.error("completeTempPasswordChange error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const loginFast = async (req, res) => {
  const ip = req.clientIp || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  try {
    const { client_code, phone_number, password } = req.body;

    if (!client_code || !phone_number) {
      return res.status(400).json({ error: "يرجى إدخال كود المشترك ورقم الهاتف المسجل معاً" });
    }

    if (await refuseStaffClientCode(req, res, ip, client_code, 'login-fast')) return;

    const user = await findClientByCodeAndPhone(client_code, phone_number);

    if (!user) {
      await recordAuthFailedAttempt(ip, client_code);
      recordAuditEvent({
        event: 'LOGIN_FAILED',
        req,
        status: 'FAILED',
        details: { flow: 'login-fast', reason: 'unknown_user' }
      });
      return res.status(401).json({ 
        error: "بيانات الدخول غير صحيحة. يرجى التأكد من كتابة كود المشترك ورقم الهاتف المسجل بشكل دقيق." 
      });
    }

    // Staff accounts must never authenticate with a code + phone pair (no secret involved).
    if (user.role === 'ADMIN' || user.role === 'COACH') {
      await recordAuthFailedAttempt(ip, client_code);
      recordAuditEvent({
        event: 'STAFF_LOGIN_FAST_BLOCKED',
        req,
        status: 'BLOCKED',
        details: { userId: user.id }
      });
      return res.status(403).json({
        error: GENERIC_CLIENT_LOGIN_ERROR
      });
    }

    if (user.subscription_status === 'DEACTIVATED') {
      return res.status(403).json({
        error: "تم إغلاق هذا الحساب بناءً على طلبكم المسبق لحذف الحساب. لإعادة التفعيل واستعادة البيانات يرجى التواصل مع الإدارة."
      });
    }

    // S4-2: code + phone alone is not a secret (codes are sequential from
    // 1000, phones match on the last 8 digits). Once the client has chosen
    // a password it is required on every login; a password-less account
    // must set one first (setClientPassword) and never gets a token here.
    // Wrong passwords answer with the same generic 401 as a wrong code or
    // phone, so the response never says which part was wrong.
    if (!user.password) {
      return res.status(403).json({
        code: "PASSWORD_NOT_SET",
        error: "هذا الحساب ليس له كلمة مرور بعد. اختر كلمة مرور أولاً ثم سجّل الدخول بها."
      });
    }

    const isPasswordMatch = await bcrypt.compare(password || "", user.password);
    if (!isPasswordMatch) {
      await recordAuthFailedAttempt(ip, client_code);
      recordAuditEvent({
        event: 'LOGIN_FAILED',
        req,
        status: 'FAILED',
        details: { flow: 'login-fast', reason: 'wrong_password' },
        userId: user.id
      });
      return res.status(401).json({
        error: "بيانات الدخول غير صحيحة. يرجى التأكد من كتابة كود المشترك ورقم الهاتف وكلمة المرور بشكل دقيق."
      });
    }

    // Batch 37 item 1: a correct temporary password proves the client but
    // opens NO session — the forced change comes first. Checked only after
    // the bcrypt match, so a wrong password still answers the generic 401
    // and never reveals the account is in a temporary state.
    if (user.must_change_password) {
      resetAuthAttempts(ip);
      if (isTempPasswordExpired(user)) {
        recordAuditEvent({
          event: 'LOGIN_FAILED',
          req,
          status: 'FAILED',
          details: { flow: 'login-fast', reason: 'temp_expired' },
          userId: user.id
        });
        return res.status(403).json({
          code: "TEMP_PASSWORD_EXPIRED",
          error: "انتهت صلاحية كلمة المرور المؤقتة. اطلب من الكوتش تصفيراً جديداً."
        });
      }
      return res.status(403).json({
        code: "MUST_CHANGE_PASSWORD",
        error: "كلمة المرور مؤقتة. اختر كلمة مرور جديدة أولاً، وبعدها تُفتح جلستك."
      });
    }

    resetAuthAttempts(ip);
    const token = generateToken(user);
    return res.status(200).json({ user: await userWithIntakeStatus(user), token });
  } catch (err) {
    console.error("loginFast error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const loginEmail = async (req, res) => {
  const ip = req.clientIp || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: "email and password are required" });
    }

    const user = await User.findOne({ where: { email } });

    // Coach entry: staff email login also requires the /zc entry cookie,
    // decided before the password is looked at. Client login is unaffected.
    const gateBlocked = Boolean(user) && (user.role === 'ADMIN' || user.role === 'COACH') && !isCoachEntryAllowed(req);
    const hasUsableHash = Boolean(user?.password) && !gateBlocked;

    // Every refusal does one bcrypt comparison, counts against the limiter
    // and answers the same 401; only the audit reason differs.
    const isMatch = await bcrypt.compare(String(password), hasUsableHash ? user.password : DUMMY_PASSWORD_HASH);
    if (!hasUsableHash || !isMatch) {
      await recordAuthFailedAttempt(ip, email);
      const known = Boolean(user?.password);
      recordAuditEvent({
        event: 'LOGIN_FAILED',
        req,
        status: 'FAILED',
        details: { flow: 'login-email', reason: !known ? 'unknown_user' : gateBlocked ? 'coach_entry_gate' : 'wrong_password' },
        ...(known ? { userId: user.id } : {})
      });
      return res.status(401).json({ error: "Invalid email or password" });
    }

    if (user.subscription_status === 'DEACTIVATED') {
      return res.status(403).json({ 
        error: "تم إغلاق هذا الحساب بناءً على طلبكم المسبق لحذف الحساب. لإعادة التفعيل واستعادة البيانات يرجى التواصل مع الإدارة." 
      });
    }

    // Batch 37 item 1: the email door obeys the same forced change — a
    // temporary password must not mint a session through any login flow.
    if (user.must_change_password) {
      resetAuthAttempts(ip);
      if (isTempPasswordExpired(user)) {
        return res.status(403).json({
          code: "TEMP_PASSWORD_EXPIRED",
          error: "انتهت صلاحية كلمة المرور المؤقتة. اطلب من الكوتش تصفيراً جديداً."
        });
      }
      return res.status(403).json({
        code: "MUST_CHANGE_PASSWORD",
        error: "كلمة المرور مؤقتة. اختر كلمة مرور جديدة أولاً، وبعدها تُفتح جلستك."
      });
    }

    resetAuthAttempts(ip);
    const token = generateToken(user);

    // S4-8 (Option A): Set httpOnly cookie for coach/admin sessions
    if (user.role === 'ADMIN' || user.role === 'COACH') {
      const isProduction = process.env.NODE_ENV === 'production';
      res.cookie('coach_token', token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60 * 1000 // 30 days
      });
    }

    return res.status(200).json({ user: await userWithIntakeStatus(user), token });
  } catch (err) {
    console.error("loginEmail error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

export const getProfile = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ error: "User not found" });

    await loadAppSettings();
    const pkg = resolvePackage(user.subscription_package);
    return res.status(200).json({
      user: await userWithIntakeStatus(user),
      // The subscription as it stands now; the client app locks its screens by this.
      subscription: {
        ...resolveEffectiveSubscription(user),
        package_code: user.subscription_package || null,
        package_name: pkg.name_ar,
        tier: pkg.tier,
      },
    });
  } catch (err) {
    console.error("getProfile error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

/**
 * طلب حذف الحساب من جانب المتدرب (Soft Deletion حصراً)
 * يستوفي متطلبات متجر أبل ومتجر جوجل دون حذف أي بيانات أو صور فعلياً
 * تظل كافة البيانات والصور وسجلات التمارين والتغذية محفوظة بالكامل للأبد للكوتش
 */
export const deleteAccount = async (req, res) => {
  try {
    // P1-B12: the account is always the authenticated caller. The old
    // `req.body?.user_id` fallback could never fire through this
    // requireAuth route; it only misled readers into thinking an
    // unauthenticated caller could deactivate an account by ID.
    const userId = req.user?.id;
    const clientCode = req.body?.client_code;

    let user = null;
    if (userId) {
      user = await User.findByPk(userId);
    }
    if (!user && clientCode) {
      user = await User.findOne({ where: { client_code: String(clientCode).trim() } });
    }

    if (!user) {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }

    // تعطيل الحساب صلب المنظومة دون حذف أي سجلات أو مجلدات صور مع إلغاء كافة الجلسات النشطة
    const nowIso = new Date().toISOString();
    const existingNotes = user.notes ? `${user.notes}\n` : '';
    const nextVersion = (user.token_version || 1) + 1;
    await user.update({
      subscription_status: 'DEACTIVATED',
      token_version: nextVersion,
      notes: `${existingNotes}[تم طلب حذف الحساب][DELETION_REQUESTED:${nowIso}]`
    });

    recordAuditEvent({
      event: 'ACCOUNT_DEACTIVATED_APP_STORE_COMPLIANCE',
      req,
      status: 'SUCCESS',
      details: {
        userId: user.id,
        clientCode: user.client_code,
        deletion_requested_at: nowIso
      }
    });

    return res.status(200).json({
      success: true,
      message: "تم حذف الحساب وإلغاء تسجيل الدخول وأرشفة البيانات بأمان وفق سياسة الخصوصية. يحق لك طلب استعادة الحساب عبر الكوتش خلال مهلة 90 يوماً من تاريخ الطلب."
    });
  } catch (err) {
    console.error("deleteAccount error:", err);
    return res.status(500).json({ error: "فشل تنفيذ العملية: " + err.message });
  }
};

/**
 * استعادة حساب متدرب معطل خلال مهلة الـ 90 يوماً (Coach-Only Restoration)
 */
export const restoreClientAccount = async (req, res) => {
  try {
    const { user_id, client_code, confirmation_channel } = req.body || {};
    const coachId = req.user?.id || req.adminUser?.id;

    const result = await restoreClientAccountService({
      user_id,
      client_code,
      coach_id: coachId,
      confirmation_channel: confirmation_channel || "REGISTERED_PHONE",
      req
    });

    return res.status(result.statusCode).json(
      result.success ? { success: true, message: result.message, user: result.user } : { error: result.error }
    );
  } catch (err) {
    console.error("restoreClientAccount error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

/**
 * تسجيل خروج الكوتش/الإدارة ومسح كوكيز الجلسة المحمية
 */
// Signing out also ends the staff session on the server: a copied token or a
// second coach_token cookie must stop working. Only a token that is still the
// current one counts, so a replayed old token cannot sign the coach out again.
const revokeStaffSessions = async (req) => {
  const candidates = [];
  const auth = req.headers?.authorization;
  if (auth && auth.startsWith('Bearer ')) candidates.push(auth.slice(7));
  const cookie = req.headers?.cookie?.match(/(?:^|;\s*)coach_token=([^;]+)/);
  if (cookie) candidates.push(decodeURIComponent(cookie[1]));

  const revoked = new Set();
  for (const token of candidates) {
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      continue;
    }
    if (!decoded?.id || revoked.has(decoded.id)) continue;
    const user = await User.findByPk(decoded.id, { attributes: ['id', 'role', 'token_version'] });
    if (!user || (user.role !== 'ADMIN' && user.role !== 'COACH')) continue;
    if (decoded.token_version !== user.token_version) continue;
    await user.update({ token_version: (user.token_version || 1) + 1 });
    revoked.add(user.id);
    recordAuditEvent({ event: 'LOGOUT', req, status: 'SUCCESS', userId: user.id });
  }
};

export const logout = async (req, res) => {
  try {
    clearCoachCookies(res);
    await revokeStaffSessions(req);
    return res.status(200).json({ success: true, message: "تم تسجيل الخروج بنجاح." });
  } catch (err) {
    console.error("logout error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};

/**
 * تغيير كلمة المرور مع إلغاء كافة الجلسات النشطة الأخرى فوراً (Session Revocation)
 */
export const changePassword = async (req, res) => {
  const ip = req.clientIp || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  try {
    const userId = req.user?.id;
    const { current_password, new_password } = req.body;

    if (!new_password) {
      return res.status(400).json({ error: "كلمة المرور الجديدة مطلوبة" });
    }

    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }

    // A no-password account (password is NULL) has no current password to
    // check: the session token alone authorizes the change (owner decision
    // 2026-11-07 — no fake current-password check, no coach review). A
    // password account still needs its correct current password.
    if (user.password) {
      if (!current_password) {
        return res.status(400).json({ error: "كلمة المرور الحالية مطلوبة" });
      }
      const isMatch = await bcrypt.compare(current_password, user.password);
      if (!isMatch) {
        // B3-2 (#29): a wrong current password is a failed auth attempt, like
        // a failed login — it must consume the auth limiter budget (5 per
        // 15 minutes on this route) instead of being guessable without end.
        await recordAuthFailedAttempt(ip, String(user.id));
        return res.status(401).json({ error: "كلمة المرور الحالية غير صحيحة" });
      }
      if (current_password === new_password) {
        return res.status(400).json({ error: "كلمة المرور الجديدة يجب أن تكون مختلفة عن كلمة المرور الحالية" });
      }
    }

    // معايير قوة كلمة المرور
    const weakPasswords = ["123456", "12345678", "123456789", "password", "admin", "root", "toor", "12345", "qwerty", "secret"];
    if (new_password.length < 8) {
      return res.status(400).json({ error: "يجب ألا تقل كلمة المرور الجديدة عن 8 أحرف" });
    }
    if (weakPasswords.includes(new_password.toLowerCase())) {
      return res.status(400).json({ error: "كلمة المرور ضعيفة جداً وشائعة، يرجى اختيار كلمة مرور قوية" });
    }

    // تشفير كلمة المرور الجديدة ورفع إصدار التوكن لإلغاء جميع الجلسات القديمة
    const hashedPassword = await bcrypt.hash(new_password, 10);
    const nextVersion = (user.token_version || 1) + 1;

    await user.update({
      password: hashedPassword,
      token_version: nextVersion,
      must_change_password: false,
      temp_password_expires_at: null
    });

    recordAuditEvent({
      event: 'PASSWORD_CHANGE_SESSION_REVOKED',
      req,
      status: 'SUCCESS',
      details: {
        userId: user.id,
        new_token_version: nextVersion
      }
    });

    // إصدار توكن جديد محدث للجلسة الحالية
    // B3-2 (#29): like a successful login, a proven-correct password clears
    // the failure budget for this IP.
    resetAuthAttempts(ip);
    const freshToken = generateToken(user.id, nextVersion);

    return res.status(200).json({
      success: true,
      message: "تم تغيير كلمة المرور بنجاح، وإلغاء كافة الجلسات النشطة على الأجهزة الأخرى.",
      token: freshToken
    });
  } catch (err) {
    console.error("changePassword error:", err);
    return res.status(500).json({ error: "فشل تغيير كلمة المرور: " + err.message });
  }
};

/**
 * تسجيل الخروج من كافة الأجهزة وإلغاء الجلسات النشطة (Revoke All Sessions)
 */
export const logoutAll = async (req, res) => {
  try {
    const userId = req.user?.id;
    const user = await User.findByPk(userId);
    if (!user) {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }

    const nextVersion = (user.token_version || 1) + 1;
    await user.update({ token_version: nextVersion });
    clearCoachCookies(res);

    recordAuditEvent({
      event: 'LOGOUT_ALL_SESSIONS',
      req,
      status: 'SUCCESS',
      details: {
        userId: user.id,
        new_token_version: nextVersion
      }
    });

    return res.status(200).json({
      success: true,
      message: "تم تسجيل الخروج من كافة الأجهزة وإلغاء جميع الجلسات النشطة بنجاح."
    });
  } catch (err) {
    console.error("logoutAll error:", err);
    return res.status(500).json({ error: "فشل تسجيل الخروج: " + err.message });
  }
};

/**
 * نقطة الحصول على توكن CSRF للعمليات التحويلية
 */
export const getCsrfTokenController = (req, res) => {
  const identifier = req.user?.id || req.ip || 'guest';
  const csrfToken = generateCsrfToken(identifier);
  return res.status(200).json({
    csrf_token: csrfToken
  });
};

/**
 * تحديث تفضيلات وحدات القياس للمتدرب (أوزان التمارين، وزن الجسم، المقاسات)
 */
export const updatePreferences = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.id);
    if (!user) return res.status(404).json({ error: "المستخدم غير موجود" });

    const newPrefs = req.body || {};
    user.notes = serializeUserUnitPreferences(user.notes, newPrefs);
    await user.save();

    return res.status(200).json({
      success: true,
      message: "تم حفظ تفضيلات وحدات القياس بنجاح",
      preferences: parseUserUnitPreferences(user.notes),
      user,
    });
  } catch (err) {
    console.error("updatePreferences error:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
};


