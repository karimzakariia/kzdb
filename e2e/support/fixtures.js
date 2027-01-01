// Every journey: no outside network, and a failure on any page crash or server error.
import { test as base, expect } from "@playwright/test";
import { closeDatabase } from "./seed.js";

const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1440, height: 900 } };

export const test = base.extend({
  /** `await openAs("client" | "coach")` gives a page in its own browser context. */
  openAs: async ({ browser, baseURL, contextOptions, locale, timezoneId, serviceWorkers }, use) => {
    const contexts = [];
    const problems = [];
    await use(async (who) => {
      const context = await browser.newContext({
        ...contextOptions, ...(who === "coach" ? DESKTOP : PHONE), baseURL, locale, timezoneId, serviceWorkers,
      });
      contexts.push(context);
      // Fonts and videos come from outside: blocked, so a run is offline and stable.
      await context.route((url) => url.protocol.startsWith("http") && url.origin !== new URL(baseURL).origin,
        (route) => route.abort());
      const watch = (page) => {
        page.on("pageerror", (error) => problems.push(`${who} page error: ${error.message}`));
        page.on("response", (response) => {
          const { pathname } = new URL(response.url());
          if (pathname.startsWith("/api/") && response.status() >= 500) problems.push(`${who} ${response.status()} ${pathname}`);
        });
      };
      context.on("page", watch);
      context.on("dialog", (dialog) => dialog.accept());
      return context.newPage();
    });
    for (const context of contexts) await context.close();
    expect(problems).toEqual([]);
  },
  // Playwright reads the destructuring pattern, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  database: [async ({}, use) => { await use(); await closeDatabase(); }, { scope: "worker", auto: true }],
});

export { expect };
