// A progress photo URL is only stored, and its file only removed, inside the owning client's own folder.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { uploadUserPhoto, deleteUserPhoto } from "../src/api/controllers/photo.controller.js";
import { submitCheckin } from "../src/api/controllers/checkin.controller.js";
import { saveProgressPhotoToDisk, PROGRESS_PHOTOS_DIR } from "../src/api/utils/photoStorage.js";
import { User, ProgressPhoto } from "../src/api/models/index.js";
import sequelize from "../src/api/config/database.js";
import { call, removeUsers } from "./step1-helpers.js";

const CODES = ["S1_PHOTO_A", "S1_PHOTO_B", "S1_PHOTO_COACH"];
let a, b, coach;

const fileOf = (code, name) => path.join(PROGRESS_PHOTOS_DIR, code, name);
const urlOf = (code, name) => `/uploads/progress_photos/${code}/${name}`;
function writeFile(code, name) {
  fs.mkdirSync(path.join(PROGRESS_PHOTOS_DIR, code), { recursive: true });
  fs.writeFileSync(fileOf(code, name), "fake");
}
const rowsOf = (user) => ProgressPhoto.findAll({ where: { user_id: user.id } });

test.before(async () => {
  await removeUsers({ client_code: CODES });
  a = await User.create({ client_code: CODES[0], phone_number: "01098100001", role: "CLIENT" });
  b = await User.create({ client_code: CODES[1], phone_number: "01098100002", role: "CLIENT" });
  coach = await User.create({ client_code: CODES[2], phone_number: "01098100003", role: "COACH" });
});
test.after(async () => {
  await removeUsers({ client_code: CODES });
  for (const code of CODES) fs.rmSync(path.join(PROGRESS_PHOTOS_DIR, code), { recursive: true, force: true });
  await sequelize.close().catch(() => {});
});

test("only the owner's own stored URL is accepted by the storage helper", () => {
  assert.equal(saveProgressPhotoToDisk(b.client_code, urlOf(a.client_code, "w1_FRONT_1.jpg")), null);
  const own = urlOf(a.client_code, "w1_FRONT_1.jpg");
  assert.equal(saveProgressPhotoToDisk(a.client_code, own), own);
});

test("upload refuses another client's photo URL and keeps accepting the owner's", async () => {
  const foreign = await call(uploadUserPhoto, { user: { id: b.id }, body: { user_id: b.client_code, photo_url: urlOf(a.client_code, "w1_FRONT_2.jpg") } });
  assert.equal(foreign.status, 400, JSON.stringify(foreign.body));
  assert.equal((await rowsOf(b)).length, 0);

  const own = await call(uploadUserPhoto, { user: { id: b.id }, body: { user_id: b.client_code, photo_url: urlOf(b.client_code, "w1_FRONT_2.jpg") } });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  await ProgressPhoto.destroy({ where: { user_id: b.id } });
});

test("a check-in skips another client's photo URL and stores the owner's", async () => {
  const out = await call(submitCheckin, {
    user: { id: b.id },
    body: {
      user_id: b.client_code, weight_kg: 80, nutrition_adherence_percent: 90, workouts_completed: 3, workouts_scheduled: 4,
      exertional_chest_pain: false, syncope: false, concerning_dizziness: false,
      biofeedback: { hunger_level: 2, energy_level: 4, sleep_quality: 4, sleep_hours: 7, stress_level: 2 },
      photos: [urlOf(a.client_code, "w1_FRONT_3.jpg"), urlOf(b.client_code, "w1_FRONT_3.jpg")],
    },
  });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.deepEqual((await rowsOf(b)).map((p) => p.photo_url), [urlOf(b.client_code, "w1_FRONT_3.jpg")]);
  await ProgressPhoto.destroy({ where: { user_id: b.id } });
});

test("deleting a row that points into another client's folder removes the row only", async () => {
  writeFile(a.client_code, "w1_FRONT_4.jpg");
  for (const caller of [b, coach]) {
    const bad = await ProgressPhoto.create({ user_id: b.id, pose: "FRONT", photo_url: urlOf(a.client_code, "w1_FRONT_4.jpg") });
    const out = await call(deleteUserPhoto, { user: { id: caller.id }, params: { photo_id: bad.id } });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(await ProgressPhoto.findByPk(bad.id), null);
    assert.ok(fs.existsSync(fileOf(a.client_code, "w1_FRONT_4.jpg")), "the other client's file stays");
  }
});

test("the owner and a coach still delete the row and its file", async () => {
  for (const [i, caller] of [a, coach].entries()) {
    const name = `w1_SIDE_${i}.jpg`;
    writeFile(a.client_code, name);
    const row = await ProgressPhoto.create({ user_id: a.id, pose: "SIDE", photo_url: urlOf(a.client_code, name) });
    const out = await call(deleteUserPhoto, { user: { id: caller.id }, params: { photo_id: row.id } });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.ok(!fs.existsSync(fileOf(a.client_code, name)));
    assert.equal(await ProgressPhoto.findByPk(row.id), null);
  }
});
