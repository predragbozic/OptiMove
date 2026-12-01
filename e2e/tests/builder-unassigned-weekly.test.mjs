import assert from "node:assert/strict";
import { test } from "node:test";
import { launch, navTo, openAs } from "../lib/browser.mjs";
import { startWorld } from "../lib/world.mjs";

test("Builder weekly drafts can be created, edited and reopened without an athlete", async () => {
  const world = await startWorld();
  const browser = await launch();
  try {
    for (const width of [1280, 390]) {
      const { context, page } = await openAs(browser, world, "team_coach", width);
      try {
        const name = `Unassigned weekly ${width}`;
        await navTo(page, '[data-library-tab="builder"]');
        await page.getByRole("button", { name: "Weekly plan", exact: true }).click();
        await page.getByRole("button", { name: "No athlete selected" }).click();
        await page.getByRole("dialog", { name: "Assign athletes" }).getByRole("button", { name: "Continue" }).click();
        await page.getByRole("textbox", { name: "Weekly plan name (optional)" }).fill(name);
        await page.locator("[data-builder-week-start]").fill(width === 1280 ? "2026-12-07" : "2026-12-14");
        const create = page.waitForResponse(response => response.url().endsWith("/api/builder/plans") && response.request().method() === "POST");
        await page.getByRole("button", { name: "Create draft", exact: true }).click();
        const response = await create;
        assert.equal(response.status(), 201, await response.text());
        const draft = await response.json();
        assert.equal(draft.plan.athleteId, "");
        assert.equal(draft.plan.status, "draft");
        assert.equal(draft.blocks.length, 7);
        const headers = { origin: world.baseUrl };
        const session = await context.request.post(world.baseUrl + "/api/builder/blocks/" + draft.blocks[0].id + "/sessions", {
          headers, data: { bta: "T", name: "Private training" },
        });
        assert.ok(session.ok(), await session.text());
        const submit = await context.request.post(world.baseUrl + "/api/builder/plans/" + draft.plan.id + "/submit", { headers, data: {} });
        assert.equal(submit.status(), 409);
        assert.equal((await submit.json()).code, "weekly_draft_requires_athlete");
        assert.equal(await page.getByRole("button", { name: "Save", exact: true }).count(), 0);
        assert.equal(await page.getByRole("button", { name: "Create event →" }).count(), 0);

        await page.getByRole("button", { name: "Exit", exact: true }).click();
        await page.getByText("Continue where you left off").first().click();
        const card = page.locator(".builder-draft-row").filter({ hasText: name });
        await card.getByRole("button", { name: "Continue", exact: true }).click();
        await page.getByRole("textbox", { name: "Weekly plan name", exact: true }).waitFor();
        assert.equal(await page.getByRole("textbox", { name: "Weekly plan name", exact: true }).inputValue(), name);
        assert.equal(await page.getByRole("textbox", { name: "Session name (optional)", exact: true }).first().inputValue(), "Private training");
        await page.getByRole("button", { name: "Copy to athlete", exact: true }).click();
        const copy = page.getByRole("dialog", { name: "Create editable copy" });
        await copy.locator("button[data-athlete-id]").first().click();
        const duplicate = page.waitForResponse(result => result.url().endsWith("/duplicate") && result.request().method() === "POST");
        await copy.getByRole("button", { name: "Create editable copy" }).click();
        const copied = await duplicate;
        assert.equal(copied.status(), 201, await copied.text());
        const assigned = await copied.json();
        assert.ok(assigned.plan.athleteId);
        assert.equal(assigned.blocks[0].sessions[0].name, "Private training");
        await page.getByRole("button", { name: "Save", exact: true }).waitFor();
        const missing = await context.request.post(world.baseUrl + "/api/builder/plans", {
          headers, data: { planType: "weekly", weekStart: draft.plan.weekStart },
        });
        assert.equal(missing.status(), 400);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await world.stop();
  }
});
