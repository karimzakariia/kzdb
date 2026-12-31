import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  PAYMENT_CHANNELS,
  normalizePaymentChannel,
  paymentChannelLabel,
} from "../frontend/src/config/payment-channels.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// B28 (P13 / K4) — the payment lifecycle: creating a code is the payment,
// the channel is recorded at creation, and an expired subscription locks
// new publishes until the coach renews.

// --- The shared channel list -------------------------------------------------
describe("B28 P13: one canonical channel list", () => {
  it("offers exactly the four channels", () => {
    expect(PAYMENT_CHANNELS.map((c) => c.id)).toEqual(["CASH", "VCASH", "INSTAPAY", "VISA"]);
  });
  it("reads legacy values as their canonical twin, never invents one", () => {
    expect(normalizePaymentChannel("VODAFONE_CASH")).toBe("VCASH");
    expect(normalizePaymentChannel("CARD")).toBe("VISA");
    expect(normalizePaymentChannel("BANK")).toBeNull();
    expect(paymentChannelLabel(null)).toBe("غير محددة");
    expect(paymentChannelLabel("VODAFONE_CASH")).toBe("فودافون كاش");
    expect(paymentChannelLabel("CARD")).toBe("فيزا");
    expect(paymentChannelLabel("BANK")).toBe("تحويل بنكي");
  });
});

// --- Creation modal -----------------------------------------------------------
describe("B28 P13: the creation modal records the channel", () => {
  it("picks from the shared four and sends the choice with the creation", () => {
    const src = read("frontend/src/components/modals/NewClientQuickModal.jsx");
    expect(src).toContain("PAYMENT_CHANNELS");
    expect(src).toContain("paymentChannel");
    expect(src).toContain("قناة الدفع");
    expect(src).toContain("payment_method: paymentChannel");
    // T1-15: no channel is preselected; the coach picks the one the money arrived on.
    expect(src).not.toContain("setPaymentChannel('INSTAPAY')");
    expect(src).toContain("if (!paymentChannel)");
    expect(src).toContain("قناة الدفع:");
  });
  it("sends the duration the package carries", () => {
    expect(read("frontend/src/components/modals/NewClientQuickModal.jsx"))
      .toContain("subscription_duration_days: finalTotalDays");
  });
});

// --- Renewal modal -------------------------------------------------------------
describe("B28 P13: the renewal modal offers the same four channels", () => {
  it("no longer offers bank, online or other as channels", () => {
    const src = read("frontend/src/components/modals/FlexibleRenewalModal.jsx");
    expect(src).toContain("export const PAYMENT_METHODS = PAYMENT_CHANNELS");
    expect(src).not.toContain("id: 'BANK'");
    expect(src).not.toContain("id: 'ONLINE'");
    expect(src).not.toContain("id: 'OTHER'");
    expect(src).toContain("paymentChannelLabel(paymentMethod)");
  });
});

// --- Financials ------------------------------------------------------------------
describe("B28 P13: financials never invent a payment channel", () => {
  it("shows the stored channel, or that none is recorded", () => {
    const src = read("frontend/src/pages/FinancialsRenewalsDashboard.jsx");
    expect(src).not.toContain("فودافون كاش / إنستاباي");
    expect(src).toContain("paymentMethod: c.payment_method || null");
    expect(src).toContain("paymentChannelLabel(client.paymentMethod)");
  });
});

// --- Intake submissions counter ---------------------------------------------------
describe("B28 P13: the intake page counts the client's paid status", () => {
  it("filter, counter and rows read the client's payment status", () => {
    const src = read("frontend/src/pages/IntakeSubmissions.jsx");
    expect(src).toContain("sub.user?.payment_status !== 'PAID'");
    expect(src).toContain("s.user?.payment_status === 'PAID'");
    expect(src).not.toContain("PAYMENT_CONFIRMED");
    expect(src).not.toContain("sub.payment_status");
  });
});

// --- Server: creation, renewal, publish lock ---------------------------------------
describe("B28 P13: the server enforces the lifecycle", () => {
  it("addClient canonicalises the code and honours the sent duration", () => {
    const src = read("src/api/controllers/client.controller.js");
    expect(src).toContain("canonicalizePackageCode(subscription_package)");
    // Step 3: the default length is the chosen package's, not a fixed 120.
    expect(src).toContain("resolveSubscriptionDays(subscription_duration_days, pkg.total_days)");
    expect(src).toContain("normalizePaymentChannel(payment_method)");
    expect(src).toContain("payment_status: 'PAID'");
  });
  it("renewal stores the channel canonically", () => {
    expect(read("src/api/controllers/subscription.controller.js"))
      .toContain("normalizePaymentChannel(payment_method)");
  });
  it("a manual publish is refused while the subscription is expired", () => {
    const src = read("src/api/controllers/program.controller.js");
    expect(src).toContain('code: "SUBSCRIPTION_EXPIRED"');
    expect(src).toContain("جدّد الاشتراك أولاً قبل نشر خطة جديدة");
  });
});
