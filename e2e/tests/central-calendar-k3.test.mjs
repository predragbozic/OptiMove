// K3 (docs/ai/central-calendar-k3-plan.md 2.1 - 2.6; mockup docs/design/calendar-k4/01): the team coach opens a
// training event, presses Plan the training, the Builder opens for the event's athletes with the band, a session
// added on the event's day is in the event, Save and link saves the plan and links it, and Back to calendar returns to
// the event with its panel open. At 1280, 390, 375 and 360 px; every width a world of its own (a plan per week).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { launch, navTo, openAs } from "../lib/browser.mjs";

const SHOTS = process.env.E2E_SHOTS || "";
const cookieOf = (world, role) => `optimove_session=${world.accounts.find((a) => a.role === role).sessionToken}`;
async function call(world, role, method, path, body) {
  const res = await fetch(`${world.baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Cookie: cookieOf(world, role) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch { parsed = {}; }
  return { status: res.status, body: parsed, text };
}

const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function makeEvent(world) {
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  try {
    await db.query("select calendar.seed_club_event_types($1)", [world.ids.clubA]);
  } finally {
    await db.end();
  }
  const types = (await call(world, "team_coach", "GET", "/api/calendar/events/types")).body.types || [];
  const training = types.find((t) => t.kind === "training");
  assert.ok(training, "a training type");
  const made = await call(world, "team_coach", "POST", "/api/calendar/events", {
    requestKey: crypto.randomUUID(), eventTypeId: training.id, title: "Team training", day: localDay(), startTime: "10:00", endTime: "11:30",
    timezone: "UTC", expects: [], targets: [{ kind: "team", id: world.ids.teamA }],
  });
  assert.equal(made.status, 201, made.text);
  return made.body.event;
}

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

// A phone lays a page out wider than the screen when something overflows (innerWidth grows with it): the page's
// layout width must be the device's, and nothing scrolls sideways.
const overflow = (page, width) => page.evaluate((w) => Math.max(window.innerWidth - w, document.documentElement.scrollWidth - w), width);

for (const [width, conflict, single] of [[390, false, false], [375, false, true], [1280, true, false]]) test(`Calendar working draft copies only on Save and link (${width}px)`, { skip: process.env.BUILDER_CALENDAR_WORKING_DRAFT !== "1" }, async () => {
  const world = await startWorld();
  try {
    const event = await makeEvent(world);
    const { context, page } = await openAs(browser, world, "team_coach", width);
    try {
      await navTo(page, "#calendarToggle");
      await page.locator(`[data-action="central-calendar-open-item"][data-key^="event:${event.id}"]`).first().click();
      await page.locator('[data-action="central-calendar-plan-training"]').click();
      const day = page.locator(".builder-block.is-k3-day");
      await day.locator('[data-action="builder-toggle-session-quick-add"]').first().click();
      await day.locator('[data-action="builder-pick-session-bta"][data-value="T"]').click();
      const added = page.waitForResponse(response => /\/blocks\/[^/]+\/sessions$/.test(response.url()) && response.request().method() === "POST");
      await day.locator('[data-action="builder-quick-add-session"]').click();
      const addition = await added;
      assert.equal(addition.request().postDataJSON().syncBatch, undefined);
      const draft = await addition.json();
      assert.equal(draft.weeklyCalendarWorkingDraft, true);
      const chosenSession = draft.blocks.find(block => block.date === localDay()).sessions[0];
      const sibling = draft.batch.plans.find(plan => plan.id !== draft.plan.id);
      const siblingBeforeSave = await call(world,"team_coach","GET",`/api/builder/plans/${sibling.id}`);
      assert.equal(siblingBeforeSave.status, 200);
      assert.ok(siblingBeforeSave.body.blocks.every(block => block.sessions.length === 0));
      await day.locator('[data-action="builder-start-inline-add"]').first().click();
      await day.locator('.builder-inline-add-form input[name="name"]').fill("Working warm-up");
      await day.locator('.builder-inline-add-form button[type="submit"]').click();
      await day.locator(".builder-inline-add-form").waitFor({ state: "detached" });
      if (!conflict) {
        await day.locator('[data-action="builder-toggle-session-quick-add"]').first().click();
        await day.locator('[data-action="builder-pick-session-bta"][data-value="T"]').click();
        await day.locator('[data-action="builder-quick-add-session"]').click();
        const scope = page.locator('[data-action="builder-toggle-batch-sync"]');
        if (!single) await scope.uncheck();
        const included = day.locator('[data-action="builder-k3-toggle-session"].is-in');
        await included.nth(1).click();
        if (single) await scope.uncheck();
        else await scope.check();
        assert.equal(await included.count(), 1, "switching scope keeps the other session excluded");
      }
      if (conflict) {
        const targetDay = siblingBeforeSave.body.blocks.find(block => block.date === localDay());
        const changed = await call(world, "team_coach", "POST", `/api/builder/blocks/${targetDay.id}/sessions`, { name: "Individual change", bta: "T" });
        assert.equal(changed.status, 201, changed.text);
        const fresh = await call(world, "team_coach", "GET", `/api/builder/plans/${draft.plan.id}`);
        assert.equal(fresh.body.weeklyCalendarWorkingDraft, undefined);
        await page.evaluate(async updated => {
          const { setBuilderDraft } = await import("/builder-actions.js");
          setBuilderDraft(updated);
        }, fresh.body);
      }
      const saved = page.waitForResponse(response => /\/submit$/.test(response.url()) && response.request().method() === "POST");
      await page.locator('[data-action="builder-k3-save-link"]').click();
      const save = await saved;
      const submitted = await save.json();
      assert.equal(save.status(), conflict ? 409 : 200, JSON.stringify(submitted));
      assert.equal(save.request().postDataJSON().weeklyWorkingDraft, single ? undefined : true);
      if (conflict) {
        const member = await call(world, "team_coach", "GET", `/api/builder/plans/${sibling.id}`);
        assert.equal(member.body.plan.status, "draft");
        assert.ok(member.body.blocks.some(block => block.sessions.some(session => session.name === "Individual change")));
        const view = await call(world, "team_coach", "GET", `/api/calendar/events/${event.id}`);
        assert.equal((view.body.sessionLinks || view.body.event?.sessionLinks || []).length, 0);
        return;
      }
      if (!single) {
        assert.equal(submitted.calendarReceipt.planIds.length, 12);
        assert.deepEqual(submitted.calendarReceipt.groupSessionIds, [chosenSession.id]);
      }
      await page.waitForSelector(".k3-outcome.is-ok", { timeout: 30_000 });
      const view = await call(world,"team_coach","GET",`/api/calendar/events/${event.id}`);
      const linked = (view.body.sessionLinks || view.body.event?.sessionLinks || []).filter(link => link.state !== "orphaned");
      assert.equal(linked.length, single ? 1 : 12);
      const db = new pg.Client({ connectionString: world.databaseUrl });
      await db.connect();
      try {
        const { rows } = await db.query(`select g.group_session_id, s.id as session_id from calendar.event_session_links l
          join plans.plan_sessions s on s.logical_session_id=l.logical_session_id_at_link
          left join plans.builder_weekly_group_sessions g on g.session_id=s.id and g.plan_id=l.plan_id where l.event_id=$1`, [event.id]);
        assert.equal(rows.length, single ? 1 : 12);
        assert.ok(rows.every(row => (single ? row.session_id : row.group_session_id) === chosenSession.id));
      } finally { await db.end(); }
    } finally { await context.close(); }
  } finally { await world.stop(); }
});

for (const width of [1280, 390]) test(`(${width} px) Save and link uses the exact group session when another session occupies the same named slot`, {
  skip: process.env.BUILDER_BATCH_WEEKLY_PREVIEW !== "1",
}, async () => {
  const world = await startWorld();
  try {
    const event = await makeEvent(world);
    const { context, page } = await openAs(browser, world, "team_coach", width);
    try {
      await navTo(page, "#calendarToggle");
      await page.locator(`[data-action="central-calendar-open-item"][data-key^="event:${event.id}"]`).first().click();
      await page.locator('[data-action="central-calendar-plan-training"]').click();
      const day = page.locator(".builder-block.is-k3-day");
      await day.locator('[data-action="builder-toggle-session-quick-add"]').first().click();
      await day.locator('[data-action="builder-pick-session-bta"][data-value="T"]').click();
      await day.locator('[data-action="builder-quick-add-session"]').click();
      await day.locator('[data-action="builder-k3-toggle-session"].is-in').click();

      const groupId = await page.evaluate(async date => {
        const { state } = await import("/state.js");
        const { setBuilderDraft } = await import("/builder-actions.js");
        const add = async (path, body) => {
          const res = await fetch(`/api/builder/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
          return res.json();
        };
        const draft = state.builder.draft;
        const block = draft.blocks.find(item => item.date === date);
        const original = block.sessions[0];
        const queued = await add(`blocks/${block.id}/sessions`, {
          name: original.name, amPm: original.amPm, bta: original.bta, time: original.time,
          syncBatch: true, deferBatchSession: true, weeklySessionRequestId: crypto.randomUUID(),
        });
        if (!queued.batchSyncPending) throw new Error("Expected the group session to be queued");
        const synced = await add(`plans/${draft.plan.id}/sync-batch`, { exercisePreviewOnly: true, syncBatch: true });
        const exact = synced.blocks.find(item => item.id === block.id).sessions.find(session => session.builderGroupSessionId);
        const updated = await add(`sessions/${exact.id}/nodes`, { nodeType: "section", name: "Exact warm-up", syncBatch: true });
        if (updated.batchSyncMessage) throw new Error(updated.batchSyncMessage);
        setBuilderDraft(updated);
        return exact.builderGroupSessionId;
      }, localDay());

      const save = page.waitForResponse(response => /\/submit$/.test(response.url()));
      const projection = page.waitForResponse(response => /\/api\/calendar\?/.test(response.url()) && new URL(response.url()).searchParams.get("kinds") === "planned");
      await page.locator('[data-action="builder-k3-save-link"]').click();
      await page.waitForSelector(".k3-outcome:not(.is-busy)", { timeout: 30_000 });
      const saved = await (await save).json();
      assert.equal(saved.calendarReceipt?.planIds.length, 12, JSON.stringify(saved));
      const projectedResponse = await projection;
      const projected = await projectedResponse.json();
      assert.equal(projectedResponse.status(), 200, JSON.stringify(projected));
      const projectedKeys = JSON.stringify(projected).split(groupId).length - 1;
      assert.ok(projectedKeys >= 12, `the calendar projection contains only ${projectedKeys} exact keys: ${JSON.stringify(projected.days?.map(day => day.items.map(item => ({ kind: item.kind, count: item.athletes?.length, ids: item.athletes?.slice(0, 1) }))))}`);
      assert.match(await page.locator(".k3-outcome").textContent(), /Saved\. 1 session for 12 athletes/);
      const db = new pg.Client({ connectionString: world.databaseUrl });
      await db.connect();
      try {
        const { rows } = await db.query(`select l.logical_session_id_at_link, gs.group_session_id
          from calendar.event_session_links l
          join plans.plan_sessions s on s.logical_session_id=l.logical_session_id_at_link
          left join plans.builder_weekly_group_sessions gs on gs.session_id=s.id and gs.plan_id=l.plan_id
          where l.event_id=$1`, [event.id]);
        assert.equal(rows.length, 12);
        assert.ok(rows.every(row => row.group_session_id === groupId));
      } finally { await db.end(); }
    } finally { await context.close(); }
  } finally { await world.stop(); }
});

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }).catch(() => {});
}

for (const width of [1280, 390, 375, 360]) {
  test(`(${width} px) Plan the training: the Builder with the band, a session in the event, Save and link, Back to calendar`, async () => {
    const world = await startWorld();
    try {
      const event = await makeEvent(world);
      const { context, page, pageErrors } = await openAs(browser, world, "team_coach", width);
      try {
        await navTo(page, "#calendarToggle");
        const card = `[data-action="central-calendar-open-item"][data-key^="event:${event.id}"]`;
        await page.waitForSelector(card, { timeout: 20_000 });
        await page.locator(card).first().click();
        const plan = page.locator('[data-action="central-calendar-plan-training"]');
        await plan.waitFor({ timeout: 20_000 });
        assert.match(await plan.textContent(), /Plan the training/);
        assert.match(await page.locator(".cc-panel-k3").textContent(), /No training is planned for this event yet\./);
        await shot(page, `k3-01-panel-${width}`);
        await plan.click();

        // The Builder with the band (case b: nobody has a plan, a new batch for the 12).
        const band = page.locator(".k3-band");
        await band.waitFor({ timeout: 20_000 });
        assert.match(await band.textContent(), /Team training/);
        assert.match(await band.textContent(), /Sessions on this day go into this event\./);
        assert.match(await band.textContent(), /12 athletes/);
        assert.equal(await page.locator('[data-action="builder-submit-plan"]').count(), 0, "Save and link replaces the check button");
        assert.match(await page.locator(".k3-save-bar").textContent(), /Saving publishes the plan to 12 athletes\. No session is put in the event\./);
        // The event's day is in view on entry, its column whole (2.3).
        const seen = await page.evaluate(() => {
          const d = document.querySelector(".builder-block.is-k3-day").getBoundingClientRect();
          const grid = document.querySelector(".builder-block-grid");
          const g = grid.getBoundingClientRect();
          return { whole: d.left >= g.left - 1 && d.right <= g.right + 1, day: [Math.round(d.left), Math.round(d.right)], grid: [Math.round(g.left), Math.round(g.right)], scrollLeft: grid.scrollLeft, scrollWidth: grid.scrollWidth, clientWidth: grid.clientWidth };
        });
        assert.ok(seen.whole, `the event's day column is whole in the strip: ${JSON.stringify(seen)}`);
        const day = page.locator(".builder-block.is-k3-day");
        assert.equal(await day.count(), 1, "the event's day is marked");
        assert.match(await day.textContent(), /In this event/);

        // A session on the event's day starts in the morning (the event is 10:00-11:30).
        await day.locator('[data-action="builder-toggle-session-quick-add"]').first().click();
        assert.equal(await day.locator('[data-action="builder-pick-session-am-pm"][data-value="AM"].is-active').count(), 1, "AM is chosen for the coach");
        await day.locator('[data-action="builder-pick-session-bta"][data-value="T"]').click();
        await day.locator('[data-action="builder-quick-add-session"]').click();
        const chip = day.locator('[data-action="builder-k3-toggle-session"].is-in');
        await chip.waitFor({ timeout: 20_000 });
        assert.match(await day.locator(".k3-session-time").first().textContent(), /10:00 · from the event/);
        assert.match(await page.locator(".k3-save-bar").textContent(), /links 1 session to the event/);

        // Taken out and put back: nothing is sent.
        await chip.click();
        await day.locator(".k3-chip.is-out").waitFor();
        assert.match(await page.locator(".k3-save-bar").textContent(), /No session is put in the event/);
        await day.locator('[data-action="builder-k3-toggle-session"].k3-put-back').click();
        await day.locator('[data-action="builder-k3-toggle-session"].is-in').waitFor();
        // An empty plan is not sent (the server would delete it instead of saving it).
        await page.locator('[data-action="builder-k3-save-link"]').click();
        assert.match(await page.locator(".k3-outcome").textContent(), /Add an exercise or a named section first/);
        // A named part of the session makes the plan worth saving.
        await day.locator('[data-action="builder-start-inline-add"]').first().click();
        await day.locator('.builder-inline-add-form input[name="name"]').fill("Warm-up");
        await day.locator('.builder-inline-add-form button[type="submit"]').click();
        await day.locator(".builder-inline-add-form").waitFor({ state: "detached", timeout: 20_000 });
        assert.equal(await overflow(page, width), 0, "no horizontal page scroll in the Builder");
        await shot(page, `k3-02-builder-${width}`);

        await page.locator('[data-action="builder-k3-save-link"]').click();
        await page.waitForSelector(".k3-outcome:not(.is-busy)", { timeout: 30_000 });
        const outcome = page.locator(".k3-outcome");
        assert.match(await outcome.getAttribute("class"), /is-ok/, await outcome.textContent());
        assert.match(await outcome.textContent(), /Saved\. 1 session for 12 athletes is in Team training · /);
        assert.equal(await overflow(page, width), 0, "no horizontal page scroll after the save");
        await shot(page, `k3-03-outcome-${width}`);

        // The link is real: the event's manager view lists the session for the 12.
        const view = await call(world, "team_coach", "GET", `/api/calendar/events/${event.id}`);
        assert.equal(view.status, 200, view.text);
        const linked = (view.body.sessionLinks || view.body.event?.sessionLinks || []).filter((l) => l.state !== "orphaned");
        assert.equal(linked.length, 12, "one link per athlete");

        // Back to calendar: the event's day, its panel open, Open the training.
        await outcome.locator('[data-action="builder-k3-back"]').click();
        const open = page.locator('[data-action="central-calendar-plan-training"]');
        await open.waitFor({ timeout: 20_000 });
        await page.waitForFunction(() => /Open the training/.test(document.querySelector('[data-action="central-calendar-plan-training"]')?.textContent || ""), null, { timeout: 20_000 });
        assert.equal(await overflow(page, width), 0, "no horizontal page scroll on the calendar");
        await shot(page, `k3-04-back-${width}`);

        // Open the training: the published plan (case a, one athlete at a time), already linked; Save and link again
        // says linked (the slot is already in the event), never "not on the calendar".
        await open.click();
        const sheet = page.locator(".k3-sheet");
        await sheet.waitFor({ timeout: 20_000 });
        assert.match(await sheet.textContent(), /12 athletes already have this week's plan\. Changes go to the athlete on screen only\./);
        await sheet.locator('[data-k3="open-plan"]').click();
        await page.locator(".k3-band").waitFor({ timeout: 20_000 });
        assert.equal(await page.locator('.builder-block.is-k3-day [data-action="builder-k3-toggle-session"].is-in').count(), 1, "the linked session is in the event");
        await page.locator('[data-action="builder-k3-save-link"]').click();
        await page.waitForSelector(".k3-outcome:not(.is-busy)", { timeout: 30_000 });
        const again = page.locator(".k3-outcome");
        assert.match(await again.getAttribute("class"), /is-ok/, await again.textContent());
        assert.match(await again.textContent(), /Saved\. 1 session for \d+ athletes? is in Team training/);
        const after = await call(world, "team_coach", "GET", `/api/calendar/events/${event.id}`);
        assert.equal((after.body.event.sessionLinks || []).filter((l) => l.state !== "orphaned").length, 12, "no second link");
        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
      }
    } finally {
      await world.stop();
    }
  });
}
