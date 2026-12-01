import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs, openSettings, openSettingsSection } from "../lib/browser.mjs";

let world;
let browser;
before(async () => { world = await startWorld(); browser = await launch(); });
after(async () => { await browser?.close(); await world?.stop(); });

for (const [role, width] of [["platform_admin", 1280], ["club_admin", 390]]) {
  test(`${role} at ${width}px can open preset and tag dialogs and reach Calendar defaults`, async () => {
    const { context, page, pageErrors } = await openAs(browser, world, role, width);
    try {
      await openSettings(page);
      await openSettingsSection(page, "presets");
      const cards = page.locator('[data-taxonomy-category="builder"] > .tag-chip-section');
      await cards.nth(1).waitFor();
      const [firstCard, secondCard] = await cards.evaluateAll(items => items.slice(0, 2).map(item => item.getBoundingClientRect().top));
      assert.equal(firstCard === secondCard, width === 1280, "preset cards use columns only where they fit");
      for (const [category, section] of [["builder", "Domain presets"], ["templates", "Template groups"]]) {
        await page.getByRole("combobox", { name: "Category" }).selectOption(category);
        const opener = page.getByRole("button", { name: `Add to ${section}`, exact: true });
        await opener.click();
        const dialog = page.getByRole("dialog", { name: `Add to ${section}` });
        await dialog.waitFor();
        assert.equal(await dialog.getByRole("textbox", { name: "Name" }).evaluate(field => field === document.activeElement), true);
        assert.equal(await dialog.evaluate(el => el.getBoundingClientRect().width < window.innerWidth), true);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(await opener.evaluate(button => button === document.activeElement), true);
      }
      await openSettingsSection(page, "users");
      await page.locator(".settings-user-directory-tools").waitFor();
      await page.getByRole("button", { name: "User directory" }).waitFor();
      await openSettingsSection(page, "calendar");
      const defaults = page.getByRole("region", { name: "Default event type" });
      const picker = defaults.getByRole("combobox", { name: "Event type" });
      await picker.waitFor();
      assert.equal(await picker.locator("option").first().textContent(), role === "platform_admin" ? "First available type" : "Use platform default");
      if (role === "platform_admin") {
        const label = await picker.locator("option").nth(2).textContent();
        await picker.selectOption({ label });
        await defaults.getByRole("button", { name: "Save default" }).click();
        await defaults.getByRole("status").filter({ hasText: "Default event type saved." }).waitFor();
        await picker.waitFor();
        assert.equal(await picker.locator("option:checked").textContent(), label);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  });
}
