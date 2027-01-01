import { test, expect } from "@playwright/test";
import { assertThrowawayDatabase } from "./support/guard.js";

const ok = { DB_HOST: "127.0.0.1", DB_NAME: "z_ci" };

test("the journeys refuse any database but a local throwaway one", () => {
  expect(() => assertThrowawayDatabase(ok)).not.toThrow();
  expect(() => assertThrowawayDatabase({ ...ok, DB_HOST: "localhost", DB_NAME: "z_ci_e2e" })).not.toThrow();
  for (const bad of [
    {},
    { ...ok, DB_HOST: "db.example.com" },
    { ...ok, DB_HOST: "" },
    { ...ok, DB_NAME: "z" },
    { ...ok, DB_NAME: "" },
    { ...ok, NODE_ENV: "production" },
  ]) expect(() => assertThrowawayDatabase(bad), JSON.stringify(bad)).toThrow(/E2E refused to run/);
});
