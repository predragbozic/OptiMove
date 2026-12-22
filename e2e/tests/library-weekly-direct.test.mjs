// Tests use only the number of sessions per day. All accounts and exercises are synthetic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { launch, navTo, openAs } from "../lib/browser.mjs";

const weeks = [
  [2,2,2,0,0,0,0, 2,2,2,2,0,0,0],
  [0,0,0,2,2,2,0, 2,2,2,0,0,0,2, 2,2,2,0,0,0,0],
];
const plus = (date, n) => new Date(Date.parse(date + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

test("Preseason Borac: a coach assigns saved personal weeks directly from the club, including empty days", async () => {
  const world = await startWorld();
  const db = new pg.Client({ connectionString: world.databaseUrl });
  const role = "club_admin";
  const actor = world.accounts.find(a => a.role === role);
  const browser = await launch();
  try {
    await db.connect();
    const request = async (method, path, body) => {
      const response = await fetch(world.baseUrl + "/api/" + path, {
        method, body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", Cookie: "optimove_session=" + actor.sessionToken },
      });
      const data = await response.json();
      return { status: response.status, data };
    };
    const ok = async (path, body = {}, method = "POST") => {
      const {status, data} = await request(method, path, body);
      assert.ok(status < 300, path + " " + status + " " + JSON.stringify(data));
      return data;
    };
    const setSpace = (type, scopeId) => ok("auth/workspace", { type, scopeId }, "PUT");
    await db.query("insert into public.user_global_roles(user_id,role,is_active) values ($1,'independent_coach',true) on conflict do nothing", [actor.id]);
    await setSpace("private_coach", null);
    const ids = [];
    for (const [i, counts] of weeks.entries()) {
      const draft = await ok("builder/plans", {planType:"program", templateKind:"weekly", weeks:counts.length / 7, name:"Preseason Borac var" + (i + 1)});
      ids.push(draft.plan.id);
      for (const [index, n] of counts.entries()) {
        const day = draft.blocks.find(b => b.index === index + 1);
        for (const amPm of ["AM","PM"].slice(0, n)) {
          const name = "Session " + (index + 1) + " " + amPm;
          const saved = await ok("builder/blocks/" + day.id + "/sessions", {name, amPm, bta:"T"});
          const session = saved.blocks.find(b => b.id === day.id).sessions.find(s => s.name === name);
          const tree = await ok("builder/sessions/" + session.id + "/nodes", {nodeType:"section", name:"Technique"});
          const section = tree.blocks.find(b => b.id === day.id).sessions.find(s => s.id === session.id).nodes[0];
          await ok("builder/nodes/" + section.id + "/custom-exercise", {name:"Movement " + name});
        }
      }
      await ok("builder/plans/" + draft.plan.id + "/submit", { responseMode: "summary" });
    }
    const edit = await ok("builder/plans/" + ids[1] + "/edit");
    await ok("builder/blocks/" + edit.blocks[0].id + "/sessions", {name:"Do not assign this edit", amPm:"AM", bta:"T"});
    await setSpace("club", world.ids.clubA);
    const metadata = async () => (await db.query(`select p.id,p.is_edit_draft,p.updated_at,o.owner_scope
      from plans.plans p join training_load.plan_workspace_ownership o on o.plan_id=p.id
      where p.created_by_user_id=$1 and p.plan_type='program' and p.is_template order by p.id`, [actor.id])).rows;
    const before = await metadata();
    assert.equal(before.length, 3);
    assert.ok(before.every(row => row.owner_scope === "user"));
    const athleteId = (await db.query("select athlete_id from public.athletes where id=$1",[world.ids.athleteIds[0]])).rows[0].athlete_id;
    const stale = { actorId: actor.id, type:"club", scopeId: world.ids.clubB };
    const probe = (id, libraryContext) => request("POST", "builder/plans/" + id + "/assign-weekly",
      { startDate: "2027-01-06", athleteIds: [athleteId], assignmentRequestId: randomUUID(), libraryContext });
    assert.equal((await probe(ids[0], stale)).status, 409);
    assert.equal((await probe(ids[0], {...stale, scopeId:world.ids.clubA, actorId:randomUUID()})).status, 409);
    assert.equal((await probe(edit.plan.id, {...stale, scopeId:world.ids.clubA})).status, 404);
    for (const [width, i, start] of [[1280,0,"2026-12-23"],[390,1,"2027-01-20"],[320,1,"2027-03-24"]]) {
      const {page, context, pageErrors} = await openAs(browser, world, role, width);
      try {
        page.setDefaultTimeout(9000);
        const writes = [];
        page.on("request", r => {
          const path = new URL(r.url()).pathname;
          if (path.startsWith("/api/builder/") && r.method() !== "GET") writes.push(r.method() + " " + path);
        });
        await navTo(page, 'button.sidebar-nav-button[data-library-tab="templates"]');
        await page.locator('[data-action="template-open"][data-template-id="' + ids[i] + '"]').first().click();
        const open = page.getByRole("button", { name:"Assign to athletes", exact:true });
        await open.click();
        const modal = page.locator(".builder-tw-assign-modal");
        await modal.locator("[data-tw-start-date]").waitFor();
        await page.keyboard.press("Escape");
        await open.click();
        await modal.locator("[data-tw-start-date]").fill(start);
        assert.match(await modal.locator("[data-tw-start-preview]").textContent(), /Day 1 .*Day 8 .*Empty days count/);
        await modal.locator('[data-action="builder-tw-assign-toggle"][data-athlete-id="' + athleteId + '"]').click();
        assert.equal(await modal.locator("[data-tw-start-date]").inputValue(), start);
        assert.deepEqual(writes, []);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),false);
        if (process.env.E2E_SHOTS) await page.screenshot({path: process.env.E2E_SHOTS + "/direct-" + width + ".png"});
        const done = page.waitForResponse(r => r.url().endsWith("/assign-weekly"));
        await modal.locator('[data-action="builder-tw-assign-submit"]').click();
        const response = await done;
        assert.equal(response.status(), 201, await response.text());
        await modal.getByRole("button",{name:"Done"}).click();
        await open.waitFor();
        assert.deepEqual(writes, ["POST /api/builder/plans/" + ids[i] + "/assign-weekly"]);
        assert.deepEqual(pageErrors, []);
        assert.deepEqual(await metadata(), before);
        const days = (await db.query(`select d.date::text as date, o.owner_club_id, count(s.id)::int as n,
           coalesce(array_agg(s.name order by s.name) filter (where s.id is not null),'{}') as sessions
          from plans.plans p join training_load.plan_workspace_ownership o on o.plan_id=p.id
          join plans.plan_days d on d.plan_id=p.id left join plans.plan_sessions s on s.plan_day_id=d.id
          where p.athlete_id=$1 and p.is_active and p.plan_type='weekly' and d.date >= $2::date and d.date < $2::date + $3::int
          group by d.date,o.owner_club_id order by d.date`,[world.ids.athleteIds[0],start,weeks[i].length])).rows;
        assert.deepEqual(days, weeks[i].map((n, index) => ({date:plus(start,index), owner_club_id:world.ids.clubA, n,
          sessions:["AM","PM"].slice(0,n).map(amPm => "Session " + (index+1) + " " + amPm)})));
        console.log("Verified", width, start, days.length, "days,", days.reduce((s,d) => s+d.n,0), "sessions");
      } finally { await context.close(); }
    }
    // Copy from the actual Weekly plan menu. Sunday is Day 1. The empty
    // first draft must still offer the following week with the six sessions.
    const dario = (await db.query("select athlete_id from public.athletes where full_name='Dario Example'")).rows[0].athlete_id;
    const now = new Date();
    now.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    const monday = [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
    await ok("builder/plans/" + ids[1] + "/assign-weekly", {
      athleteIds:[dario], startDate:monday, assignmentRequestId:randomUUID(),
    });
    for (const [width, start] of [[1280,"2030-01-06"],[390,"2030-02-03"]]) {
      const {page, context, pageErrors} = await openAs(browser, world, role, width);
      try {
        page.setDefaultTimeout(12000);
        await navTo(page, "#calendarToggle");
        await page.waitForSelector(".central-calendar .athlete-switcher");
        if (width >= 761) await page.getByRole("button", { name:"Show athletes", exact:true }).click();
        const fold = page.locator(".athlete-switcher-fold");
        if (width < 761 && await fold.getAttribute("aria-expanded") !== "true") await fold.click();
        await page.locator('.athlete-switcher .builder-batch-pill[aria-label="Dario Example"]').click();
        await page.locator('.cc-athlete-line [data-action="central-calendar-open-athlete"]').click();
        await page.locator('[aria-label="weekly plan actions"]').click();
        await page.locator('[data-action="builder-duplicate-plan"][data-plan-type="weekly"]').click();
        const modal = page.locator(".builder-copy-plan-modal");
        await modal.locator("[data-builder-copy-week-start]").fill(start);
        await modal.locator('[data-action="builder-select-copy-athlete"][data-athlete-id="' + athleteId + '"]').click();
        assert.match(await modal.locator("[data-copy-date-preview]").textContent(), /Sun .*Two drafts/);
        if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS + "/copy-" + width + ".png"});
        const done = page.waitForResponse(r => r.url().endsWith("/duplicate"));
        await modal.locator('[data-action="builder-confirm-duplicate-plan"]').click();
        const response = await done;
        assert.equal(response.status(), 201);
        assert.equal(response.request().postDataJSON().weekStart, start);
        const {assignments} = await response.json();
        const links = page.locator(".builder-assign-result-links button");
        await links.nth(1).waitFor();
        assert.equal(await links.first().isDisabled(), true);
        assert.match(await links.first().textContent(), /^Day 1 ·/);
        assert.match(await links.nth(1).textContent(), /^Days 2–7 ·/);
        assert.equal(await page.locator("[data-builder-block-jump]").inputValue(), "6");
        if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS + "/day1-" + width + ".png"});
        if (width === 1280) {
          const name = page.getByRole("textbox", { name:"Weekly plan name" });
          const title = "Renamed first draft";
          const first = "/api/builder/plans/" + assignments[0].planId;
          const patch = r => r.url().endsWith(first) && r.request().method() === "PATCH";
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          await page.route("**" + first, async route => {
            await gate;
            await route.fulfill({ status:503, json:{ error:"Try again" } });
          }, { times:1 });
          await name.fill(title);
          const failed = page.waitForResponse(patch);
          await links.nth(1).click();
          release();
          assert.equal((await failed).status(),503);
          await page.locator("[data-week-name-retry] button").waitFor();
          assert.equal(await name.inputValue(),title);
          assert.equal(await links.first().isDisabled(),true);
          const retry = page.waitForResponse(patch);
          await page.locator("[data-week-name-retry] button").click();
          assert.equal((await retry).status(),200);
          await page.locator("[data-week-name-retry]").waitFor({state:"detached"});
          await name.fill(title + " again");
          const box = await links.nth(1).boundingBox();
          const save = page.waitForResponse(patch);
          await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
          await page.mouse.down();
          assert.equal((await save).status(),200);
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          await page.mouse.up();
        } else await links.nth(1).click();
        await page.locator('.builder-assign-result-links [aria-current="true"][data-plan-id="' + assignments[1].planId + '"]').waitFor();
        const result = await db.query(`select d.date::text as day,count(*)::int as n from plans.plan_days d
           join plans.plan_sessions s on s.plan_day_id=d.id where d.plan_id=any($1::uuid[]) group by d.date order by d.date`,
          [assignments.map(row => row.planId)]);
        assert.deepEqual(result.rows,[3,4,5].map(n => ({day:plus(start,n), n:2})));
        if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS + "/drafts-" + width + ".png"});
        await links.first().click();
        await page.locator('.builder-assign-result-links [aria-current="true"][data-plan-id="' + assignments[0].planId + '"]').waitFor();
        // Finishing a completely empty first week may delete that empty
        // draft. Keep the link to the second one on the Weekly screen.
        await page.locator('[data-action="builder-submit-plan"]').click();
        const resume = page.locator('[data-action="weekly-continue-copy"][data-plan-id="' + assignments[1].planId + '"]');
        await resume.waitFor();
        await resume.click();
        await page.locator('[data-action="builder-submit-plan"]').waitFor();
        assert.equal(await links.count(), 0);
        assert.equal(await page.locator(".builder-block").count(), 7);
        assert.deepEqual(pageErrors, []);
        console.log("Weekly Copy verified",width,start,"and both drafts");
      } catch (error) {
        if (process.env.E2E_SHOTS) await page.screenshot({path:process.env.E2E_SHOTS + "/copy-failure-" + width + ".png"});
        throw error;
      } finally { await context.close(); }
    }
  } finally {
    await db.end();
    await browser.close();
    await world.stop();
  }
});
