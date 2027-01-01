// End-to-end journeys: the real server serving the built frontend, on a throwaway database.
import { defineConfig } from "@playwright/test";
import dotenv from "dotenv";
import { assertThrowawayDatabase } from "./e2e/support/guard.js";

// The same load the server does, so the guard judges the values the server will really use.
dotenv.config({ quiet: true });
assertThrowawayDatabase();

const PORT = Number(process.env.E2E_PORT || 3100);

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.js",
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: "test-results",
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.E2E_BROWSER_CHANNEL || undefined,
    headless: true,
    locale: "ar-EG",
    timezoneId: "Africa/Cairo",
    serviceWorkers: "block",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node src/api/server.js",
    url: `http://127.0.0.1:${PORT}/api/v1/health`,
    env: { ...process.env, PORT: String(PORT), TZ: "Africa/Cairo" },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
