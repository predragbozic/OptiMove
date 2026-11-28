import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { buildDatabase, fixtures } from "./support/permission-roles-world.mjs";

const v123 = "b8d845bf6cf10ff67e156a46513f9cb8d0ea7739";
const archivedServer = process.env.OPTIMOVE_MESSAGES_SCOPED_PREVIOUS_SERVER;

test("the exact v123 server keeps the same private Messages behavior during the closed installer and rollback", {
  skip: !archivedServer && "set OPTIMOVE_MESSAGES_SCOPED_PREVIOUS_SERVER to run old server overlap",
}, async () => {
  const archive = path.resolve(archivedServer);
  const git = (...args) => execFileSync("git", ["-C", archive, ...args], { encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "HEAD"), v123);
  assert.equal(git("status", "--porcelain"), "");
  const { startServer } = await import(pathToFileURL(path.join(archive, "backend/tests/support/permission-roles-world.mjs")));
  const previousUrl = process.env.DATABASE_URL;
  const db = await buildDatabase({ label: "messages_overlap", upTo: "202612251000_messages_v123_closed_scope.sql" });
  const client = new pg.Client({ connectionString: db.url });
  let server;
  try {
    await client.connect();
    const f = fixtures(client);
    const club = await f.club("Existing Messages club");
    const team = await f.team(club, "Existing Messages team");
    const athlete = await f.user("Existing athlete");
    const coach = await f.user("Existing coach");
    await f.makeAthlete(athlete);
    await f.grantTeam(coach, team);
    const linked = await f.one("select id from public.athletes where user_id=$1", [athlete]);
    await client.query(`insert into public.user_athletes(user_id,athlete_id,relationship_type,is_active)
      values($1,$2,'coach',true)`, [coach, linked.id]);

    server = await startServer(db.url);
    const cookie = await server.cookieFor(athlete);
    const open = () => server.api(cookie, "/api/messages/direct", { method: "POST", body: { coachUserId: coach } });
    const initial = await open();
    assert.equal(initial.status, 200, initial.text);
    const thread = "/api/messages/" + initial.body.conversationId;
    const send = body => server.api(cookie, thread + "/messages", { method: "POST", body: { body } });
    assert.equal((await send("Before closed install")).status, 201);
    const before = await server.api(cookie, thread);

    const stageSql = async name => client.query(await readFile(
      new URL("../../docs/runbooks/messages-scoped-send-" + name + ".draft.sql", import.meta.url), "utf8",
    ));
    await stageSql("apply");
    await stageSql("postcheck");
    assert.deepEqual(await open(), initial);
    assert.deepEqual(await server.api(cookie, thread), before);
    assert.equal((await send("During closed install")).status, 201);
    assert.equal((await f.one("select count(*)::int n from messages_staff.deliver_next()")).n, 0);
    assert.deepEqual(await f.one(`select
      (select count(*)::int from messages_staff.scope) as scopes,
      (select count(*)::int from messages_staff.send_receipt) as receipts,
      (select count(*)::int from messages_staff.send_delivery) as deliveries,
      (select first_committed_send_at from messages_staff.send_state) as first_use`),
    { scopes: 0, receipts: 0, deliveries: 0, first_use: null });

    await stageSql("rollback");
    assert.deepEqual(await open(), initial);
    const final = await server.api(cookie, thread);
    assert.deepEqual(final.body.messages.map(message => message.body), ["Before closed install", "During closed install"]);
    assert.equal((await f.one("select to_regclass('messages_staff.send_delivery') as delivery")).delivery, null);
    assert.deepEqual(await f.one(`select public.permission_word_honoured('messages.send') as messages,
      public.permission_word_honoured('sources.connect') as sources`), { messages: false, sources: true });
  } finally {
    try {
      await server?.stop();
    } finally {
      await client.end();
      await db.drop();
      process.env.DATABASE_URL = previousUrl;
    }
  }
});
