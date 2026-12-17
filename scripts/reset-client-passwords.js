/**
 * Reset the password of TEST client accounts from the server terminal.
 *
 * The coach dashboard reset (Batch 37 item 1) generates a one-time
 * temporary password server-side; the admin endpoint is
 * POST /api/v1/auth/reset-client-password (resetClientPassword in
 * src/api/controllers/auth.controller.js). This script mirrors that
 * endpoint's effects for TEST accounts only, for use on the server by the
 * coach himself — the typed password here is a temporary in effect too:
 * it expires in 48 hours and the client is forced to change it before
 * any session opens:
 *
 *   /opt/alt/alt-nodejs22/root/usr/bin/node scripts/reset-client-passwords.js 1003 1004 1005 1006
 *
 * Safety rails:
 * - Only the test client codes 1001-1006 are accepted. Any other code aborts
 *   the whole run before anything is read or written.
 * - The new password is typed once (hidden, never echoed, never logged),
 *   typed again to confirm, and the SAME password is applied to every code
 *   listed. The password and its hash are never printed.
 * - One shared readline interface is used for both prompts, and if input ends
 *   early the run aborts loudly with an error instead of exiting silently.
 *
 * Behaviour mirrored from resetClientPassword:
 * - The account must exist, have role CLIENT, and not be DEACTIVATED.
 * - Password rules: minimum 8 characters + the app's common-password
 *   blocklist (the list is inlined in the controller, so it is copied here
 *   verbatim — keep the two in sync).
 * - bcrypt hash with cost 10 (the endpoint's cost).
 * - must_change_password is set with a 48-hour temp_password_expires_at,
 *   so the typed password only unlocks the forced-change step.
 * - token_version is incremented, revoking every existing session at once,
 *   and the client's device notification tokens are wiped.
 * - The same audit event is written through the app's own audit service:
 *   CLIENT_PASSWORD_RESET_BY_COACH / SUCCESS, details { userId, resetBy,
 *   deviceTokensRemoved, expiresAt } — never the password itself.
 *   A terminal script has no coach session, so the actor is recorded as
 *   SERVER_SCRIPT instead of a user id.
 */
import readline from "node:readline";
import bcrypt from "bcrypt";
import sequelize from "../src/api/config/database.js";
import { User, DeviceToken } from "../src/api/models/index.js";
import { recordAuditEvent } from "../src/api/services/auditLog.service.js";

const ALLOWED_CLIENT_CODES = ["1001", "1002", "1003", "1004", "1005", "1006"];
const ACTOR = "SERVER_SCRIPT";

// Copied verbatim from resetClientPassword (auth.controller.js): minimum
// length 8 + this common-password blocklist, compared case-insensitively.
const WEAK_PASSWORDS = ["123456", "12345678", "123456789", "password", "admin", "root", "toor", "12345", "qwerty", "secret"];
const MIN_PASSWORD_LENGTH = 8;
const BCRYPT_COST = 10;

// One shared interface for both prompts. Creating a fresh readline per
// question lets the first one swallow buffered input, leaving the second
// question unanswered and the process exiting silently with code 0.
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let currentPrompt = "";
let pendingReject = null;
rl._writeToOutput = (text) => {
  if (currentPrompt && text.includes(currentPrompt)) rl.output.write(text);
};
rl.on("close", () => {
  if (pendingReject) {
    const reject = pendingReject;
    pendingReject = null;
    reject(new Error("انتهى الإدخال قبل إتمام الخطوات. لم يتم تغيير أي شيء."));
  }
});

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve, reject) => {
    currentPrompt = question;
    pendingReject = reject;
    rl.question(question, (answer) => {
      pendingReject = null;
      currentPrompt = "";
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

function validatePassword(pwd) {
  if (pwd.length < MIN_PASSWORD_LENGTH) return `كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف.`;
  if (WEAK_PASSWORDS.includes(pwd.toLowerCase())) return "كلمة المرور شائعة وضعيفة.";
  return null;
}

async function resetOne(clientCode, password) {
  const user = await User.findOne({ where: { client_code: clientCode } });
  if (!user) return `لا يوجد حساب بالكود ${clientCode}.`;
  if (user.role !== "CLIENT") return `الحساب ${clientCode} ليس حساب متدرب (الدور الحالي: ${user.role}).`;
  if (user.subscription_status === "DEACTIVATED") return `الحساب ${clientCode} مغلق (محذوف) ولا يمكن إعادة تعيين كلمة مروره.`;

  const hashedPassword = await bcrypt.hash(password, BCRYPT_COST);
  const nextVersion = (user.token_version || 1) + 1;
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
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
    event: "CLIENT_PASSWORD_RESET_BY_COACH",
    status: "SUCCESS",
    userId: ACTOR,
    userRole: "ADMIN",
    details: { userId: user.id, resetBy: ACTOR, deviceTokensRemoved, expiresAt: expiresAt.toISOString() }
  });

  return null;
}

async function main() {
  const codes = [...new Set(process.argv.slice(2).map((c) => String(c).trim()).filter(Boolean))];

  if (codes.length === 0) {
    console.error("الاستخدام: node scripts/reset-client-passwords.js <كود عميل> [كود آخر...] — الأكواد المسموحة: 1001 إلى 1006 فقط.");
    process.exit(1);
  }
  const refused = codes.filter((c) => !ALLOWED_CLIENT_CODES.includes(c));
  if (refused.length > 0) {
    console.error(`تم الرفض: الكود ${refused.join("، ")} خارج قائمة عملاء التجربة المسموحة (1001 إلى 1006). لم يتم تغيير أي شيء.`);
    process.exit(1);
  }

  if (!process.stdin.isTTY) {
    console.error("يجب تشغيل السكربت من طرفية تفاعلية (TTY) لإدخال كلمة المرور بشكل مخفي.");
    process.exit(1);
  }

  const password = await ask("كلمة المرور الجديدة (ستُطبق على كل الأكواد المذكورة): ", { hidden: true });
  const problem = validatePassword(password);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const confirm = await ask("تأكيد كلمة المرور: ", { hidden: true });
  if (confirm !== password) {
    console.error("كلمتا المرور غير متطابقتين. لم يتم تغيير أي شيء.");
    process.exit(1);
  }
  rl.close();

  let failures = 0;
  for (const code of codes) {
    try {
      const error = await resetOne(code, password);
      if (error) {
        failures += 1;
        console.error(`فشل ${code}: ${error}`);
      } else {
        console.log(`تمت إعادة تعيين كلمة مرور العميل ${code} كمؤقتة صالحة 48 ساعة مع إجبار التغيير وإلغاء كل جلساته السابقة.`);
      }
    } catch (err) {
      failures += 1;
      console.error(`فشل ${code}: ${err.message}`);
    }
  }
  console.log(`انتهى: ${codes.length - failures} من ${codes.length} تم بنجاح.`);
  if (failures > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error("فشل إعادة تعيين كلمة المرور:", err.message);
    process.exitCode = 1;
  })
  .finally(() => {
    rl.close();
    return sequelize.close().catch(() => {});
  });
