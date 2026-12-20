// Two real imports from the synthetic GPEXE source. Cara has GPS on 4 November,
// then trains without a device on the 5th. Only the disposable server enables estimates.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { launch, openAs, openTrainingLoad, WIDTHS } from "../lib/browser.mjs";

const past = "2026-11-04";
const today = "2026-11-05";
let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function startEstimateWorld() {
  const previous = process.env.ESTIMATES_ENABLED;
  process.env.ESTIMATES_ENABLED = "true";
  try {
    return await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "imports" } });
  } finally {
    if (previous === undefined) delete process.env.ESTIMATES_ENABLED;
    else process.env.ESTIMATES_ENABLED = previous;
  }
}

async function prepareSessions(world, db, athleteId) {
  const setup = await prepareImports(world, { link: [101, 102, 103, 121] });
  for (const id of ["9101", "9102"]) {
    const candidate = setup.candidates.find(c => String(c.gpexeTeamSessionId) === id);
    assert.ok(candidate, `GPEXE session ${id}`);
    const path = `/api/training-load/gpexe/teams/${setup.teamId}/candidates/${candidate.id}`;
    const detail = await setup.call("platform_admin", "GET", path);
    assert.equal(detail.status, 200);
    const approved = await setup.call("platform_admin", "POST", path + "/approve", {
      previewHash: detail.body.candidate.previewHash, acceptChanges: false,
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
  }
  const sessions = (await db.query(
    `select l.activity_id, e.id, e.occurred_date::text as day
       from training.activity_metric_event_links l
       join training_load.metric_events e on e.id = l.metric_event_id
      where l.link_status = 'confirmed' and e.owner_team_id = $1 and e.scope_level = 'session'
      order by e.occurred_date`, [setup.teamId])).rows;
  assert.deepEqual(sessions.map(s => s.day), [past, today]);
  const activityId = sessions[1].activity_id;
  const roster = `/api/training-activity/${activityId}/roster`;
  const decision = await setup.call("team_coach", "PUT", `${roster}/${athleteId}/decision`, {
    kind: "participated_no_values", requestKey: randomUUID(), expectedDecisionId: null,
  });
  assert.equal(decision.status, 200, JSON.stringify(decision.body));
  return { activityId, sourceEventId: sessions[0].id, roster, call: setup.call };
}

async function openSession(page, activityId) {
  await openTrainingLoad(page);
  await page.locator('[data-action="training-load-calendar-today"]').click();
  await page.locator(`[data-action="training-load-calendar-select-day"][data-date="${today}"]`).click();
  await page.locator(`[data-action="training-load-calendar-select-activity"][data-activity-id="${activityId}"]`).click();
  await page.locator(`[data-recorded-activity="${activityId}"]`).waitFor();
}

async function shot(page, name) {
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/copy-session-${name}.png` });
}

for (const [width, sourceIndex, sourceName] of [[WIDTHS.desktop, 2, "Cara Example"], [WIDTHS.phone, 0, "Ana Example"]]) {
  test(`Activities · ${width}px · copy ${sourceIndex === 2 ? "own" : "a teammate's"} earlier GPS session as an estimate`, async t => {
    const world = await startEstimateWorld();
    const db = new pg.Client({ connectionString: world.databaseUrl });
    t.after(async () => { try { await db.end(); } finally { await world.stop(); } });
    await db.connect();
    const athleteId = world.ids.athleteIds[2];
    const sourceAthleteId = world.ids.athleteIds[sourceIndex];
    const { activityId, sourceEventId, roster, call } = await prepareSessions(world, db, athleteId);
    const { context, page, pageErrors } = await openAs(browser, world, "team_coach", width);
    try {
      await page.clock.setFixedTime(new Date(today + "T12:00:00"));
      const press = control => width === WIDTHS.phone ? control.tap() : control.click();
      const row = page.locator(`[data-recorded-athlete="${athleteId}"]`);
      const method = page.locator("#tl-estimate-copy_session");
      const player = page.locator("#tl-estimate-history-athlete");
      const session = page.locator("#tl-estimate-history-event");
      const save = page.getByRole("button", { name: "Save estimate", exact: true });
      const writes = [];
      page.on("request", request => {
        if (request.method() === "POST" && request.url().endsWith("/estimates")) writes.push(request.postDataJSON());
      });

      await openSession(page, activityId);
      await row.locator(".tl-attendance-options[popover]").waitFor({ state: "attached" });
      await press(row.locator(".tl-inline-attendance-details summary"));
      await press(row.locator('[data-action="training-load-roster-estimate-open"]'));
      await press(method);
      await session.locator(`option[value="${sourceEventId}"]`).waitFor({ state: "attached" });
      assert.equal(await player.inputValue(), athleteId);
      assert.equal(await save.isDisabled(), true);
      if (sourceAthleteId !== athleteId) {
        await player.selectOption(sourceAthleteId);
        await page.locator("#tl-estimate-history-event:enabled").waitFor();
        await press(page.locator(".tl-estimate-date-filter summary"));
        await page.locator("#tl-estimate-history-date").fill(past);
        await page.locator("#tl-estimate-history-event:enabled").waitFor();
        assert.equal(await page.locator("#tl-estimate-history-date").inputValue(), past);
      }
      await session.selectOption(sourceEventId);
      const preview = page.locator(".tl-estimate-history-preview");
      await preview.waitFor();
      assert.ok((await preview.innerText()).includes(sourceName));
      assert.match(await preview.innerText(), /04\.11\.2026/);
      assert.match(await preview.innerText(), /3,?000\s*m\b/);
      assert.deepEqual(writes, [], "preview is read-only");
      const more = preview.locator("details");
      assert.equal(await more.count(), 1);
      assert.equal(await preview.locator("dd:visible").count(), 3);
      await press(more.locator("summary"));
      assert.ok(await preview.locator("dd:visible").count() > 3);
      await press(more.locator("summary"));
      await preview.scrollIntoViewIfNeeded();
      await shot(page, `preview-${width}`);
      const notes = page.locator(".tl-estimate-panel details.tl-estimate-note");
      assert.equal(await notes.locator("textarea").isVisible(), false);
      await press(notes.locator("summary"));
      await notes.locator("textarea").fill("Matched session");

      const [response, detail] = await Promise.all([
        page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith(`/${activityId}/estimates`)),
        page.waitForResponse(r => r.url().endsWith(`/api/training-activity/${activityId}`)),
        press(save),
      ]);
      const saved = await response.json();
      assert.equal(response.status(), 201, JSON.stringify(saved));
      assert.equal(writes.length, 1);
      assert.equal(writes[0].athleteId, athleteId);
      assert.equal(writes[0].note, "Matched session");
      assert.equal(writes[0].method, "copy_session");
      assert.equal(writes[0].sourceAthleteId, sourceAthleteId);
      assert.equal(writes[0].sourceEventId, sourceEventId);
      assert.match(writes[0].sourceSignature, /^[0-9a-f]{64}$/);
      assert.ok(saved.estimates.some(e => e.value === 3000 && e.unit === "m"));
      for (const e of saved.estimates) assert.deepEqual(e.basis, { sourceAthleteId, sourceEventId, sourceDate: past });
      assert.equal(detail.status(), 200);
      await detail.finished();
      await row.getByText(/Estimate saved for Cara Example/).waitFor();

      const fresh = await call("team_coach", "GET", roster);
      assert.equal(fresh.status, 200);
      const recipient = fresh.body.athletes.find(a => a.athleteId === athleteId);
      assert.equal(recipient.state, "participated_no_values");
      assert.equal(recipient.values.length, saved.estimates.length);
      for (const value of recipient.values) {
        assert.equal(value.entryMethod, "estimate");
        assert.equal(value.estimate.method, "copy_session");
        assert.equal(value.estimate.sourceAthleteName, sourceName);
        assert.equal(value.estimate.sourceDate, past);
      }
      // The drawer must use refreshed facts immediately, without reloading the page.
      await press(row.locator('[data-action="training-load-calendar-select-athlete"]'));
      const drawer = page.getByRole("dialog", { name: "Athlete details" });
      const label = drawer.locator(".tl-roster-est-label").first();
      await label.waitFor();
      assert.equal(await drawer.locator(".tl-roster-est-label").count(), 1);
      assert.equal(await drawer.locator(".tl-roster-est").count(), saved.estimates.length);
      assert.match(await label.innerText(), /Estimate · copied from past session/);
      assert.ok((await label.innerText()).includes(sourceName));
      assert.match(await label.innerText(), /04\.11\.2026/);
      assert.match(await drawer.innerText(), /3,?000\s*m\b/);
      await shot(page, `saved-${width}`);
      assert.equal(writes.length, 1);
      assert.deepEqual(pageErrors, []);
    } finally { await context.close(); }
  });
}
