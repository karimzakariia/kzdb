import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getClientNotifications } from "../src/api/services/notification.service.js";
import { User, Notification } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = fs.readFileSync(
  path.join(ROOT, "frontend/src/pages/ClientInteractiveApp/hooks/useClientInteractiveData.js"),
  "utf8"
);
const INBOX = fs.readFileSync(
  path.join(ROOT, "frontend/src/pages/ClientInteractiveApp/components/ClientNotificationsBox.jsx"),
  "utf8"
);

// B26-A (P4): a plan the coach publishes must reach the client without a
// manual refresh, and the inbox must open for the owner under the display
// form of their code ("#1002"). The server-side normalization (P2) and the
// refetch wiring (this package) are pinned here so neither can regress
// silently.

// --- The published plan appears: one shared refresh, four triggers --------
test("B26-A P4: the client program re-fetches on mount, focus, visibility return, 60s poll and sync", () => {
  // One shared live fetch, not a fetch copied into each trigger.
  assert.ok(HOOK.includes("const refreshProgram = useCallback"), "a shared refreshProgram callback must exist");
  assert.ok(HOOK.includes("api/v1/programs/active/"), "refreshProgram must hit the active-program endpoint");
  assert.ok(HOOK.includes("cacheProgramLocally({ clientCode: rawCode, programData: data })"), "a fresh server plan must replace the local cache");

  // Trigger 1: mount still fetches live (the cached copy hydrates instantly,
  // the server copy follows).
  assert.ok(HOOK.includes("refreshProgram();"), "mount must call refreshProgram");
  // Trigger 2+3: returning to the tab.
  assert.ok(HOOK.includes("document.addEventListener('visibilitychange'"), "tab visibility return must re-check");
  assert.ok(HOOK.includes("document.visibilityState === 'visible'"), "only a visible tab re-checks");
  assert.ok(HOOK.includes("window.addEventListener('focus'"), "window focus must re-check");
  // Trigger 4: the 60s poll while the tab stays open.
  assert.ok(HOOK.includes("setInterval(() => { refreshProgram(); }, 60000)"), "a 60s poll must re-check");
  // All four triggers call the SAME function — one fetch to fix, not four.
  assert.equal(HOOK.split("refreshProgram()").length - 1 >= 4, true, "all triggers must call refreshProgram");
  // The poll/focus pair must not stack requests on a slow connection.
  assert.ok(HOOK.includes("programRefreshInFlight"), "an in-flight guard must stop stacked refreshes");
});

test("B26-A P4: the sync button re-checks the server even with an empty offline queue", () => {
  // The old code returned immediately when the queue was empty, so a
  // published plan never appeared until a manual refresh.
  assert.equal(HOOK.includes("offlineQueue.length === 0) return"), false, "sync must not bail out on an empty queue");
  assert.ok(HOOK.includes("await refreshProgram();"), "sync must end by refreshing the program");
  assert.ok(HOOK.includes("if (offlineQueue.length > 0)"), "the queue flush still runs when there is one");
});

test("B26-A P4: the notifications inbox already refreshes on open and every 60s", () => {
  assert.ok(INBOX.includes("setInterval(load, 60000)"), "inbox must poll every 60s");
  assert.ok(INBOX.includes("if (next) load();"), "opening the inbox must reload it");
});

// --- The inbox opens for the owner under the display code -----------------
const CODE_N = "B26AN1002";

test("B26-A P2/P4: getClientNotifications serves the owner under the '#'-prefixed display code", async () => {
  await User.destroy({ where: { client_code: CODE_N } }).catch(() => {});
  const user = await User.create({ client_code: CODE_N, phone_number: "01099002606", full_name: "B26A Inbox", role: "CLIENT", subscription_package: "MAX" });
  try {
    await Notification.create({ user_id: user.id, client_code: CODE_N, title: "Test", body: "hello", type: "GENERAL", is_read: false });
    const prefixed = await getClientNotifications(`#${CODE_N}`);
    assert.equal(prefixed.length, 1, "the '#'-prefixed lookup must find the stored row");
    assert.equal(prefixed[0].client_code, CODE_N);
    const plain = await getClientNotifications(CODE_N);
    assert.equal(plain.length, 1);
  } finally {
    await Notification.destroy({ where: { user_id: user.id } }).catch(() => {});
    await user.destroy().catch(() => {});
    await sequelize.close().catch(() => {});
  }
});
