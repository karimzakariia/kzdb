import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { getUploadsDir, getBackupsDir, resolveStorageDir, PROJECT_ROOT } from "../src/api/config/storagePaths.js";

test("B39 storage: unset env keeps in-project defaults", () => {
  assert.equal(getUploadsDir({}), path.resolve(PROJECT_ROOT, "uploads"));
  assert.equal(getBackupsDir({}), path.resolve(PROJECT_ROOT, "backups"));
  assert.equal(getUploadsDir({ UPLOADS_DIR: "  " }), path.resolve(PROJECT_ROOT, "uploads"));
});

test("B39 storage: absolute env dirs win (outside project folder)", () => {
  assert.equal(getUploadsDir({ UPLOADS_DIR: "/home/user/zc-data/uploads" }), "/home/user/zc-data/uploads");
  assert.equal(getBackupsDir({ BACKUPS_DIR: "/home/user/zc-data/backups" }), "/home/user/zc-data/backups");
});

test("B39 storage: relative env dirs resolve against project root", () => {
  assert.equal(resolveStorageDir("../zc-uploads", "uploads", "/srv/app"), "/srv/zc-uploads");
  assert.equal(getBackupsDir({ BACKUPS_DIR: "data/backups" }, "/srv/app"), "/srv/app/data/backups");
});
