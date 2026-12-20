// Scenario 12 (J20-C): a platform administrator chooses an attendance state on a row without a GPEXE record in the Session
// review and imports; the state is saved right after the import, bound to its approval (origin 'import'). Invented data only;
// the import writes into the disposable database. 1280 and 390 px; screenshots go to E2E_SHOT_DIR when it is set.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { startWorld } from "../lib/world.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { launch, openAs, openImportsTab, openTrainingLoad, WIDTHS } from "../lib/browser.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const shot = (page, name) => page.screenshot({ path: process.env.E2E_SHOT_DIR ? `${process.env.E2E_SHOT_DIR}/${name}.png` : "/dev/null", fullPage: false }).catch(() => {});

for (const [label, width] of [["1280 px", WIDTHS.desktop], ["390 px", WIDTHS.phone]]) {
  test(`12. (${label}) an attendance state chosen in the review is saved right after the import, as the import's own`, async () => {
    const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "imports" } });
    const db = new pg.Client({ connectionString: world.databaseUrl });
    await db.connect();
    try {
      await prepareImports(world);
      const admin = await openAs(browser, world, "platform_admin", width);
      try {
        const dialogs = [];
        admin.page.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
        const posts = [];
        admin.page.on("request", (r) => { if (r.method() === "POST" && /\/(approve|states)$/.test(r.url())) posts.push(r.url().split("/").pop()); });
        await openTrainingLoad(admin.page);
        await admin.page.click('[data-action="training-load-section"][data-section="imports"]');
        // IMP1: the 04.11. session is Ready; 05.11. needs a person, so the screen opens on Needs you. Open Ready, then the
        // session itself - no fallback to another session.
        await admin.page.waitForSelector('[data-action="training-load-gpexe-tab"]', { timeout: 20_000 });
        await openImportsTab(admin.page, "ready");
        await admin.page.locator('[data-action="training-load-gpexe-open"]', { hasText: "04.11." }).first().click();
        await admin.page.waitForSelector(".gpexe-detail .gpexe-review-table", { timeout: 20_000 });
        const chooser = admin.page.locator('select[data-action="training-load-gpexe-state"]:visible').first();
        await chooser.waitFor({ timeout: 10_000 });
        const athleteId = await chooser.getAttribute("data-athlete-id");
        const box = await chooser.boundingBox();
        assert.ok(box && box.height >= 44, `the chooser is at least 44 px high (${box?.height})`);
        const fontSize = await chooser.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
        assert.ok(fontSize >= 16, `16 px text, no zoom on focus (${fontSize})`);
        await chooser.selectOption("participated_no_values");
        assert.deepEqual(posts, [], "a choice sends nothing");
        await admin.page.waitForFunction(() => /After the import, OptiMove also saves 9 attendance states\./.test(document.body.innerText), null, { timeout: 10_000 });
        await shot(admin.page, `states-1-chosen-${width}`);
        await admin.page.click('[data-action="training-load-gpexe-approve"]');
        await admin.page.waitForFunction(() => /9 attendance states saved\./.test(document.body.innerText), null, { timeout: 30_000 });
        assert.equal(dialogs.length, 1);
        assert.match(dialogs[0], /Then it saves 9 attendance states\./);
        assert.deepEqual(posts, ["approve", "states", "states"], "the states follow the confirmed import");
        await shot(admin.page, `states-2-saved-${width}`);
        const rows = (await db.query(
          `select r.origin, r.origin_approval_id = a.id as bound, d.athlete_id, d.decision_kind, d.reason_key
             from training.activity_roster_requests r join training.activity_athlete_decisions d on d.request_id = r.id
             join training_load.gpexe_import_approvals a on a.activity_id = r.activity_id`)).rows;
        assert.equal(rows.length, 9);
        assert.equal(new Set(rows.map(row => row.athlete_id)).size, 9);
        assert.ok(rows.some(row => row.athlete_id === athleteId));
        for (const row of rows) {
          assert.equal(row.origin, "import");
          assert.equal(row.bound, true);
          assert.equal(row.decision_kind, row.athlete_id === athleteId ? "participated_no_values" : "did_not_participate");
          assert.equal(row.reason_key, null);
        }
        const horizontal = await admin.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        assert.equal(horizontal, false, "no horizontal scroll");
      } finally {
        await admin.context.close();
      }
    } finally {
      await db.end();
      await world.stop();
    }
  });
}

async function checkSavedReasons(world, rows, width) {
  // A fresh Activities visit must read the saved decisions, not the Imports draft.
  const { page, context } = await openAs(browser, world, "platform_admin", width);
  try {
    const activityId = rows[0].activity_id;
    const day = "2026-11-04";
    await page.clock.setFixedTime(new Date(day + "T12:00:00"));
    await openTrainingLoad(page);
    await page.locator('[data-action="training-load-calendar-today"]').click();
    await page.locator(`[data-action="training-load-calendar-select-day"][data-date="${day}"]`).click();
    await page.locator(`[data-action="training-load-calendar-select-activity"][data-activity-id="${activityId}"]`).click();
    const activity = page.locator(`[data-recorded-activity="${activityId}"]`);
    const labels = { non_contact_injury: "Injury (non-contact)", illness: "Illness" };
    const reasons = activity.locator(".tl-inline-attendance summary [data-attendance-reason]");
    await reasons.first().waitFor();
    await reasons.first().evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
    for (const row of rows) {
      const summary = activity.locator(`.tl-inline-attendance[data-roster-row="${row.athlete_id}"] .tl-inline-attendance-details > summary`);
      await summary.waitFor();
      const reason = summary.locator("[data-attendance-reason]");
      if (row.decision_kind === "did_not_participate") assert.match(await summary.innerText(), /Did not participate/);
      if (!row.reason_key) {
        assert.equal(await reason.count(), 0, "automatic absences and the returning athlete have no reason");
        continue;
      }
      assert.equal(await reason.innerText(), labels[row.reason_key]);
      assert.ok(await reason.isVisible());
      assert.ok(await reason.evaluate(node => {
        const rect = node.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
          && node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), `${labels[row.reason_key]} is readable without opening the status at ${width}px`);
    }
    await shot(page, `attendance-reasons-${width}`);
  } finally {
    await context.close();
  }
}

// Exercise the same import, roster, permission and replay code as a real import.
test("previous reasons: exclude a returning athlete, undo, review and import once", async () => {
  const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "series" } });
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  try {
    const { teamId, candidates, call } = await prepareImports(world);
    const base = "/api/training-load/gpexe/teams/" + teamId;
    const request = (method, path, data) => call("platform_admin", method, path, data);
    const ordered = candidates.sort((a,b) => a.sessionStartedAt.localeCompare(b.sessionStartedAt));
    assert.equal(ordered.length, 3);
    const prior = new Map();
    for (const earlier of ordered.slice(0, 2)) {
      const approved = await request("POST", base + "/candidates/" + earlier.id + "/approve",
        { previewHash: earlier.previewHash, acceptChanges: false });
      assert.equal(approved.status, 200, JSON.stringify(approved.body));
      const activityId = (await db.query("select activity_id from training_load.gpexe_import_approvals where candidate_id = $1", [earlier.id])).rows[0].activity_id;
      const roster = "/api/training-activity/" + activityId + "/roster";
      const rows = (await request("GET", roster)).body.athletes.filter(a => a.group === "needs_state");
      assert.equal(rows.length, 9);
      if (!prior.size) rows.slice(0,3).forEach((athlete, index) =>
        prior.set(athlete.athleteId, index < 2 ? "non_contact_injury" : "illness"));
      for (const [athleteId, reasonKey] of prior) {
        const result = await request("PUT", roster + "/" + athleteId + "/decision", {
          requestKey: randomUUID(), kind: "did_not_participate", expectedDecisionId: null,
          reasonKey,
        });
        assert.equal(result.status, 200, JSON.stringify(result.body));
      }
    }
    for (const width of [390, 360, 375, 1280, 320]) {
      const { page, context } = await openAs(browser, world, "platform_admin", width, { hasTouch: width < 600 });
      page.setDefaultTimeout(8000);
      const press = locator => width < 600 ? locator.tap() : locator.press("Space");
      const posts = [];
      page.on("request", r => { if (r.method() === "POST" && /\/(approve|states)$/.test(r.url())) posts.push(r.url()); });
      try {
        await openTrainingLoad(page);
        await page.click('[data-action="training-load-section"][data-section="imports"]');
        await page.waitForSelector('[data-action="training-load-gpexe-tab"]');
        await openImportsTab(page, "ready");
        await page.locator('[data-action="training-load-gpexe-open"]', { hasText: "04.11." }).first().click();
        const group = page.locator(".gps-prior");
        await group.waitFor();
        const check = group.locator('input[type="checkbox"]');
        assert.equal(await check.count(), 3);
        await group.scrollIntoViewIfNeeded();
        await shot(page, "group-" + width);
        assert.ok(await group.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
        const returned = [...prior.keys()][0];
        await press(group.locator('input[data-athlete-id="' + returned + '"]'));
        const participated = group.getByRole("button", { name:/Trained without GPS/ });
        await participated.waitFor();
        await press(participated);
        const apply = group.getByRole("button", {name:"Apply 2 reasons"});
        await press(apply);
        const undo = group.getByRole("button", {name:"Undo"});
        await press(undo);
        const choice = page.locator('[data-action="training-load-gpexe-state"][data-athlete-id="' + returned + '"]');
        assert.equal(await choice.inputValue(), "participated_no_values");
        await press(apply);
        await undo.waitFor();
        assert.match(await page.locator(".gps-prior-counts").innerText(), /6 absent · no reason · 2 reasons · 1 participated/);
        await shot(page, "applied-" + width);
        assert.deepEqual(posts, []);
        if (width !== 320) continue;
        const confirms = [];
        page.on("dialog", d => { confirms.push(d.message()); return confirms.length === 1 ? d.dismiss() : d.accept(); });
        const accept = page.locator('[data-action="training-load-gpexe-approve"]');
        await press(accept);
        assert.deepEqual(posts, []);
        assert.match(confirms[0], /Reasons to save:/);
        await press(accept);
        await page.waitForFunction(() => /9 attendance states saved\./.test(document.body.innerText));
        assert.equal(posts.filter(url => url.endsWith("/approve")).length, 1);
        const rows = (await db.query(
          `select d.activity_id, d.athlete_id, d.decision_kind, d.reason_key from training.activity_athlete_decisions d
            join training_load.gpexe_import_approvals a on a.activity_id = d.activity_id where a.candidate_id = $1`,
          [ordered[2].id])).rows;
        assert.equal(rows.length, 9);
        assert.equal(rows.find(row => row.athlete_id === returned).decision_kind, "participated_no_values");
        for (const [athleteId, reasonKey] of prior) {
          assert.equal(rows.find(row => row.athlete_id === athleteId).reason_key, athleteId === returned ? null : reasonKey);
        }
        assert.deepEqual(rows.map(row => row.reason_key).filter(Boolean).sort(), ["illness","non_contact_injury"]);
        assert.equal(rows.filter(row => row.decision_kind === "did_not_participate" && !row.reason_key).length, 6);
        for (const size of [WIDTHS.phone, WIDTHS.desktop]) await checkSavedReasons(world, rows, size);
      } finally {
        await context.close();
      }
    }
  } finally {
    await db.end();
    await world.stop();
  }
});
