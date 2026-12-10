import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { launch, openAs, openTrainingLoad } from "../lib/browser.mjs";

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const G = "/api/training-load/gpexe";
const DAY = "2026-11-04";

async function importedActivity(world) {
  const setup = await prepareImports(world);
  const c = setup.candidates.find((x) => String(x.gpexeTeamSessionId) === "9101");
  const detail = (await setup.call("platform_admin", "GET", `${G}/teams/${setup.teamId}/candidates/${c.id}`)).body.candidate;
  const approved = await setup.call("platform_admin", "POST", `${G}/teams/${setup.teamId}/candidates/${c.id}/approve`, { previewHash: detail.previewHash, acceptChanges: false });
  assert.equal(approved.status, 200, `import: ${JSON.stringify(approved.body).slice(0, 200)}`);
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  try {
    const rows = (await db.query(`select id from training.activities where origin = 'source_import' and occurred_local_date = $1`, [DAY])).rows;
    assert.equal(rows.length, 1);
    return { setup, activityId: rows[0].id };
  } finally { await db.end(); }
}

// The calendar opens on today's week (a month on some widths): step back or forward until the session's own day is shown,
// whatever the date of the run. Each step waits until the calendar shows other days.
async function showDay(page, day) {
  const dayButton = `[data-action="training-load-calendar-select-day"][data-date="${day}"]`;
  const firstShown = () => page.locator('[data-action="training-load-calendar-select-day"]').first().getAttribute("data-date");
  for (let i = 0; i < 60; i += 1) {
    if (await page.locator(dayButton).count()) return;
    const before = await firstShown();
    await page.click(`[data-action="training-load-calendar-${day < before ? "prev" : "next"}"]`);
    await page.waitForFunction((b) => document.querySelector('[data-action="training-load-calendar-select-day"]')?.getAttribute("data-date") !== b, before, { timeout: 10_000 });
  }
  throw new Error(`the calendar never showed ${day}`);
}

const testDateNext = "2026-11-11";
const none = "00000000-0000-4000-8000-000000000000";

async function seedAlternativeSessions(world) {
  const client = new pg.Client({ connectionString: world.databaseUrl });
  await client.connect();
  try {
    const { teamA, teamA2, teamB, athleteIds } = world.ids;
    const place = "Europe/Sarajevo";
    const day = testDateNext;
    const insert = async (team, name, time) => (await client.query(`
      insert into training.activities (activity_type_key,name,occurred_local_date,started_at,timezone_snapshot,owner_scope,owner_team_id,origin,lifecycle_state)
      values('training_session',$1,$2,$3,$4,'team',$5,'manual','confirmed') returning id`, [name, day, `${day}T${time}:00+01:00`, place, team])).rows[0].id;
    const same = await insert(teamA, "Same-team afternoon session", "16:00");
    const sibling = await insert(teamA2, "Sibling-team afternoon session", "16:30");
    const foreign = await insert(teamB, "Foreign-team afternoon session", "17:00");
    const superseded = await insert(teamA, "Retired session", "19:00");
    await client.query("begin");
    await client.query("select set_config('training.allow_supersede_write', 'on', true)");
    await client.query("update training.activities set superseded_by_activity_id=$1, lifecycle_state='superseded' where id=$2", [same, superseded]);
    await client.query("commit");
    for (const id of [same, sibling, foreign]) {
      await client.query("insert into training.activity_participants (activity_id,athlete_id,local_date,timezone_snapshot,participation_status) values($1,$2,$3,$4,'participated')", [id, athleteIds[0], day, place]);
    }
    return { same, sibling, foreign, superseded };
  } finally { await client.end(); }
}

async function verifyExactOwner(world, setup, activityId, ids) {
  const path = `/api/training-load/calendar?dateFrom=${testDateNext}&dateTo=${testDateNext}`;
  const items = (reply) => {
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body.days.flatMap(day => day.items).map(item => item.activityId).filter(Boolean);
  };
  for (const role of ["platform_admin", "club_admin", "team_coach"]) {
    assert.deepEqual(items(await setup.call(role, "GET", path + "&sameOwnerAs=" + activityId)), [ids.same]);
  }
  const cal = await setup.call("platform_admin", "GET", path);
  assert.deepEqual(items(cal), [ids.same, ids.sibling, ids.foreign]);
  for (const unseen of [activityId, none, ids.superseded]) {
    assert.deepEqual(items(await setup.call("other_team_coach", "GET", path + "&sameOwnerAs=" + unseen)), []);
  }
  for (const unseen of [ids.foreign, none, ids.superseded]) {
    assert.deepEqual(items(await setup.call("club_admin", "GET", path + "&sameOwnerAs=" + unseen)), []);
  }
  assert.equal((await setup.call("club_admin", "GET", path + "&sameOwnerAs=invalid")).status, 400);
  assert.equal((await setup.call("athlete", "GET", path + "&sameOwnerAs=" + activityId)).status, 404);
  for (const { role, words, named } of [
    { role: "other_team_coach", words: ["org.view", "load.view.team"], named: false },
    { role: "other_club_admin", words: ["org.view", "athletes.view", "load.view.team", "load.view.athlete"], named: true },
  ]) {
    const roles = "/api/organization/roles";
    const create = await setup.call("platform_admin", "POST", roles, {
      requestKey: randomUUID(), clubId: world.ids.clubA, scopeTypes: ["team"], items: words, name: `Calendar view ${randomUUID().slice(0, 6)}`,
    });
    assert.equal(create.status, 200, JSON.stringify(create.body));
    const grant = await setup.call("platform_admin", "POST", roles + "/assignments", {
      requestKey: randomUUID(), reason: "Disposable calendar test", userId: world.accounts.find((entry) => entry.role === role).id,
      roleId: create.body.role.id, scopeType: "team", scopeId: world.ids.teamA,
    });
    assert.equal(grant.status, 200, JSON.stringify(grant.body));
    const select = await setup.call(role, "PUT", "/api/auth/workspace", { type: "team_view", scopeId: world.ids.teamA });
    assert.equal(select.status, 200, JSON.stringify(select.body));
    const reply = await setup.call(role, "GET", path + "&sameOwnerAs=" + activityId);
    if (named) assert.deepEqual(items(reply), [ids.same]);
    else assert.equal(reply.status, 404, JSON.stringify(reply.body));
  }
}

for (const width of [1280, 390, 320]) {
  test(`Activities scoped calendar and group attendance on ${width}px`, async () => {
    const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "imports" } });
    try {
      const { setup, activityId } = await importedActivity(world);
      const alternatives = await seedAlternativeSessions(world);
      if (width === 1280) await verifyExactOwner(world, setup, activityId, alternatives);
      const { page, context, pageErrors } = await openAs(browser, world, "team_coach", width);
      try {
        await page.clock.setFixedTime(new Date(DAY + "T12:00:00"));
        await openTrainingLoad(page);
        await showDay(page, DAY);
        await page.click(`[data-action="training-load-calendar-select-day"][data-date="${DAY}"]`);
        await page.locator(`[data-action="training-load-calendar-select-activity"][data-activity-id="${activityId}"]`).click();
        await page.getByRole("heading", { name: "Recorded metrics" }).waitFor();
        const current = page.locator(`[data-recorded-activity="${activityId}"]`);
        await current.waitFor();
        await current.getByRole("button", { name: "Choose metrics" }).click();
        const metricOption = page.locator('[data-action="training-load-calendar-metric-toggle"]:visible').first();
        await metricOption.waitFor();
        const chosenMetric = await metricOption.getAttribute("data-metric-id");
        if (!(await metricOption.isChecked())) await metricOption.check();
        else { await metricOption.uncheck(); await metricOption.check(); }
        const rpeOption = page.locator('[data-action="training-load-calendar-builtin-metric-toggle"][data-metric-id="rpe"]:visible');
        await rpeOption.uncheck();
        await page.getByRole("button", { name: "Done", exact: true }).click();
        const preference = await page.evaluate(() => Object.entries(localStorage).find(([key]) => key.startsWith("training-load:recorded-metrics:v1:")));
        assert.ok(JSON.parse(preference[1]).selectedIds.includes(chosenMetric));
        await page.getByRole("button", { name: "Group attendance", exact: true }).click();
        const checkbox = current.locator('.tl-sticky-col input[type="checkbox"]').first();
        const name = current.locator('[data-action="training-load-roster-group-name"]').first();
        const checkedId = await checkbox.getAttribute("data-athlete-id");
        await checkbox.focus();
        await page.keyboard.press("Space");
        await page.getByText("1 selected", { exact: true }).waitFor();
        assert.equal(await current.locator('.tl-sticky-col input:checked').count(), 1);
        assert.equal(await page.locator(":focus").getAttribute("data-athlete-id"), checkedId);
        await name.click();
        assert.equal(await current.locator('.tl-sticky-col input:checked').count(), 0);
        await checkbox.check();
        const filter = page.getByRole("combobox", { name: "Attendance filter" });
        await filter.selectOption("set");
        await page.getByText("1 hidden by filter", { exact: true }).waitFor();
        assert.equal(await current.locator('.tl-sticky-col input').count(), 0);
        await filter.selectOption("missing");
        assert.equal(await current.locator('.tl-sticky-col input:checked').count(), 1);
        if (process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS) await page.screenshot({path: `${process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS}/group-attendance-${width}.png`});
        const tray = page.getByLabel("Group attendance selection");
        await tray.getByRole("button", { name: "Set attendance" }).click();
        await page.locator('[data-action="training-load-roster-bulk-kind"][data-kind="participated_no_values"]').click();
        await page.locator('[data-action="training-load-roster-bulk-apply"]').click();
        await page.getByText("Saved for 1 athlete.", { exact: true }).waitFor();
        const saved = await setup.call("team_coach", "GET", `/api/training-activity/${activityId}/roster`);
        assert.equal(saved.body.athletes.find(row => row.athleteId === checkedId)?.state, "participated_no_values");
        // Replace an existing decision together with one new attendance state, without an absence reason.
        const existing = saved.body.athletes.find(row => row.athleteId === checkedId);
        const other = saved.body.athletes.find(row => row.state === "unknown" && !row.sourceReason && row.athleteId !== checkedId);
        assert.ok(!existing.sourceReason && other, "fixture has two athletes with no source values to preserve");
        await filter.selectOption("set");
        await current.locator(`[data-recorded-athlete="${checkedId}"] input[type="checkbox"]`).check();
        await filter.selectOption("missing");
        await current.locator(`[data-recorded-athlete="${other.athleteId}"] input[type="checkbox"]`).check();
        await page.getByText("1 hidden by filter", { exact: true }).waitFor();
        await tray.getByRole("button", { name: "Set attendance" }).click();
        await page.locator('[data-action="training-load-roster-bulk-kind"][data-kind="did_not_participate"]').click();
        await page.getByText("1 saved decision will be replaced · 1 new", { exact: true }).waitFor();
        await page.getByRole("button", { name: "No reason", exact: true }).click();
        if (process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS) await page.screenshot({path: `${process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS}/confirm-replacement-${width}.png`});
        await page.getByRole("button", { name: "Confirm replacement", exact: true }).click();
        await page.getByText("Saved for 2 athletes.", { exact: true }).waitFor();
        const updated = (await setup.call("team_coach", "GET", `/api/training-activity/${activityId}/roster`)).body;
        for (const id of [checkedId, other.athleteId]) {
          const { decision } = updated.athletes.find(row => row.athleteId === id);
          assert.equal(decision.kind, "did_not_participate");
          assert.equal(decision.reasonKey, null);
        }
        if (width === 1280) {
          const [first, second] = updated.athletes.filter(row => row.state === "unknown" && !row.sourceReason);
          const endpoint = `/api/training-activity/${activityId}/roster`;
          const command = await setup.call("team_coach", "PUT", endpoint + "/" + first.athleteId + "/decision", {
            kind: "did_not_participate", reasonKey: null, expectedDecisionId: null, requestKey: randomUUID(),
          });
          assert.equal(command.status, 200, JSON.stringify(command.body));
          const stale = await setup.call("team_coach", "POST", endpoint + "/decisions", {
            kind: "participated_no_values", requestKey: randomUUID(),
            athletes: [first, second].map(person => ({ athleteId: person.athleteId, expectedDecisionIds: person.attendanceRevision })),
          });
          assert.equal(stale.status, 409, JSON.stringify(stale.body));
          assert.deepEqual(stale.body.failed.map(row => row.athleteId), [first.athleteId]);
          const afterConflict = (await setup.call("team_coach", "GET", endpoint)).body;
          assert.equal(afterConflict.athletes.find(row => row.athleteId === first.athleteId).decision.reasonKey, null);
          assert.deepEqual(afterConflict.athletes.find(row => row.athleteId === second.athleteId).attendanceRevision, second.attendanceRevision);
          const clear = await setup.call("team_coach", "DELETE", endpoint + "/" + first.athleteId + "/decision", {
            expectedDecisionId: command.body.decision.id, requestKey: randomUUID(),
          });
          assert.equal(clear.status, 200, JSON.stringify(clear.body));
          const afterClear = await setup.call("team_coach", "POST", endpoint + "/decisions", {
            kind: "participated_no_values", requestKey: randomUUID(),
            athletes: [first, second].map(person => ({ athleteId: person.athleteId, expectedDecisionIds: person.attendanceRevision })),
          });
          assert.equal(afterClear.status, 409);
          assert.deepEqual(afterClear.body.failed.map(row => row.athleteId), [first.athleteId]);
          const measured = updated.athletes.find(row => row.state === "measured");
          const withMeasured = await setup.call("team_coach", "POST", endpoint + "/decisions", {
            kind: "did_not_participate", reasonKey: null, requestKey: randomUUID(),
            athletes: [measured, second].map(person => ({ athleteId: person.athleteId, expectedDecisionIds: person.attendanceRevision })),
          });
          assert.equal(withMeasured.status, 409);
          assert.equal(withMeasured.body.failed[0].error, "measured_record_exists");
          const protectedRows = (await setup.call("team_coach", "GET", endpoint)).body;
          assert.equal(protectedRows.athletes.find(row => row.athleteId === measured.athleteId).state, "measured");
          assert.deepEqual(protectedRows.athletes.find(row => row.athleteId === second.athleteId).attendanceRevision, second.attendanceRevision);
        }
        await page.getByRole("button", { name: "Done", exact: true }).click();
        assert.equal(await current.locator('.tl-sticky-col input[type="checkbox"]').count(), 0);
        if (process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS) await page.screenshot({path: `${process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS}/activity-${width}.png`});
        const open = page.getByRole("button", { name: "Change activity", exact: true });
        await open.click();
        const dialog = page.getByRole("dialog", { name: "Change activity" });
        await dialog.getByRole("button", { name: "Month", exact: true }).click();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(await page.locator(":focus").getAttribute("data-action"), "training-load-calendar-switch-open");
        await current.waitFor();
        await open.click();
        if (width < 600) {
          const client = await context.newCDPSession(page);
          const box = await dialog.locator(".tl-activity-switch-days").boundingBox();
          const x = Math.round(box.x + box.width * .77);
          const y = Math.round(box.y + box.height * .75);
          for (const [type, offset] of [["touchStart", 0], ["touchMove", -30], ["touchMove", -80], ["touchEnd", null]]) {
            await client.send("Input.dispatchTouchEvent", {type, touchPoints: offset === null ? [] : [{x: x + offset, y}]});
          }
        } else {
          await dialog.getByRole("button", { name: "Next week" }).click();
        }
        await dialog.getByRole("button", { name: /^Same-team afternoon session/ }).click();
        assert.equal(await dialog.getByText(/Sibling-team|Foreign-team/).count(), 0);
        if (process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS) await page.screenshot({path: `${process.env.ACTIVITIES_ATTENDANCE_ARTIFACTS}/change-activity-${width}.png`});
        await dialog.getByRole("button", { name: "Open activity", exact: true }).click();
        await page.locator(`[data-recorded-activity="${alternatives.same}"]`).waitFor();
        await page.getByRole("button", { name: "Choose metrics" }).click();
        const selectedMetric = page.locator(`[data-action="training-load-calendar-metric-toggle"][data-metric-id="${chosenMetric}"]:visible`);
        await selectedMetric.waitFor();
        assert.equal(await selectedMetric.isChecked(), true);
        await page.reload();
        await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
        await openTrainingLoad(page);
        await showDay(page, DAY);
        await page.click(`[data-action="training-load-calendar-select-day"][data-date="${DAY}"]`);
        await page.locator(`[data-action="training-load-calendar-select-activity"][data-activity-id="${activityId}"]`).click();
        await page.getByRole("button", { name: "Choose metrics" }).click();
        await selectedMetric.waitFor();
        assert.equal(await selectedMetric.isChecked(), true);

        assert.equal(await rpeOption.isChecked(), false);
        if (width === 1280) {
          const account = world.accounts.find(row => row.role === "club_admin");
          await context.addCookies([{ name: "optimove_session", value: account.sessionToken, url: world.baseUrl }]);
          await page.reload();
          await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
          await openTrainingLoad(page);
          await showDay(page, DAY);
          await page.click(`[data-action="training-load-calendar-select-day"][data-date="${DAY}"]`);
          await page.locator(`[data-action="training-load-calendar-select-activity"][data-activity-id="${activityId}"]`).click();
          await page.getByRole("button", { name: "Choose metrics" }).click();
          await rpeOption.waitFor();
          assert.equal(await rpeOption.isChecked(), true, "another account and workspace keep their own default");
        }
        assert.deepEqual(pageErrors, []);
      } finally { await context.close(); }
      console.log(JSON.stringify({width, groupSaved: true, hiddenSelected: true, keyboardOptions: true, touchCalendar: width < 600, sameOwnerRead: true}));
    } finally { await world.stop(); }
  });
}
