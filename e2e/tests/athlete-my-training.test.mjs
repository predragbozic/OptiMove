// The athlete has GPS data throughout. Only an active report assignment may
// expose Training Load on Home, in the sidebar or in the phone's More sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { prepareImports } from "../lib/imports-setup.mjs";
import { launch, navTo } from "../lib/browser.mjs";
import { GAME_LOAD_ZONES } from "../../frontend/fixed-reference-zones.js";

const reports = "/api/training-load/athlete-reports/self";
const nav = '.sidebar [data-athlete-tab="athlete-training-report"]';
const shot = async (page, name) => {
  if (process.env.E2E_SHOT_DIR) await page.screenshot({ path: process.env.E2E_SHOT_DIR + "/" + name + ".png" });
};

async function seedReport(db, world, withClub) {
  await db.query("begin");
  try {
    const actor = world.accounts.find(a => a.role === "club_admin").id;
    const positionId = (await db.query("select id from public.sport_positions where owner_scope='system' and archived_at is null order by sort_order limit 1")).rows[0].id;
    await db.query("select set_config('optimove.position_actor',$1||':'||pg_current_xact_id()::text,true)", [actor]);
    await db.query(`insert into public.athlete_positions (athlete_id,club_id,position_id,set_by_user_id,basis,request_key,request_hash)
      values ($1,$2,$3,$4,'club_admin',gen_random_uuid(),repeat('a',64))`, [world.ids.athleteIds[0],world.ids.clubA,positionId,actor]);
    const { rows: columns } = await db.query(`select distinct d.id as "definitionId", v.unit
      from training_load.metric_values m join training_load.metric_definitions d on d.id=m.metric_definition_id
      join training_load.metric_definition_versions v on v.id=d.current_version_id
      where d.owner_scope='system' and m.value_numeric is not null order by d.id limit 32`);
    const fixedThresholds = Object.fromEntries(columns.map(({definitionId}) => [definitionId, {
      sharedZones: GAME_LOAD_ZONES, targets: [
        { name: "game_reference", when: {}, baseline: 300 },
        { name: "game_reference", when: {positionId}, baseline: 20 },
      ],
    }]));
    await db.query("select set_config('optimove.reference_assignment_writer',txid_current()::text,true)");
    const { rows } = await db.query(`insert into training_load.dashboard_reference_system_templates
      (name,structure,source_system,catalog_version) values ('Example reference',$1::jsonb,'gpexe',1) returning id`,
      [JSON.stringify({columns,fixedThresholds})]);
    // The fake provider creates new system variables, outside the four keys
    // exposed by legacy reports. Publish a widget as in the live team report.
    const daily = { id: "week", kind: "daily", page: "overview", width: 12, height: 420, title: "Last 7 days",
      metricIds: null, labels: {}, summaries: [], comparison: "reference", radarStyles: {},
      tablePresentation: { names: true, units: true, icons: true, info: true, zones: true, freezeColumns: 1, freezeHeader: true, widgetHidden: false } };
    const matches = { ...daily, id: "matches", kind: "matches", page: "matches", title: "Matches" };
    await db.query(`insert into training_load.athlete_report_system_template
      (draft_reference_id,published_reference_id,updated_by,draft_widgets,published_widgets) values ($1,$1,$2,$3::jsonb,$3::jsonb)`,
      [rows[0].id, world.accounts.find(a => a.role === "platform_admin").id, JSON.stringify([daily,matches])]);
    await db.query(`insert into training_load.athlete_report_assignments(team_id,system_reference_id,updated_by)
      values ($1,$2,$3)`, [world.ids.teamA, rows[0].id, world.accounts.find(a => a.role === "platform_admin").id]);
    if (withClub) {
      const clubWidgets = JSON.stringify([{...daily,title:"Club week"}]);
      await db.query(`with layout as (
          insert into training_load.athlete_report_layouts(club_id,name,reference_id,widgets,revision,
            published_name,published_reference_id,published_widgets,published_revision,updated_by)
          select club_id,'Match review',$2,$3,1,'Match review',$2,$3,1,$4 from public.teams where id=$1
          returning id
        )
        insert into training_load.athlete_layout_assignments(dashboard_id,team_id,system_reference_id,updated_by)
          select id,$1,$2,$4 from layout`,[world.ids.teamA,rows[0].id,clubWidgets,actor]);
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

test("GPS alone never opens My training. Training Load follows the team assignment and individual exclusion", () => exerciseGps(false));
test("Previous week opens the dated report, compares both tables and returns to the selected day", () => exerciseGps(true));

async function exerciseGps(previousWeek) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Sarajevo" }).format(new Date());
  const daysBack = previousWeek ? new Date(today).getUTCDay() || 7 : 0;
  const day = new Date(Date.parse(today) - daysBack * 86400000).toISOString().slice(0,10);
  const world = await startWorld({ fakeSource: { visibleTeams: ["7001"], sessions: "athlete-gps-" + day } });
  const db = new pg.Client({ connectionString: world.databaseUrl });
  let browser;
  try {
    await db.connect();
    browser = await launch();
    const setup = await prepareImports(world, { from: day, to: day });
    const candidate = setup.candidates.find(x => String(x.gpexeTeamSessionId) === "9101");
    const path = "/api/training-load/gpexe/teams/" + setup.teamId + "/candidates/" + candidate.id;
    const preview = await setup.call("platform_admin", "POST", path + "/preview", { activityTypeKey: "match" });
    assert.equal(preview.status, 200);
    const { previewHash, subsetHash } = preview.body.subset;
    const approved = await setup.call("platform_admin", "POST", path + "/approve", { previewHash, subsetHash, activityTypeKey: "match", acceptChanges: false });
    assert.equal(approved.status, 200, approved.body.error);
    const athlete = world.accounts.find(a => a.role === "athlete");
    for (const width of [390, 1280, 360, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 800 }, timezoneId: "Europe/Sarajevo", isMobile: width < 800, hasTouch: width < 800 });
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
        const gpsDay = page.locator(`.athlete-home-day[data-date="${day}"]`).filter({ has: page.locator(".athlete-gps-mark") });
        const gpsOnDay = async () => {
          const url = world.baseUrl + reports + "/gps?" + new URLSearchParams({ from: day, to: day, today });
          const response = await context.request.get(url);
          assert.equal(response.status(), 200);
          const { activities } = await response.json();
          assert.equal(activities.length, 1);
          assert.equal(activities[0].day, day);
          assert.equal(activities[0].activityTypeKey, "match");
          return activities[0];
        };
        const visit = async () => {
          requests.length = 0;
          const read = page.waitForResponse(r => r.url().endsWith(reports));
          await page.goto(world.baseUrl + "/athlete");
          await page.locator(".athlete-home-quick-actions").waitFor();
          const answer = await read;
          assert.equal(answer.status(), 200);
          assert.equal(requests.length, 1, "one shared check per Home load");
          assert.equal(await page.locator('.my-training-home,[data-athlete-tab="my-training"]').count(), 0);
          if (previousWeek) await page.locator('.athlete-home-week [aria-label="Previous week"]').click();
          return (await answer.json()).reports.length;
        };
        if (width === 390) {
          const gps = await context.request.get(world.baseUrl + "/api/training-activity/self");
          assert.deepEqual(await gps.json(), { hasRecordedSessions: true });
          assert.equal(await visit(), 0);
          assert.equal((await gpsOnDay()).reportId, null);
          await gpsDay.waitFor({ timeout: 5000 });
          assert.equal(await entry.count(), 0);
          assert.equal(await page.locator(nav).getAttribute("hidden") !== null, true);
          await seedReport(db, world, previousWeek);
        }
        assert.equal(await visit(), previousWeek?2:1);
        await gpsDay.waitFor({ timeout: 5000 });
        await page.waitForFunction(() => {
          const entries = document.querySelectorAll(".athlete-report-entry");
          return entries.length === 1 && entries[0].getBoundingClientRect().height >= 44;
        }, null, { timeout: 5000 });
        await entry.waitFor();
        assert.equal(await entry.count(), 1);
        assert.equal((await entry.innerText()).includes("Training Load"), true);
        assert.equal(await page.locator(nav).getAttribute("hidden"), null);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        await entry.scrollIntoViewIfNeeded();
        await shot(page, "training-load-home-" + width);
        const recording = await gpsOnDay();
        assert.ok(recording.reportId);
        const openRecording = async (target, back) => {
          await target.waitFor({ timeout: 6000 });
          const report = page.waitForResponse(r => new URL(r.url()).pathname === reports + "/" + recording.reportId, { timeout: 8000 });
          const started = performance.now();
          if (width < 800) await target.tap(); else await target.click();
          const response = await report;
          const params = new URL(response.url()).searchParams;
          assert.equal(params.get("today"), today);
          assert.equal(params.get("day"), day);
          assert.equal(params.get("activityId"), recording.activityId);
          assert.equal(response.status(), 200);
          const data = await response.json();
          assert.equal(data.selectedActivityId, recording.activityId);
          const [recorded] = data.daily;
          assert.equal(recorded.date, day);
          assert.equal(data.daily.length, 7);
          assert.equal(recorded.id, recording.activityId);
          assert.ok(Object.values(recorded.metrics).some(cell => Number.isFinite(cell?.value)), "GPS report contains a measured value");
          await page.getByText("Reference · Example reference").waitFor({ timeout: 8000 });
          console.log("GPS to report", day, width, back, Math.round(performance.now() - started), "ms");
          const checkReference = async (kind, row) => {
            const compared = Object.values(row.metrics).filter(cell => cell.comparison?.zone);
            assert.ok(compared.length > 0 && compared.every(cell => cell.comparison.byPosition && cell.comparison.baseline === 20));
            const table = page.locator(".ar-report-body");
            await table.locator(".athlete-report-zone-value[data-tone]").first().waitFor({ timeout: 4000 });
            assert.equal(await table.locator(".athlete-report-zone-value[data-tone]").count(), compared.length);
            await table.locator(".tl-table-legend summary").first().click();
            assert.match(await table.locator(".tl-table-history-summary").innerText(), /Game reference by position/);
            if (back === "Back to calendar") await shot(page, "reference-" + kind + "-" + width);
            await table.locator(".tl-table-legend summary").first().click();
          };
          await checkReference("daily",recorded);
          await page.getByRole("button", { name:"Matches",exact:true }).click();
          await checkReference("matches", data.matches.find(row => row.id === recording.activityId));
          await page.getByRole("button", { name:"Overview",exact:true }).click();
          if (back === "Back to calendar") await shot(page, "gps-report-" + width);
          if (previousWeek) {
            const picker=page.locator(".athlete-report-actions select");
            assert.ok((await picker.boundingBox()).height>=44);
            const options=await picker.locator('option').allTextContents();
            assert.match(options[0],/My Training Load .*System/);
            assert.match(options[1],/Match review .*Club/);
            for(const index of [1,0]){
              const detail=page.waitForResponse(r=>new URL(r.url()).pathname.startsWith(reports+"/")&&r.url().includes('activityId='),{timeout:6000});
              await picker.selectOption({index});
              const response=await detail;
              assert.equal(response.status(),200);
              const switched=await response.json();
              assert.equal(switched.day,day);
              assert.equal(switched.selectedActivityId,recording.activityId);
              assert.equal(switched.name,index?'Match review':'My Training Load');
              await page.locator('.ar-report-body').getByText(index?'Club week':'Last 7 days',{exact:true}).first().waitFor({timeout:5000});
              assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
              if(index&&back==='Back to Home')await shot(page,'switched-'+width);
            }
            const refresh = page.waitForResponse(r => {
              const url = new URL(r.url());
              return url.pathname === reports + "/" + recording.reportId && url.searchParams.get("day") === today;
            }, { timeout: 8000 });
            await page.locator(".athlete-report-actions").getByRole("button", {name:"Today",exact:true}).click();
            const restored = await refresh;
            assert.equal(restored.status(), 200);
            assert.equal(new URL(restored.url()).searchParams.has("activityId"), false);
            assert.equal((await restored.json()).daily[0].date, today);
          }
          await page.getByRole("button", { name: back }).click();
        };
        await openRecording(gpsDay, "Back to Home");
        await entry.waitFor();
        if (previousWeek) {
          await gpsDay.waitFor({ timeout: 6000 });
          assert.equal(await gpsDay.getAttribute("aria-pressed"), "true");
          await page.locator('[data-action="athlete-home-week-today"]').click();
          await page.locator(`.athlete-home-day[data-date="${today}"]`).waitFor({ timeout: 6000 });
        }
        await navTo(page, '.sidebar [data-athlete-tab="athlete-calendar"]');
        if (previousWeek) await page.getByRole("button", {name:"Previous week",exact:true}).click();
        const picked = page.locator(`.ac-strip-day[data-date="${day}"]`);
        await picked.waitFor();
        if (await picked.getAttribute("aria-pressed") !== "true") await picked.click();
        assert.equal(await picked.getAttribute("aria-pressed"), "true");
        const openGps = page.locator('[data-ac-action="open-gps"]');
        await openGps.waitFor({ timeout: 6000 });
        if (width === 390) {
          // Returning while offline must not reopen cached measurements.
          await page.route("**/api/auth/me", route => route.abort("internetdisconnected"), { times: 1 });
          await page.evaluate(() => {
            window.dispatchEvent(new Event("pagehide"));
            window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
          });
          const retry = page.locator("[data-gps-notice] button");
          await retry.waitFor({ timeout: 5000 });
          assert.equal(await retry.textContent(), "Retry");
          assert.equal(await openGps.count(), 0);
          // The GPS response may restore the link on the old week markup
          // before the independent Calendar refresh replaces it.
          const calendarRead = page.waitForResponse(r => new URL(r.url()).pathname === "/api/calendar", { timeout: 6000 });
          await retry.tap();
          const calendar = await calendarRead;
          assert.equal(calendar.status(), 200);
          assert.equal(await calendar.finished(), null);
          await openGps.waitFor({ timeout: 6000 });
          assert.equal(await retry.count(), 0);
        }
        await openGps.evaluate(button => button.scrollIntoView({ block: "center", behavior: "instant" }));
        assert.equal(await openGps.count(), 1);
        assert.equal(await openGps.isVisible(), true);
        assert.equal(await page.locator(".athlete-day-legend .is-gps").count(), 1);
        assert.equal(await page.locator(".athlete-day-legend .is-match").count(), 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        await shot(page, "gps-calendar-" + width);
        await openRecording(openGps, "Back to calendar");
        await openGps.waitFor({ timeout: 6000 });
        if (width === 1280) {
          const mini = page.locator('.ap-mini[data-action="athlete-calendar-recording"]');
          await openRecording(mini, "Back to calendar");
          await openGps.waitFor({ timeout: 6000 });
          assert.equal(await picked.getAttribute("aria-pressed"), "true");
        }
        await visit();
        await entry.waitFor();
        if (width < 800) await entry.tap(); else await entry.click();
        await page.getByText("Reference · Example reference").waitFor({ timeout: 12000 });
        assert.equal(await page.locator("#screenTitle").innerText(), "Training Load");
        assert.equal(await page.getByText("My training", { exact: true }).count(), 0);
        if (width === 390) {
          const reference = page.getByText("Reference · Example reference");
          await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
          assert.equal(await reference.count(), 0);
          const resume = page.waitForResponse(r => r.url().endsWith(reports), { timeout: 6000 });
          await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
          await resume;
          await reference.waitFor({ timeout: 6000 });
        }
        await page.getByRole("button", { name: "Back to Home" }).click();
        await entry.waitFor();
        await navTo(page, nav);
        await page.getByText("Reference · Example reference").waitFor({ timeout: 12000 });
        if (width === 320) {
          const refresh = page.waitForResponse(r => r.url().endsWith(reports));
          await page.getByRole("button", { name: "Back to Home" }).click();
          await refresh;
          await entry.waitFor();
          if(previousWeek)await db.query('delete from training_load.athlete_layout_assignments where team_id=$1',[world.ids.teamA]);
          await db.query(`insert into training_load.athlete_report_assignments(team_id,athlete_id,excluded,updated_by)
            values ($1,$2,true,$3)`, [world.ids.teamA, world.ids.athleteIds[0], world.accounts.find(a => a.role === "platform_admin").id]);
          // A Home tab may still be open when the coach withdraws access.
          await entry.tap();
          await page.getByText("No training load report has been assigned to you.").waitFor({ timeout: 10000 });
          await page.locator(nav + "[hidden]").waitFor({ state: "attached" });
          assert.equal(await visit(), 0);
          assert.equal((await gpsOnDay()).reportId, null);
          await gpsDay.waitFor({ timeout: 5000 });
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
}
