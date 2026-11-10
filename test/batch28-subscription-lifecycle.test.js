import test from "node:test";
import assert from "node:assert/strict";

import { addClient } from "../src/api/controllers/client.controller.js";
import { renewSubscription } from "../src/api/controllers/subscription.controller.js";
import { updateCustomProgram } from "../src/api/controllers/program.controller.js";
import { User } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import {
  canonicalizePackageCode,
  normalizePaymentChannel,
  resolveSubscriptionDays,
  PAYMENT_CHANNEL_IDS,
} from "../src/api/utils/paymentChannels.js";
import { PAYMENT_CHANNELS } from "../frontend/src/config/payment-channels.js";

// B28 (P13 / K4): creating a client code IS the payment — Karim collects the
// money first — so creation activates the subscription with the package's
// price and duration and records the channel; at renewal the plan locks
// until the coach renews and picks the channel again.

// The open connection pool keeps the event loop alive; close it like the
// other DB-backed test files do.
test.after(async () => {
  await sequelize.close().catch(() => {});
});

function mockRes() {
  const out = { status: 200, body: null };
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  return { res, out };
}

async function cleanupPhones(phones) {
  for (const phone of phones) {
    const user = await User.findOne({ where: { phone_number: phone } }).catch(() => null);
    if (user) await user.destroy().catch(() => {});
  }
}

// --- Pure: package codes, durations, channels -------------------------------
test("B28 P13: the modal marketing codes canonicalise to PACKAGE_CONFIG codes", () => {
  assert.equal(canonicalizePackageCode("MAX_4M"), "MAX_3_PLUS_1");
  assert.equal(canonicalizePackageCode("ELITE_4M"), "ELITE_3_PLUS_1");
  assert.equal(canonicalizePackageCode("MAX_8M"), "MAX_6M_PLUS_2");
  assert.equal(canonicalizePackageCode("ELITE_8M"), "ELITE_6M_PLUS_2");
  assert.equal(canonicalizePackageCode("MAX_3_PLUS_1"), "MAX_3_PLUS_1");
  assert.equal(canonicalizePackageCode("SOMETHING_ELSE"), "SOMETHING_ELSE");
});

test("B28 P13: the sent duration wins, an absent or absurd one keeps 120 days", () => {
  assert.equal(resolveSubscriptionDays(247), 247);
  assert.equal(resolveSubscriptionDays("240"), 240);
  assert.equal(resolveSubscriptionDays(undefined), 120);
  assert.equal(resolveSubscriptionDays(0), 120);
  assert.equal(resolveSubscriptionDays(-5), 120);
  assert.equal(resolveSubscriptionDays(9999), 120);
  assert.equal(resolveSubscriptionDays("junk"), 120);
});

test("B28 P13: channels normalise, legacy values read as their canonical twin", () => {
  assert.equal(normalizePaymentChannel("VCASH"), "VCASH");
  assert.equal(normalizePaymentChannel("VISA"), "VISA");
  assert.equal(normalizePaymentChannel("VODAFONE_CASH"), "VCASH");
  assert.equal(normalizePaymentChannel("CARD"), "VISA");
  assert.equal(normalizePaymentChannel("BANK"), null);
  assert.equal(normalizePaymentChannel(""), null);
  assert.equal(normalizePaymentChannel(undefined), null);
});

test("B28 P13: server and frontend agree on the four canonical channels", () => {
  assert.deepEqual(PAYMENT_CHANNEL_IDS, PAYMENT_CHANNELS.map((c) => c.id));
  assert.deepEqual(PAYMENT_CHANNELS.map((c) => c.id), ["CASH", "VCASH", "INSTAPAY", "VISA"]);
});

// --- addClient end-to-end ----------------------------------------------------
test("B28 P13: addClient honours the sent duration, canonical code and channel", async () => {
  const phone = "01099002801";
  await cleanupPhones([phone]);
  try {
    const { res, out } = mockRes();
    await addClient({ body: {
      phone_number: phone,
      full_name: "B28 P13 Client",
      subscription_package: "MAX_8M",
      subscription_price: 8000,
      subscription_duration_days: 247,
      payment_method: "VCASH",
    } }, res);
    assert.equal(out.status, 201, JSON.stringify(out.body));
    const saved = await User.findOne({ where: { phone_number: phone } });
    assert.equal(saved.subscription_package, "MAX_6M_PLUS_2", "the stored code must resolve in PACKAGE_CONFIG");
    assert.equal(saved.subscription_price, 8000, "the sent price is kept");
    assert.equal(saved.payment_status, "PAID", "creating the code is the payment");
    assert.equal(saved.payment_method, "VCASH", "the picked channel is recorded");
    assert.equal(saved.subscription_status, "ACTIVE");
    const days = Math.round((new Date(saved.subscription_end_date) - new Date(saved.subscription_start_date)) / 86400000);
    assert.equal(days, 247, "base + bonus days activate the subscription");
  } finally {
    await cleanupPhones([phone]);
  }
});

test("B28 P13: addClient maps a legacy channel and defaults an absent duration", async () => {
  const phone = "01099002802";
  await cleanupPhones([phone]);
  try {
    const { res, out } = mockRes();
    await addClient({ body: {
      phone_number: phone,
      full_name: "B28 P13 Legacy",
      subscription_package: "ELITE_4M",
      payment_method: "VODAFONE_CASH",
    } }, res);
    assert.equal(out.status, 201, JSON.stringify(out.body));
    const saved = await User.findOne({ where: { phone_number: phone } });
    assert.equal(saved.subscription_package, "ELITE_3_PLUS_1");
    assert.equal(saved.payment_method, "VCASH");
    const days = Math.round((new Date(saved.subscription_end_date) - new Date(saved.subscription_start_date)) / 86400000);
    assert.equal(days, 120);
  } finally {
    await cleanupPhones([phone]);
  }
});

// --- renewSubscription channel normalisation ----------------------------------
test("B28 P13: renewSubscription stores the channel canonically", async () => {
  const phone = "01099002803";
  await cleanupPhones([phone]);
  const user = await User.create({
    client_code: "B28R1", phone_number: phone, full_name: "B28 P13 Renew",
    role: "CLIENT", subscription_package: "ELITE_3_PLUS_1", payment_status: "PAID",
    payment_method: "INSTAPAY", subscription_status: "ACTIVE",
    subscription_start_date: new Date(), subscription_end_date: new Date(Date.now() + 10 * 86400000),
  });
  try {
    const { res, out } = mockRes();
    await renewSubscription(
      { params: { user_id: "B28R1" }, body: { payment_method: "VODAFONE_CASH", duration_days: 120 } },
      res,
    );
    assert.equal(out.status, 200, JSON.stringify(out.body));
    await user.reload();
    assert.equal(user.payment_method, "VCASH");
    assert.equal(user.payment_status, "PAID");
    assert.equal(user.subscription_status, "ACTIVE");
  } finally {
    await cleanupPhones([phone]);
  }
});

// --- updateCustomProgram: the renewal lock ------------------------------------
async function makeCoach(phone, code) {
  return User.create({
    client_code: code, phone_number: phone, full_name: "B28 P13 Coach",
    role: "COACH", email: `b28p13-${code.toLowerCase()}@example.invalid`,
  });
}

test("B28 P13: publishing for an expired subscription is refused until renewal", async () => {
  const coachPhone = "01099002810";
  const clientPhone = "01099002811";
  await cleanupPhones([coachPhone, clientPhone]);
  const coach = await makeCoach(coachPhone, "B28C1");
  const client = await User.create({
    client_code: "B28X1", phone_number: clientPhone, full_name: "B28 P13 Expired",
    role: "CLIENT", subscription_package: "MAX_3_PLUS_1", payment_status: "PAID",
    subscription_status: "ACTIVE",
    subscription_start_date: new Date(Date.now() - 200 * 86400000),
    subscription_end_date: new Date(Date.now() - 5 * 86400000),
  });
  try {
    const { res, out } = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { user_id: client.id, program_data: { nutrition: {} }, is_published: true } },
      res,
    );
    assert.equal(out.status, 409, JSON.stringify(out.body));
    assert.equal(out.body.code, "SUBSCRIPTION_EXPIRED");
    assert.match(out.body.error, /جدّد الاشتراك/);
  } finally {
    await cleanupPhones([coachPhone, clientPhone]);
  }
});

test("B28 P13: the lock does not fire while the subscription is still active", async () => {
  const coachPhone = "01099002812";
  const clientPhone = "01099002813";
  await cleanupPhones([coachPhone, clientPhone]);
  const coach = await makeCoach(coachPhone, "B28C2");
  const client = await User.create({
    client_code: "B28X2", phone_number: clientPhone, full_name: "B28 P13 Active",
    role: "CLIENT", subscription_package: "MAX_3_PLUS_1", payment_status: "PAID",
    subscription_status: "ACTIVE",
    subscription_start_date: new Date(),
    subscription_end_date: new Date(Date.now() + 100 * 86400000),
  });
  try {
    const { res, out } = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { user_id: client.id, program_data: { nutrition: {} }, is_published: true } },
      res,
    );
    // No intake exists, so the next gate — not the subscription gate — fires.
    assert.equal(out.status, 409, JSON.stringify(out.body));
    assert.equal(out.body.code, "INTAKE_REQUIRED");
  } finally {
    await cleanupPhones([coachPhone, clientPhone]);
  }
});

test("B28 P13: a frozen subscription is paused, not expired, for publishing", async () => {
  const coachPhone = "01099002814";
  const clientPhone = "01099002815";
  await cleanupPhones([coachPhone, clientPhone]);
  const coach = await makeCoach(coachPhone, "B28C3");
  const client = await User.create({
    client_code: "B28X3", phone_number: clientPhone, full_name: "B28 P13 Frozen",
    role: "CLIENT", subscription_package: "MAX_3_PLUS_1", payment_status: "PAID",
    subscription_status: "FROZEN",
    subscription_start_date: new Date(Date.now() - 200 * 86400000),
    subscription_end_date: new Date(Date.now() - 5 * 86400000),
  });
  try {
    const { res, out } = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { user_id: client.id, program_data: { nutrition: {} }, is_published: true } },
      res,
    );
    assert.equal(out.status, 409, JSON.stringify(out.body));
    assert.equal(out.body.code, "INTAKE_REQUIRED");
  } finally {
    await cleanupPhones([coachPhone, clientPhone]);
  }
});

test("B28 P13: a draft save for an expired subscription still passes the lock", async () => {
  const coachPhone = "01099002816";
  const clientPhone = "01099002817";
  await cleanupPhones([coachPhone, clientPhone]);
  const coach = await makeCoach(coachPhone, "B28C4");
  const client = await User.create({
    client_code: "B28X4", phone_number: clientPhone, full_name: "B28 P13 Draft",
    role: "CLIENT", subscription_package: "MAX_3_PLUS_1", payment_status: "PAID",
    subscription_status: "ACTIVE",
    subscription_start_date: new Date(Date.now() - 200 * 86400000),
    subscription_end_date: new Date(Date.now() - 5 * 86400000),
  });
  try {
    const { res, out } = mockRes();
    await updateCustomProgram(
      { user: { id: coach.id }, body: { user_id: client.id, program_data: { nutrition: { targets: { calories: 2000 } } } } },
      res,
    );
    // A draft is not a publish: the expiry gate does not fire (the save may
    // still fail later on the program record, but never with the lock code).
    assert.notEqual(out.body?.code, "SUBSCRIPTION_EXPIRED", JSON.stringify(out.body));
  } finally {
    await cleanupPhones([coachPhone, clientPhone]);
  }
});
