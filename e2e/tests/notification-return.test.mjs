import assert from "node:assert/strict";
import { test } from "node:test";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs } from "../lib/browser.mjs";

test("health4: the original weather request cannot open its dialog or mark a row read after a pause", async () => {
  const world = await startWorld();
  let browser;
  try {
    browser = await launch();
    const { context, page, pageErrors } = await openAs(browser, world, "athlete", 390);
    const eventId = "12345678-1234-4234-8234-123456789012";
    const row = { id: "notice", type: "calendar_weather_recovery", entity_type: "calendar_event", entity_id: eventId,
      title: "Recovery after training", read_at: null, body: "", created_at: new Date().toISOString() };
    const weather = Promise.withResolvers();
    const identity = Promise.withResolvers();
    const called = Promise.withResolvers();
    const checking = Promise.withResolvers();
    const reads = [];
    try {
      const preferences = [];
      await page.route("**/api/notifications/calendar-weather-preferences", route => {
        preferences.push(route.request().method());
        return route.fulfill({ json: { hydration: true, recovery: false } });
      });
      await page.route("**/api/notifications", route => route.fulfill({ json: { notifications: [row], unreadCount: 1 } }));
      await page.route("**/api/notifications/notice/read", route => {
        reads.push(route.request().method());
        return route.fulfill({ json: {} });
      });
      await page.route("**/my-weather-place?purpose=recovery", async route => {
        called.resolve();
        await weather.promise;
        await route.fulfill({ json: { event: { id: eventId, title: "Practice", eventKind: "training" } } });
      });
      const hit = page.locator('[data-action="notification-open-event-weather"]').first();
      await page.locator("#notificationToggle").click({ timeout: 5000 });
      const hydration = page.locator('[data-weather-preference="hydration"][aria-pressed="true"]');
      const recovery = page.locator('[data-weather-preference="recovery"][aria-pressed="false"]');
      await hydration.waitFor({ timeout: 4000 });
      await recovery.waitFor({ timeout: 4000 });
      await hit.click({ timeout: 5000 });
      await called.promise;
      // The athlete shell can verify GPS access and the inbox independently.
      // Keep every identity response pending until the assertions below.
      let checks = 0;
      await page.route("**/api/auth/me", async route => {
        checks++;
        checking.resolve();
        await identity.promise;
        await route.continue();
      });
      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      await checking.promise;
      const reply = page.waitForResponse(r => r.url().includes("/my-weather-place"), { timeout: 4000 });
      weather.resolve();
      await (await reply).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const dialog = page.locator("[data-weather-notice-dialog]");
      assert.equal(await dialog.count(), 0);
      assert.deepEqual(reads, []);
      assert.equal(await page.locator("body.inbox-paused #notificationPanel:not([hidden])").count(), 1);
      assert.deepEqual(preferences, ["GET"]);
      console.log("Held session checks", checks);
      identity.resolve();
      await page.locator("body.inbox-paused").waitFor({ state: "detached", timeout: 5000 });
      assert.equal(await dialog.count(), 0);
      await hydration.waitFor({ timeout: 4000 });
      await recovery.waitFor({ timeout: 4000 });
      assert.deepEqual(preferences, ["GET", "GET"]);
      const marked = page.waitForResponse(r => r.url().endsWith("/notice/read"), { timeout: 5000 });
      await hit.click({ timeout: 4000 });
      await marked;
      assert.equal(await dialog.isVisible(), true);
      assert.deepEqual(reads, ["POST"]);
      assert.deepEqual(pageErrors, []);
    } finally { identity.resolve(); weather.resolve(); await context.close(); }
  } finally { await browser?.close(); await world.stop(); }
});
