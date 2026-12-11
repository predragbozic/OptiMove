import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { request } from "playwright";
import { startWorld } from "../lib/world.mjs";

test("a private club template follows its recorded club across catalogue, preview and Builder", async () => {
  const world = await startWorld();
  const db = new pg.Client({ connectionString: world.databaseUrl });
  await db.connect();
  const author = world.accounts.find(account => account.role === "club_admin");
  const platform = world.accounts.find(account => account.role === "platform_admin");
  const client = account => request.newContext({
    baseURL: world.baseUrl,
    extraHTTPHeaders: { cookie: `optimove_session=${account.sessionToken}`, origin: world.baseUrl },
  });
  const api = await client(author);
  const platformApi = await client(platform);
  try {
    await db.query(
      `insert into public.user_club_roles(user_id,club_id,role,is_active) values ($1,$2,'club_admin',true)`,
      [author.id, world.ids.clubB],
    );
    await db.query(`insert into public.user_global_roles(user_id,role,is_active) values ($1,'independent_coach',true)`, [author.id]);
    await db.query("update public.athletes set user_id=$1 where id=$2", [author.id, world.ids.athleteIds[1]]);
    const creation = await api.post("/api/builder/plans", { data: { planType: "program", name: "Club-only template" } });
    assert.equal(creation.status(), 201, await creation.text());
    const { plan: { id } } = await creation.json();
    const owner = (await db.query("select owner_scope,owner_club_id from training_load.plan_workspace_ownership where plan_id=$1", [id])).rows[0];
    assert.deepEqual(owner, { owner_scope: "club", owner_club_id: world.ids.clubA });
    await db.query("update plans.plans set library_category='Club-only category' where id=$1", [id]);
    const { rows: [profile] } = await db.query(
      "insert into public.coach_profiles(user_id,visibility) values ($1,'public') returning id", [author.id],
    );
    const publicTemplate = (await db.query(
      `insert into plans.plans(created_by_user_id,plan_type,is_template,name,status,source_type,visibility,library_scope)
       values ($1,'program',true,'Public template','active','builder','public','optimove') returning id`, [author.id],
    )).rows[0].id;

    const check = async (context, visible, label) => {
      const list = await context.get("/api/templates?scope=all");
      assert.equal(list.status(), 200);
      const { templates } = await list.json();
      assert.equal(templates.some(row => row.plan_id === id), visible, label);
      assert.ok(templates.some(row => row.plan_id === publicTemplate), "public library remains available");
      const options = await context.get("/api/templates/options");
      assert.equal(options.status(), 200);
      assert.equal((await options.json()).categories.includes("Club-only category"), visible);
      const preview = await context.get(`/api/plans/${id}/program`);
      assert.equal(preview.status(), visible ? 200 : 403, label);
      const builder = await context.get(`/api/builder/plans/${id}`);
      assert.equal(builder.status(), visible ? 200 : 404, label);
      const tags = await context.get(`/api/templates/${id}/tags`);
      assert.equal(tags.status(), visible ? 200 : 404, label);
      const coach = await context.get(`/api/coaches/${profile.id}`);
      assert.equal(coach.status(), 200);
      assert.equal((await coach.json()).programs.some(row => row.plan_id === id), visible);
    };
    await check(api, true, "author in owning club");
    for (const [type, scopeId] of [["private_coach", null], ["club", world.ids.clubB]]) {
      const selected = await api.put("/api/auth/workspace", { data: { type, scopeId } });
      assert.equal(selected.status(), 200, await selected.text());
      await check(api, false, type);
      const drafts = await api.get("/api/builder/drafts");
      assert.ok(!(await drafts.json()).drafts.some(draft => draft.openPlanId === id));
      const use = await api.post(`/api/templates/${id}/use`);
      assert.equal(use.status(), 404);
    }
    await check(platformApi, false, "platform normal catalogue");
    const athlete = await api.put("/api/auth/workspace", { data: { type: "athlete" } });
    assert.equal(athlete.status(), 200, await athlete.text());
    const athleteList = await api.get("/api/templates?scope=my_programs");
    assert.equal(athleteList.status(), 200);
    const athletePrograms = await athleteList.json();
    assert.ok(!athletePrograms.templates.some(row => row.plan_id === id), "the same account in athlete mode uses athlete access");
    assert.ok(!athletePrograms.allowedScopes.includes("optimove"));
  } finally {
    await Promise.all([api.dispose(), platformApi.dispose(), db.end()]);
    await world.stop();
  }
});
