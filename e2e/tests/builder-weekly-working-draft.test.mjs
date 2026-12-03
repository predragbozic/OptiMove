import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { launch, navTo, openAs } from "../lib/browser.mjs";
import { startWorld } from "../lib/world.mjs";

test("weekly working draft applies on Save and protects individually edited targets", {
  skip: process.env.BUILDER_WEEKLY_WORKING_DRAFT !== "1",
}, async () => {
  const world = await startWorld();
  const browser = await launch();
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  try {
    const { rows } = await db.query("select athlete_id from public.athletes where id=any($1::uuid[]) order by athlete_id limit 5", [world.ids.athleteIds]);
    for (const [width, weekStart, conflict] of [[390, "2026-12-07", false], [1280, "2026-12-14", true]]) {
      const { page, context } = await openAs(browser, world, "team_coach", width);
      try {
        const call = async (path, method = "GET", data) => {
          const response = await context.request.fetch(`${world.baseUrl}/api/builder/${path}`, { method, data });
          assert.ok(response.ok(), `${response.status()}: ${await response.text()}`);
          return response.json();
        };
        const draft = await call("plans", "POST", { planType: "weekly", name: "Working draft", weekStart, athleteIds: rows.map(row => row.athlete_id) });
        const targets = draft.batch.plans.filter(plan => plan.id !== draft.plan.id);
        await navTo(page, '[data-library-tab="builder"]');
        await page.getByText("Continue where you left off").first().click();
        await page.locator(`[data-action="builder-open-draft"][data-plan-id="${draft.plan.id}"]`).click();
        const scope = page.locator('[data-action="builder-toggle-batch-sync"]');
        await scope.check();
        const monday = page.locator('.builder-block').filter({ has: page.locator(`[data-block-id="${draft.blocks[0].id}"][data-action="builder-toggle-session-quick-add"]`) });
        await monday.locator('[data-action="builder-toggle-session-quick-add"]').click();
        await monday.locator('[data-action="builder-pick-session-bta"][data-value="T"]').click();
        const added = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith(`/blocks/${draft.blocks[0].id}/sessions`));
        await monday.locator('[data-action="builder-quick-add-session"]').click();
        assert.equal((await added).request().postDataJSON().syncBatch, undefined);
        await monday.locator('[data-action="builder-start-inline-add"]').first().click();
        await monday.locator('.builder-inline-add-form input[name="name"]').fill("Warm-up");
        await monday.locator('.builder-inline-add-form button[type="submit"]').click();
        await monday.locator('.builder-inline-add-form').waitFor({ state: "detached" });

        const before = await Promise.all(targets.map(plan => call(`plans/${plan.id}`)));
        assert.ok(before.every(member => member.blocks[0].sessions.length === 0));
        if (conflict) {
          await call(`blocks/${before[0].blocks[0].id}/sessions`, "POST", { name: "Individual adjustment", bta: "T" });
          const reopened = await call(`plans/${draft.plan.id}`);
          assert.equal(reopened.weeklyWorkingDraft, undefined);
          assert.equal(reopened.weeklyWorkingDraftUnavailable, true);
        }
        const saved = page.waitForResponse(response => response.url().endsWith(`/plans/${draft.plan.id}/submit`) && response.request().method() === "POST");
        await page.locator('[data-action="builder-submit-plan"]').first().click();
        const response = await saved;
        assert.equal(response.request().postDataJSON().weeklyWorkingDraft, true);
        assert.equal(response.status(), conflict ? 409 : 200, await response.text());
        const after = await Promise.all(targets.map(plan => call(`plans/${plan.id}`)));
        if (conflict) {
          assert.equal(after[0].blocks[0].sessions[0].name, "Individual adjustment");
          assert.ok(after.every(member => member.plan.status === "draft"));
        } else {
          assert.ok(after.every((member, index) => member.plan.status === "active"
            && member.blocks[0].id === before[index].blocks[0].id
            && member.blocks[0].sessions[0].nodes[0].name === "Warm-up"));
        }
      } finally { await context.close(); }
    }
  } finally {
    await db.end();
    await browser.close();
    await world.stop();
  }
});
