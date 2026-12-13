// The athlete has GPS data throughout. Only an active report assignment may
// expose Training Load on Home, in the sidebar or in the phone's More sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { launch, navTo } from "../lib/browser.mjs";

const reports = "/api/training-load/athlete-reports/self";
const nav = '.sidebar [data-athlete-tab="athlete-training-report"]';
const shot = async (page, name) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: process.env.E2E_SHOT_DIR + "/" + name + ".png" });
};

async function seedReport(db, world) {
  await db.query("begin");
  try {
    await db.query("select set_config('optimove.reference_assignment_writer',txid_current()::text,true)");
    const { rows } = await db.query(`insert into training_load.dashboard_reference_system_templates
      (name,structure,source_system,catalog_version) values ('Example reference','{}','gpexe',1) returning id`);
    await db.query(`insert into training_load.athlete_report_assignments(team_id,system_reference_id,updated_by)
      values ($1,$2,$3)`, [world.ids.teamA, rows[0].id, world.accounts.find(a => a.role === "platform_admin").id]);
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

test("GPS alone never opens My training. Training Load follows the team assignment and individual exclusion", async () => {
  const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "imports" } });
  const db = new pg.Client({ connectionString: world.databaseUrl });
  let browser;
  try {
    await db.connect();
    browser = await launch();
    const setup = await prepareImports(world);
    const candidate = setup.candidates.find(x => String(x.gpexeTeamSessionId) === "9101");
    const path = "/api/training-load/gpexe/teams/" + setup.teamId + "/candidates/" + candidate.id;
    const detail = (await setup.call("platform_admin", "GET", path)).body.candidate;
    const approved = await setup.call("platform_admin", "POST", path + "/approve", { previewHash: detail.previewHash, acceptChanges: false });
    assert.equal(approved.status, 200);
    const athlete = world.accounts.find(a => a.role === "athlete");
    for (const width of [390, 1280, 360, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, isMobile: width < 800, hasTouch: width < 800 });
      try {
        await context.addCookies([{ name: "optimove_session", value: athlete.sessionToken, url: world.baseUrl }]);
        const page = await context.newPage();
        const errors = [];
        const legacy = [];
        const requests = [];
        page.on("pageerror", error => errors.push(String(error)));
        page.on("request", request => {
          const url = new URL(request.url());
          if (url.pathname.startsWith("/api/training-activity")) legacy.push(url.pathname);
          if (url.pathname === reports) requests.push(url.pathname);
        });
        const entry = page.locator(".athlete-report-entry");
        const visit = async () => {
          requests.length = 0;
          const read = page.waitForResponse(r => r.url().endsWith(reports));
          await page.goto(world.baseUrl + "/athlete");
          await page.locator(".athlete-home-quick-actions").waitFor();
          const answer = await read;
          assert.equal(answer.status(), 200);
          assert.equal(requests.length, 1, "one shared check per Home load");
          assert.equal(await page.locator('.my-training-home,[data-athlete-tab="my-training"]').count(), 0);
          return (await answer.json()).reports.length;
        };
        if (width === 390) {
          const gps = await context.request.get(world.baseUrl + "/api/training-activity/self");
          assert.deepEqual(await gps.json(), { hasRecordedSessions: true });
          assert.equal(await visit(), 0);
          assert.equal(await entry.count(), 0);
          assert.equal(await page.locator(nav).getAttribute("hidden") !== null, true);
          await seedReport(db, world);
        }
        assert.equal(await visit(), 1);
        await entry.waitFor();
        assert.equal(await entry.count(), 1);
        assert.equal((await entry.innerText()).includes("Training Load"), true);
        assert.equal(await page.locator(nav).getAttribute("hidden"), null);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        // The independently loaded week and events can replace the Home DOM.
        await page.waitForFunction(() => document.querySelector(".athlete-report-entry")?.getBoundingClientRect().height >= 44, null, { timeout: 5000 });
        await entry.scrollIntoViewIfNeeded();
        await shot(page, "training-load-home-" + width);
        if (width < 800) await entry.tap(); else await entry.click();
        await page.getByText("Reference · Example reference").waitFor({ timeout: 12000 });
        assert.equal(await page.locator("#screenTitle").innerText(), "Training Load");
        assert.equal(await page.getByText("My training", { exact: true }).count(), 0);
        await page.getByRole("button", { name: "Back to Home" }).click();
        await entry.waitFor();
        await navTo(page, nav);
        await page.getByText("Reference · Example reference").waitFor({ timeout: 12000 });
        if (width === 320) {
          const refresh = page.waitForResponse(r => r.url().endsWith(reports));
          await page.getByRole("button", { name: "Back to Home" }).click();
          await refresh;
          await entry.waitFor();
          await db.query(`insert into training_load.athlete_report_assignments(team_id,athlete_id,excluded,updated_by)
            values ($1,$2,true,$3)`, [world.ids.teamA, world.ids.athleteIds[0], world.accounts.find(a => a.role === "platform_admin").id]);
          // A Home tab may still be open when the coach withdraws access.
          await entry.tap();
          await page.getByText("No training load report has been assigned to you.").waitFor({ timeout: 10000 });
          await page.locator(nav + "[hidden]").waitFor({ state: "attached" });
          assert.equal(await visit(), 0);
          assert.equal(await entry.count(), 0);
          assert.equal(await page.locator(nav).getAttribute("hidden") !== null, true);
          const gps = await context.request.get(world.baseUrl + "/api/training-activity/self");
          assert.deepEqual(await gps.json(), { hasRecordedSessions: true });
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(legacy, [], "the retired screen must not trigger any GPS reads");
      } finally { await context.close(); }
    }
  } finally {
    await browser?.close();
    await db.end();
    await world.stop();
  }
});
