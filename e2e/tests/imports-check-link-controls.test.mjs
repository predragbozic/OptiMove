import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { previousDashboardServer } from "../../backend/tests/support/dashboard-pages-old-server.mjs";
import { ROLE_IDS } from "../../backend/tests/support/permission-roles-world.mjs";
import { enableTeamImportSwitch } from "../../backend/tests/support/team-import-switch.mjs";
import { editVariablesManageTestRole } from "../../backend/tests/support/variables-manage-grants.mjs";
import { launch, openAs, openImportsTab, openTrainingLoad, WIDTHS } from "../lib/browser.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { startWorld } from "../lib/world.mjs";

const previousBuild = "f8a2c16fe4d0751741ee2ea5a23414c504133388";

test("real Imports browser controls follow separate staged Check and Link rights", async t => {
  const browser = await launch();
  let world;
  let client;
  let previous;
  try {
    world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "imports" } });
    client = new pg.Client({ connectionString: world.databaseUrl });
    await client.connect();
    const setup = await prepareImports(world);
    const coach = world.accounts.find(account => account.role === "team_coach");
    await enableTeamImportSwitch(client, setup.teamId, coach.id, { mode: "team" });

    const see = async (target, role, width, canCheck, canLink, { approval = false, staged = true } = {}) => {
      const { context, page, pageErrors } = await openAs(browser, target, role, width);
      try {
        await openTrainingLoad(page);
        const statusPromise = page.waitForResponse(response => response.url().endsWith("/teams/" + setup.teamId + "/status"));
        await page.click('[data-action="training-load-section"][data-section="imports"]');
        const response = await statusPromise;
        assert.equal(response.status(), 200);
        const { viewer } = await response.json();
        assert.deepEqual([viewer.canCheck, viewer.canLink], staged ? [canCheck, canLink] : [undefined, undefined]);
        await page.locator(".imports-tab-panel").waitFor();
        const athleteTab = page.locator('[data-action="training-load-gpexe-tab"][data-import-tab="athletes"]');
        assert.equal(await athleteTab.count(), Number(canLink));
        if (canCheck && width === WIDTHS.phone) await page.locator(".imports-find-phone").click();
        assert.equal(await page.locator('[data-action="training-load-gpexe-check"]:visible').count() > 0, canCheck);
        if (canCheck && width === WIDTHS.phone) await page.locator(".imports-period .period-close").click();
        if (canLink) {
          await openImportsTab(page, "athletes");
          await page.getByRole("button", { name: /^Link athletes/ }).waitFor();
        }
        if (approval) {
          assert.equal(viewer.canApprove, true);
          assert.equal(viewer.undoImport, true);
          await openImportsTab(page, "ready");
          assert.equal(await page.getByRole("button", { name: /^Import/i }).count() > 0, true);
        }
        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
      }
    };

    const { rows } = await client.query(`
      select checksum from public.schema_migrations
       where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
    `);
    assert.deepEqual(rows,[{checksum:"b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6"}]);
    await t.test("fresh v128 team coach retains both existing desktop controls", () =>
      see(world, "team_coach", WIDTHS.desktop, true, true));
    await t.test("staged team coach sees both controls on phone", () =>
      see(world, "team_coach", WIDTHS.phone, true, true));
    await t.test("busy Sources refusal on phone keeps the exact search available to retry", async () => {
      const { context, page, pageErrors } = await openAs(browser, world, "team_coach", WIDTHS.phone);
      try {
        const requests = [];
        await page.route("**/teams/" + setup.teamId + "/checks", async route => {
          if (route.request().method() !== "POST") return route.continue();
          requests.push(route.request().postDataJSON());
          await route.fulfill({ status: requests.length === 1 ? 409 : 404, json: {
            error: requests.length === 1 ? "gpexe_change_busy" : "notFound",
          } });
        });
        await openTrainingLoad(page);
        await page.click('[data-action="training-load-section"][data-section="imports"]');
        await page.locator(".imports-tab-panel").waitFor();
        await page.locator(".imports-find-phone").click();
        await page.locator(".imports-period .period-missing").click();
        const alert = page.locator(".imports-banner [role=alert]");
        await alert.getByText(/^This team is busy/).waitFor();
        assert.equal(await page.getByRole("progressbar", { name: "Finding sessions" }).count(), 0);
        assert.deepEqual(Object.keys(requests[0]).sort(), ["from", "to"]);
        await alert.getByRole("button", { name: "Try again", exact: true }).click();
        await alert.getByText("This search is unavailable for this team.").waitFor();
        assert.deepEqual(requests, [requests[0], requests[0]]);
        assert.equal(await alert.getByRole("button", { name: "Try again", exact: true }).count(), 0);
        assert.equal(await page.getByRole("progressbar", { name: "Finding sessions" }).count(), 0);
        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
      }
    });
    await editVariablesManageTestRole(client, "import.link", false, ROLE_IDS.team_coach);
    await t.test("Check-only team coach can search but has no Link entry", () =>
      see(world, "team_coach", WIDTHS.desktop, true, false));
    await editVariablesManageTestRole(client, "import.check", false, ROLE_IDS.team_coach);
    await editVariablesManageTestRole(client, "import.check", false, ROLE_IDS.club_admin);
    await t.test("Link-only owning club admin can link on phone", () =>
      see(world, "club_admin", WIDTHS.phone, false, true, { approval: true }));
    await t.test("approval-only team coach retains usable approval", () =>
      see(world, "team_coach", WIDTHS.desktop, false, false, { approval: true }));

    previous = await previousDashboardServer(world.databaseUrl, {}, previousBuild);
    await t.test("exact old server still offers both legacy controls on the same database", () =>
      see({ ...world, baseUrl: previous.baseUrl }, "team_coach", WIDTHS.desktop, true, true, { staged: false }));
  } finally {
    try { await previous?.stop(); } finally {
      try { await client?.end(); } finally {
        try { await world?.stop(); } finally { await browser.close(); }
      }
    }
  }
});
