import test from "node:test";
import assert from "node:assert/strict";

import { createProgramRow, getActiveProgramByUserId } from "../src/api/controllers/program.controller.js";
import { User, Program, IntakeSubmission } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

/**
 * B8-1 (#16 backend variant): a new cycle creates a new program row whose
 * version restarts at 1 — Program.version has defaultValue 1 and
 * createProgramRow sets no version — so any consumer that trusts `version`
 * alone (logs, future clients, the version key without a program id) cannot
 * tell cycle 2 from cycle 1. B7-5 fixed the frontend half (the cache key
 * now includes program_id); the version itself must now inherit:
 * createProgramRow sets version = max(existing versions for the user) + 1.
 * Every status counts (DRAFT, ACTIVE, ARCHIVED), so a version is never
 * reused for a different row.
 */

const CODE = "TEST_B8_VERSION_996";
const PHONE = "01099000996";

test("createProgramRow inherits a monotonically increasing version per client", async (t) => {
  // Registered BEFORE setup: closes the pool even if User.create throws
  // (batch-7 bedtime lesson — a setup failure must never hang the runner).
  t.after(() => sequelize.close().catch(() => {}));
  const leftover = await User.findOne({ where: { client_code: CODE } });
  if (leftover) {
    await Program.destroy({ where: { user_id: leftover.id } });
    await leftover.destroy();
  }
  const client = await User.create({
    client_code: CODE,
    phone_number: PHONE,
    full_name: "Version B8",
    role: "CLIENT",
    plan_approval_status: "APPROVED",
  });
  const originalFindOne = IntakeSubmission.findOne;
  IntakeSubmission.findOne = async () => ({ answers: { answers: {} } });

  try {
    await t.test("first cycle for a client gets version 1", async () => {
      const first = await createProgramRow(client.id, { cycle_number: 1 }, "DRAFT");
      assert.equal(first.version, 1);
    });

    await t.test("second cycle gets version 2, and a draft counts toward the max", async () => {
      const second = await createProgramRow(client.id, { cycle_number: 2 }, "DRAFT");
      assert.equal(second.version, 2);
      const third = await createProgramRow(client.id, { cycle_number: 3 }, "DRAFT");
      assert.equal(third.version, 3);
    });

    await t.test("a different client's first cycle still starts at version 1", async () => {
      const other = await User.create({
        client_code: "TEST_B8_VERSION_996B",
        phone_number: "01099000997",
        full_name: "Version B8 other",
        role: "CLIENT",
        plan_approval_status: "APPROVED",
      });
      try {
        const first = await createProgramRow(other.id, { cycle_number: 1 }, "DRAFT");
        assert.equal(first.version, 1);
      } finally {
        await Program.destroy({ where: { user_id: other.id } }).catch(() => {});
        await other.destroy().catch(() => {});
      }
    });

    await t.test("the display reader serves the inherited version for the new cycle", async () => {
      // A fresh client: cycle 1 ACTIVE, then cycle 2 ACTIVE (archives cycle 1).
      const reader = await User.create({
        client_code: "TEST_B8_VERSION_996C",
        phone_number: "01099000998",
        full_name: "Version B8 reader",
        role: "CLIENT",
        plan_approval_status: "APPROVED",
      });
      try {
        const cycle1 = await createProgramRow(reader.id, { cycle_number: 1 }, "ACTIVE");
        assert.equal(cycle1.version, 1);
        const cycle2 = await createProgramRow(reader.id, { cycle_number: 2 }, "ACTIVE");
        assert.equal(cycle2.version, 2);
        const out = {};
        await getActiveProgramByUserId(
          { user: { id: reader.id }, params: { user_id: "TEST_B8_VERSION_996C" } },
          { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } },
        );
        assert.equal(out.status, 200, JSON.stringify(out.body).slice(0, 300));
        // The served version is what feeds the frontend key's serverVersion
        // component, so the key changes across cycles even with no program id.
        assert.equal(out.body.version, 2);
        assert.equal(out.body.program_id, cycle2.id);
      } finally {
        await Program.destroy({ where: { user_id: reader.id } }).catch(() => {});
        await reader.destroy().catch(() => {});
      }
    });
  } finally {
    IntakeSubmission.findOne = originalFindOne;
    await Program.destroy({ where: { user_id: client.id } }).catch(() => {});
    await client.destroy().catch(() => {});
  }
});
