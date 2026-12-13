import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import pg from "pg";
import webPush from "web-push";
import { deliverOne, validProgramPushEndpoint } from "../src/programPush.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { startServer } from "./support/permission-roles-world.mjs";

test("program push is queued for active recipient devices only and sent with a minimal payload", async () => {
  const db = await createPagesDatabase({ through: "202701151150", label: "program_push" });
  const pool = new pg.Pool({ connectionString: db.url });
  const savedDatabaseUrl = process.env.DATABASE_URL;
  let server;
  try {
    const { rows: apiRoles } = await db.client.query(`select rolname from pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'push_default_group')`);
    for (const { rolname } of apiRoles) {
      await db.client.query(`alter default privileges grant usage on schemas to "${rolname}"`);
      await db.client.query(`alter default privileges grant select, insert, update, delete on tables to "${rolname}"`);
      await db.client.query(`alter default privileges grant execute on functions to "${rolname}"`);
    }
    await db.applyThrough("202701151200");
    const user = randomUUID();
    const other = randomUUID();
    await db.client.query(`insert into public.users (id, email, password_hash, full_name, first_name, last_name, role_hint, is_active)
      values ($1, 'push-one@test.local', 'unused', 'Push One', 'Push', 'One', 'athlete', true),
             ($2, 'push-two@test.local', 'unused', 'Push Two', 'Push', 'Two', 'athlete', true)`, [user, other]);
    const { rows: roleAccess } = await db.client.query(`select rolname,
      has_schema_privilege(rolname, 'program_push_private', 'usage,create')
      or has_function_privilege(rolname, 'program_push_private.enqueue_program_push()', 'execute')
      or has_table_privilege(rolname, 'program_push_private.program_push_devices', 'select,insert,update,delete,truncate,references,trigger')
      or has_table_privilege(rolname, 'program_push_private.program_push_jobs', 'select,insert,update,delete,truncate,references,trigger') as can_access
      from pg_roles where rolname in ('anon', 'authenticated', 'service_role', 'push_inherited_api')`);
    assert.deepEqual(roleAccess.filter((role) => role.can_access), []);
    await db.client.query(`insert into public.auth_sessions (user_id, token_hash, expires_at)
      values ($1, 'active', now() + interval '1 hour'), ($1, 'expired', now() - interval '1 hour'),
             ($2, 'other', now() + interval '1 hour')`, [user, other]);
    const endpoint = "https://fcm.googleapis.com/fcm/send/test";
    for (const [suffix, session] of [["", "active"], ["-expired", "expired"], ["-other", "other"]]) {
      await db.client.query("insert into program_push_private.program_push_devices values ($1, $2, 'unused', 'unused')", [endpoint + suffix, session]);
    }
    const insert = async (type, entity = "plan") => (await db.client.query(`
      insert into public.app_notifications (recipient_user_id, type, title, body, entity_type)
      values ($1, $2, 'Private title', 'Private body', $3) returning id`, [user, type, entity])).rows[0].id;
    const message = await insert("scoped_message_received");
    const unrelated = await insert("weekly_plan_assigned", "unrelated");
    const id = await insert("weekly_plan_training_added");
    server = await startServer(db.url);
    const cookie = await server.cookieFor(user);
    const otherCookie = await server.cookieFor(other);
    const root = "/api/notifications/program-push";
    assert.deepEqual((await server.api(cookie, root)).body, { publicKey: null, enabled: false });
    assert.equal((await server.api(cookie, root + "/" + id)).status, 200);
    assert.equal((await server.api(cookie, root + "/" + id, { method: "HEAD" })).status, 404);
    assert.equal((await server.api(otherCookie, root + "/" + id, { method: "HEAD" })).status, 404);
    assert.equal((await server.api(null, root + "/" + id, { method: "HEAD" })).status, 401);
    assert.deepEqual((await db.client.query("select endpoint, notification_id from program_push_private.program_push_jobs")).rows,
      [{ endpoint, notification_id: id }]);
    const sent = [];
    await deliverOne(pool, {}, async (device, payload) => {
      sent.push([device.endpoint, JSON.parse(payload)]);
    });
    assert.deepEqual(sent, [[endpoint, { id, type: "weekly_plan_training_added" }]]);
    assert.equal(await deliverOne(pool, {}, () => assert.fail("duplicate delivery")), false);
    for (const ineligibleId of [message, unrelated]) {
      await db.client.query("insert into program_push_private.program_push_jobs (notification_id, endpoint) values ($1, $2)",
        [ineligibleId, endpoint]);
    }
    const unexpected = [];
    const recordUnexpected = async (_device, payload) => { unexpected.push(payload); };
    assert.equal(await deliverOne(pool, {}, recordUnexpected), true);
    assert.equal(await deliverOne(pool, {}, recordUnexpected), true);
    assert.deepEqual(unexpected, []);
    assert.equal((await db.client.query("select 1 from program_push_private.program_push_jobs")).rowCount, 0);
    assert.equal(await deliverOne(pool, {}, () => assert.fail("ineligible notification retained")), false);
    await insert("assigned_program_block_added");
    await deliverOne(pool, {}, () => { throw Object.assign(new Error("gone"), { statusCode: 410 }); });
    assert.equal((await db.client.query("select 1 from program_push_private.program_push_devices where endpoint = $1", [endpoint])).rowCount, 0);
    assert.equal(await deliverOne(pool, {}, () => assert.fail("expired subscription retained")), false);
    const vapid = webPush.generateVAPIDKeys();
    process.env.OPTIMOVE_PROGRAM_PUSH = "true";
    process.env.OPTIMOVE_VAPID_PUBLIC_KEY = vapid.publicKey;
    process.env.OPTIMOVE_VAPID_PRIVATE_KEY = vapid.privateKey;
    process.env.OPTIMOVE_VAPID_SUBJECT = "mailto:push-test@example.com";
    const binding = { enabled: true, endpoint, keys: { p256dh: vapid.publicKey, auth: "A".repeat(22) } };
    assert.equal((await server.api(cookie, root, { method: "PUT", body: binding })).status, 200);
    assert.equal((await server.api(otherCookie, root, { method: "PUT", body: binding })).status, 409);
    assert.deepEqual((await server.api(cookie, root)).body, { publicKey: vapid.publicKey, enabled: true });
    assert.equal((await server.api(cookie, root + "/" + id, { method: "HEAD" })).status, 200);
    assert.equal((await server.api(otherCookie, root + "/" + id, { method: "HEAD" })).status, 404);
    assert.equal((await server.api(cookie, root, { method: "PUT", body: { endpoint, enabled: false } })).status, 200);
    assert.equal((await server.api(cookie, root + "/" + id, { method: "HEAD" })).status, 404);
    assert.equal((await server.api(cookie, root + "/" + id)).status, 200);
    assert.equal((await server.api(cookie, root, { method: "PUT", body: binding })).status, 200);

    // All checks above run against the original push schema. The current
    // Builder requires its later weekly-session tables. Verify the same
    // notification again with the calendar extension installed.
    await db.applyThrough("202701151249");
    assert.equal((await server.api(cookie, root + "/" + id)).status, 200);
    await db.client.query(`insert into public.user_global_roles (user_id, role, is_active)
      values ($1, 'independent_coach', true)`, [other]);
    const { rows: [athlete] } = await db.client.query(`insert into public.athletes
      (user_id, athlete_id, source_external_id, first_name, last_name, full_name, display_name, is_active)
      values ($1, 'pushfixture01', 'pushfixture01', 'Push', 'One', 'Push One', 'Push One', true) returning id`, [user]);
    await db.client.query(`insert into public.user_athletes (user_id, athlete_id, relationship_type, is_active)
      values ($1, $2, 'coach', true)`, [other, athlete.id]);
    const post = (path, body = {}) => server.api(otherCookie, "/api/builder" + path, { method: "POST", body });
    const created = await post("/plans", { planType: "program", name: "Push regression", athleteIds: ["pushfixture01"] });
    assert.equal(created.status, 201, created.text);
    const livePlan = created.body.plan.id;
    await db.client.query(`insert into plans.plan_days (plan_id, block_index, block_order, block_name, block_type)
      values ($1, 1, 1, 'Original block', 'session')`, [livePlan]);
    assert.equal((await post(`/plans/${livePlan}/submit`)).status, 200);
    const draft = await post(`/plans/${livePlan}/edit`);
    assert.equal(draft.status, 200, draft.text);
    const draftId = draft.body.plan.id;
    assert.equal((await post(`/plans/${draftId}/blocks`, { name: "Replacement block" })).status, 201);
    await db.client.query("delete from plans.plan_days where plan_id = $1 and block_name = 'Original block'", [draftId]);
    const blockNotices = () => db.client.query(`select id from public.app_notifications
      where recipient_user_id = $1 and entity_id = $2 and type = 'assigned_program_block_added'`, [user, livePlan]);
    assert.equal((await blockNotices()).rowCount, 0);
    const published = await post(`/plans/${draftId}/submit`);
    assert.equal(published.status, 200, published.text);
    assert.equal((await blockNotices()).rowCount, 1);

    const weekly = await post("/plans", { planType: "weekly", weekStart: "2027-02-08", athleteIds: ["pushfixture01"] });
    assert.equal(weekly.status, 201, weekly.text);
    const weeklyPlan = weekly.body.plan.id;
    const firstDay = async (planId) => (await db.client.query(
      "select id from plans.plan_days where plan_id = $1 order by day_order limit 1", [planId])).rows[0].id;
    const initialSession = await db.client.query(
      "insert into plans.plan_sessions (plan_day_id, session_order, name) values ($1, 1, 'Initial training') returning id",
      [await firstDay(weeklyPlan)]);
    await db.client.query(`insert into plans.plan_nodes (plan_session_id, node_type, name, node_order)
      values ($1, 'section', 'Initial section', 1)`, [initialSession.rows[0].id]);
    assert.equal((await post(`/plans/${weeklyPlan}/submit`)).status, 200);
    const weeklyEdit = await post(`/plans/${weeklyPlan}/edit`);
    assert.equal(weeklyEdit.status, 200, weeklyEdit.text);
    const weeklyDraft = weeklyEdit.body.plan.id;
    const addSession = await post(`/blocks/${await firstDay(weeklyDraft)}/sessions`, { name: "Additional training" });
    assert.equal(addSession.status, 201, addSession.text);
    const newTraining = () => db.client.query(`select id, metadata from public.app_notifications
      where recipient_user_id = $1 and entity_id = $2 and type = 'weekly_plan_training_added'`, [user, weeklyPlan]);
    assert.equal((await newTraining()).rowCount, 0);
    const savedWeek = await post(`/plans/${weeklyDraft}/submit`);
    assert.equal(savedWeek.status, 200, savedWeek.text);
    const trainingNotices = await newTraining();
    assert.equal(trainingNotices.rowCount, 1);
    assert.equal(trainingNotices.rows[0].metadata.weekStart, "2027-02-08");
    assert.equal((await server.api(cookie, "/api/auth/logout", { method: "POST" })).status, 200);
    assert.equal((await db.client.query("select 1 from program_push_private.program_push_devices where endpoint = $1", [endpoint])).rowCount, 0);
    assert.equal((await server.api(cookie, root + "/" + id, { method: "HEAD" })).status, 401);
  } finally {
    await server?.stop();
    process.env.DATABASE_URL = savedDatabaseUrl;
    await pool.end();
    await db.drop();
  }
});

test("the push transport only accepts secure endpoints at supported providers", () => {
  assert.equal(validProgramPushEndpoint("https://web.push.apple.com/opaque"), true);
  for (const endpoint of [
    "http://fcm.googleapis.com/token", "https://fcm.googleapis.com.internal/token",
    "https://fcm.googleapis.com@127.0.0.1/token", "https://fcm.googleapis.com:8443/token",
    "https://updates.push.services.mozilla.com/token?redirect=1",
  ]) assert.equal(validProgramPushEndpoint(endpoint), false);
});
