import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs, openSettings, openSettingsSection, request } from "../lib/browser.mjs";

let world;
let browser;
before(async () => { world = await startWorld(); browser = await launch(); });
after(async () => { await browser?.close(); await world?.stop(); });

for (const [role, width] of [["platform_admin", 1280], ["club_admin", 390]]) {
  test(`${role} at ${width}px can open preset and tag dialogs and reach Calendar defaults`, async () => {
    const { context, page, pageErrors } = await openAs(browser, world, role, width);
    try {
      if (role === "platform_admin") {
        for (let i = 0; i < 48; i += 1) {
          const response = await request(context, world, "/api/taxonomy/node-presets", {
            method: "POST",
            body: { nodeType: "domain", scope: "system", name: `Preset scroll fixture with long label ${String(i).padStart(2, "0")}` },
          });
          assert.ok(response.status < 300, response.text);
        }
      }
      await openSettings(page);
      await openSettingsSection(page, "presets");
      const cards = page.locator('[data-taxonomy-category="builder"]:visible > .tag-chip-section:visible');
      await cards.first().waitFor();
      await page.getByRole("button", { name: "Sections", exact: true }).click();
      await page.locator('[data-preset-section="section"]:visible').waitFor();
      await page.getByRole("button", { name: "Domains", exact: true }).click();
      assert.equal(await cards.count(), 1);
      const list = cards.locator(".preset-scroll-list");
      assert.equal(await list.evaluate(element => getComputedStyle(element).overflowY === "auto"), width === 1280);
      if (role === "platform_admin") {
        const search = cards.getByRole("searchbox", { name: "Search presets" });
        const last = list.getByRole("button", { name: "Preset scroll fixture with long label 47", exact: true });
        assert.equal(await last.evaluate(element => element.getBoundingClientRect().top > element.closest(".preset-scroll-list").getBoundingClientRect().bottom), true);
        await search.fill("long label 47");
        await last.waitFor();
        assert.equal(await list.locator(".tag-chip:visible").count(), 1);
        await search.clear();
      }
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
        if (category === "builder" && role === "platform_admin") {
          await opener.click();
          await dialog.getByRole("textbox", { name: "Name" }).fill("Handball warm-up");
          const imageLink = dialog.getByText("Use an image URL", { exact: true });
          const url = dialog.getByRole("textbox", { name: "Icon URL (optional)", exact: true });
          await imageLink.click();
          await url.fill("not a url");
          await imageLink.click();
          await dialog.getByRole("button", { name: "Add", exact: true }).click();
          await url.waitFor();
          await url.clear();
          await dialog.getByRole("button", { name: "Choose icon" }).click();
          await dialog.getByRole("searchbox", { name: "Search icons" }).fill("stoperica");
          await dialog.getByRole("button", { name: "fast stopwatch", exact: true }).click();
          const receipt = page.waitForResponse(response => response.url().endsWith("/api/taxonomy/node-presets") && response.request().method() === "POST");
          await dialog.getByRole("button", { name: "Add", exact: true }).click();
          const result = await receipt;
          assert.equal(result.ok(), true, await result.text());
          assert.equal(result.request().postDataJSON().iconUrl, "icon:fast-stopwatch");
          const saved = cards.first().locator(".tag-chip").filter({ hasText: "Handball warm-up" });
          await saved.locator("svg.taxonomy-icon").waitFor();
          await saved.getByRole("button", { name: "Handball warm-up", exact: true }).click();
          const edit = page.getByRole("dialog", { name: "Edit preset" });
          assert.equal(await edit.getByRole("textbox", { name: "Name" }).inputValue(), "Handball warm-up");
          await edit.getByRole("textbox", { name: "Name" }).fill("Handball edited");
          await edit.getByRole("button", { name: "Save changes" }).click();
          const remove = page.getByRole("button", { name: "Remove Handball edited", exact: true });
          page.once("dialog", dialog => dialog.accept());
          await remove.click();
          await remove.waitFor({ state: "detached" });
        }
        if (category === "builder" && role === "club_admin") {
          await opener.click();
          await dialog.getByRole("button", { name: "Choose icon" }).click();
          await dialog.getByLabel("Icon category").selectOption("effort");
          await dialog.getByRole("searchbox", { name: "Search icons" }).fill("napor");
          await dialog.getByRole("button", { name: "interval effort", exact: true }).click();
          await dialog.getByRole("button", { name: "Remove icon" }).click();
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
        }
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
