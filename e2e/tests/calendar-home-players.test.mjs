import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import pg from "pg";
import { startWorld } from "../lib/world.mjs";
import { launch, openAs } from "../lib/browser.mjs";

test("Home Players shows photographs and falls back to initials for a missing or broken image", async (t) => {
  const world = await startWorld();
  t.after(() => world.stop());
  const client = new pg.Client({ connectionString: world.databaseUrl });
  await client.connect();
  const { teamA, clubA, athleteIds } = world.ids;
  const coach = world.accounts.find(a => a.role === "team_coach").id;
  const browser = await launch();
  t.after(() => browser.close());
  const getId = async (sql, params) => (await client.query(sql, params)).rows[0].id;
  const browserDay = await browser.newPage();
  const date = await browserDay.evaluate(() => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset()*60_000).toISOString().slice(0,10);
  });
  await browserDay.close();
  try {
    assert.equal(await getId("select current_database() as id"), world.databaseName);
    for (const [i, player] of athleteIds.slice(0,3).entries()) {
      const plan = await getId(`insert into plans.plans (plan_type,created_by_user_id,athlete_id,name,status,week_start,is_active,is_edit_draft)
        values ('weekly',$1,$2,'Team plan','active',date_trunc('week',$3::date)::date,true,false) returning id`,[coach,player,date]);
      await client.query("insert into training_load.plan_workspace_ownership (plan_id,owner_scope,owner_team_id) values ($1,'team',$2)",[plan,teamA]);
      const day = await getId("insert into plans.plan_days (plan_id,date,day_order) values ($1,$2,1) returning id",[plan,date]);
      for (const [phase,name] of [["B","Warm up"],["T","Team training"],["A","Cool down"]]) {
        await client.query(`insert into plans.plan_sessions (plan_day_id,name,am_pm,bta,session_order,logical_session_id,rpe_enabled,training_load_enabled)
          values ($1,$2,'AM',$3,1,$4,false,true)`,[day,name,phase,randomUUID()]);
      }
      if (i !== 2) await client.query("update public.athletes set image_url=$1 where id=$2",
        [i ? "/not-an-avatar.png" : "/icons/icon-192.png",player]);
    }
  } finally {
    await client.end();
  }
  for (const width of [1280,390]) {
    const { page, context, pageErrors } = await openAs(browser,world,"platform_admin",width);
    try {
      page.setDefaultTimeout(12000);
      const home = page.getByRole("region",{ name:"Team calendar" });
      await home.getByLabel("Club",{exact:true}).selectOption(clubA);
      await home.getByLabel("Team",{exact:true}).selectOption(teamA);
      await home.getByRole("button",{name:"Players",exact:true}).click();
      await home.locator(".home-calendar-player").nth(2).waitFor();
      const image = home.locator(".home-calendar-player img.coach-home-avatar").first();
      await image.evaluate(img => { img.scrollIntoView({block:"center"}); return img.decode(); });
      await home.locator(".home-calendar-player .coach-home-avatar-fallback").nth(1).waitFor();
      assert.equal(await home.locator(".home-calendar-player").count(),3);
      assert.equal(await image.evaluate(img => img.naturalWidth > 0),true);
      if (process.env.CALENDAR_TEST_PROOF) await home.screenshot({path:join(process.env.CALENDAR_TEST_PROOF,"home-players-"+width+".png")});
      assert.deepEqual(pageErrors,[]);
    } finally { await context.close(); }
  }
});
