import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import pg from "pg";
import { buildDatabase, fixtures, startServer } from "./support/permission-roles-world.mjs";

test("legacy Messages keeps personal writes and skips the reserved native-thread marker", async () => {
  const originalUrl = process.env.DATABASE_URL;
  // Only this pre-v123 fixture may synthesize the marker; v123's rehearsal proves the database refuses it.
  const db = await buildDatabase({
    label: "messages_bridge",
    upTo: "202612241000_training_load_v122_sources_provider_platform_basis.sql",
  });
  const client = new pg.Client({ connectionString: db.url });
  let server;
  try {
    await client.connect();
    const world = fixtures(client);
    const club = await world.club("Messages bridge");
    const team = await world.team(club, "Messages bridge team");
    const athlete = await world.user("Bridge athlete");
    const coach = await world.user("Bridge coach");
    await world.makeAthlete(athlete);
    await world.grantTeam(coach, team);
    const row = await world.one("select id from public.athletes where user_id=$1", [athlete]);
    await client.query(`insert into public.user_athletes(user_id,athlete_id,relationship_type,is_active)
      values($1,$2,'coach',true)`, [coach,row.id]);
    server = await startServer(db.url);
    const cookie = await server.cookieFor(athlete);
    const send = (path, body) => server.api(cookie, "/api/messages" + path, { method: "POST", body });
    const old = await send("/direct", { coachUserId: coach });
    assert.equal(old.status, 200, old.text);
    assert.equal((await send(`/${old.body.conversationId}/messages`, { body: "Existing personal message" })).status, 201);

    const {id: scoped} = await world.one(`insert into public.message_conversations
      (conversation_type,created_by_user_id,source_type,source_id,last_message_at)
      values('direct',$1,'staff_scoped',$2,now()+interval '1 minute') returning id`, [coach,team]);
    await client.query(`insert into public.message_participants(conversation_id,user_id,participant_role)
      values($1,$2,'owner'),($1,$3,'member')`, [scoped,coach,athlete]);
    const reopened = await send("/direct", { coachUserId: coach });
    assert.equal(reopened.status, 200, reopened.text);
    assert.equal(reopened.body.conversationId, old.body.conversationId);

    const [denied, missing, read] = await Promise.all([
      send(`/${scoped}/messages`, { body: "Use the future scoped writer" }),
      send(`/${randomUUID()}/messages`, { body: "Use the future scoped writer" }),
      server.api(cookie, `/api/messages/${scoped}`),
    ]);
    assert.equal(denied.status, 404, denied.text);
    assert.equal(denied.text, missing.text);
    assert.equal(read.status, 200, read.text);
    assert.equal(read.body.messages.length, 0);
  } finally {
    try {
      await server?.stop();
    } finally {
      await client.end().catch(() => {});
      await db.drop();
      process.env.DATABASE_URL = originalUrl;
    }
  }
});
