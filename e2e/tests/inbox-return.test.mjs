// Current schema and real signed-in application. Stub inbox payloads only,
// to exercise precise return and lost-response timing without sending a message.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs } from "../lib/browser.mjs";

test("inbox resumes only for the same coach, catches up an open thread and keeps unsent text", async () => {
  const world = await startWorld();
  let browser;
  try {
    browser = await launch();
    for (const width of [390, 1280]) {
      const { context, page, pageErrors } = await openAs(browser, world, "team_coach", width);
      try {
        const calls = [];
        const row = { id: "test-thread", unread_count: 0, participants: [] };
        let text = "Initial";
        await page.route("**/api/messages**", route => {
          const path = new URL(route.request().url()).pathname;
          calls.push(path);
          return route.fulfill({ json: path === "/api/messages"
            ? { inboxPolling: true, conversations: [row] }
            : { conversation: row, messages: [{ body: text }] } });
        });
        await page.route("**/api/notifications**", route => {
          calls.push(new URL(route.request().url()).pathname);
          return route.fulfill({ json: { notifications: [] } });
        });
        const hide = () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
        const show = () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
        await page.locator("#notificationToggle").click();
        await page.locator("#notificationPanel").waitFor();
        const oldList = Promise.withResolvers();
        const startedList = Promise.withResolvers();
        await page.route("**/api/messages", async route => {
          startedList.resolve();
          await oldList.promise;
          await route.fulfill({ json: { inboxPolling: true, conversations: [] } });
        }, { times: 1 });
        await page.locator("#messageToggle").click();
        await startedList.promise;
        await hide();
        await show();
        try {
          await page.locator("#messagePanel").waitFor({ state: "visible", timeout: 6000 });
        } finally { oldList.resolve(); }
        await page.locator('[data-conversation-id="test-thread"]').first().click();
        await page.locator(".message-thread").getByText("Initial").waitFor();
        const field = page.locator("[data-message-form] [name=body]");
        await field.fill("Draft note");
        assert.ok(!calls.some(path => path.includes("calendar-weather-preferences")));
        await hide();
        await page.locator("#messagePanel").waitFor({ state: "hidden" });
        text = "While away";
        row.unread_count = 1;
        await show();
        await page.locator(".message-thread").getByText(text).waitFor();
        assert.equal(await field.inputValue(), "Draft note");
        assert.equal(calls.filter(path => path.endsWith("/test-thread")).length, 2);
        await hide();
        await page.route("**/api/auth/me", route => route.abort("failed"), { times: 1 });
        await show();
        const retry = page.locator(".inbox-retry");
        await retry.waitFor({ timeout: 4500 });
        if (width < 760) {
          assert.equal(await page.locator("#messagePanel").isVisible(), false);
          assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).overflowY === "hidden"), false);
          assert.equal(await page.locator(".topbar").first().isVisible(), true);
        }
        await retry.click({ timeout: 4500 });
        await field.waitFor({ state: "visible", timeout: 4500 });
        assert.equal(await field.inputValue(), "Draft note");
        const send = page.locator(".message-send-button");
        await page.route("**/api/messages/test-thread/messages", route =>
          route.fulfill({ status: 503, json: { error: "Test send failure" } }), { times: 1 });
        await send.click();
        await page.locator("#messagePanel").getByText("Test send failure").waitFor({ timeout: 4500 });
        assert.equal(await field.inputValue(), "Draft note");
        assert.equal(await send.isEnabled(), true);
        const pending = Promise.withResolvers();
        const started = Promise.withResolvers();
        let confirmations = 0;
        await page.route("**/api/messages/test-thread/messages", async route => {
          confirmations++;
          started.resolve();
          await pending.promise;
          await route.fulfill({ status: 201, json: { ok: true } });
        });
        await send.click();
        await started.promise;
        await hide();
        const successful = page.waitForResponse(r => r.status() === 201 && r.url().endsWith("/test-thread/messages"));
        text = "Delivered while away";
        row.unread_count = 0;
        pending.resolve();
        await (await successful).finished();
        await show();
        await page.locator(".message-thread").getByText(text).waitFor({ timeout: 6000 });
        assert.equal(await field.inputValue(), "");
        assert.equal(confirmations, 1);
        if (width === 390) {
          await page.keyboard.press("Escape");
          await page.locator('[data-conversation-id="test-thread"]').first().waitFor({ state: "visible", timeout: 3000 });
          assert.equal(await field.isVisible(), false);
          await page.keyboard.press("Escape");
          await page.locator("#messagePanel").waitFor({ state: "hidden", timeout: 3000 });
          await page.locator("#messageToggle").click();
          await page.locator('[data-conversation-id="test-thread"]').first().click();
          await field.waitFor({ state: "visible" });
        }
        await hide();
        const prior = calls.length;
        await page.route("**/api/auth/me", route => route.fulfill({ json: { user: { id: "someone-else" } } }));
        await show();
        await page.locator(".workspace-conflict").waitFor();
        assert.equal(await field.isVisible(), false);
        assert.equal(calls.length, prior);
        assert.deepEqual(pageErrors, []);
      } finally { await context.close(); }
    }
  } finally { await browser?.close(); await world.stop(); }
});
