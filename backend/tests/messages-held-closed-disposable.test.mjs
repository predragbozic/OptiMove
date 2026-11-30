import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";
import { scopedMessagesAdmissionOpen } from "../src/scopedMessagesAudience.js";

const previous = "messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)";
const replacement = "messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)";
const delivery = "messages_staff.deliver_next()";

test("Messages closed stage retires legacy commands in place and keeps admission and delivery held", async () => {
  const db = await createPagesDatabase({ through: "202701061000", label: "messages_held_closed" });
  const { client } = db;
  const one = async (query, args) => (await client.query(query, args)).rows[0];
  const command = (signature) => one("select oid::text, md5(prosrc) as body from pg_proc where oid=to_regprocedure($1)", [signature]);
  const closed = () => one(`select a.enabled, a.epoch,
    (select pg_get_constraintdef(oid) from pg_constraint where conrelid='messages_staff.admission'::regclass
      and conname='messages_staff_admission_closed' and convalidated) as constraint_definition,
    (select count(*)::int from messages_staff.scope) as scopes,
    (select count(*)::int from messages_staff.send_receipt) as receipts,
    (select count(*)::int from messages_staff.send_delivery) as intents
    from messages_staff.admission a where a.singleton`);
  const originalFlag = process.env.MESSAGES_SCOPED_SEND_ENABLED;
  process.env.MESSAGES_SCOPED_SEND_ENABLED = "true";
  const admissionOpen = () => scopedMessagesAdmissionOpen(client.query.bind(client));
  try {
    assert.equal(await admissionOpen(), false, "The v125 database must not advertise the new command");
    const previousSend = await command(previous);
    const previousDelivery = await command(delivery);
    const before = await closed();
    assert.equal(before.enabled, false);
    assert.equal(before.epoch, "0");
    assert.ok(before.constraint_definition);
    const check = async (file) => {
      const sql = await readFile(new URL("../../docs/runbooks/messages-held-closed/" + file, import.meta.url), "utf8");
      return (await client.query(sql)).find((result) => result.command === "SELECT").rows[0];
    };
    assert.deepEqual(await check("preflight.sql"), { closed_predecessor_ready: true });
    await db.applyThrough("202701071000");
    assert.equal(await admissionOpen(), false, "A deployed v136 bridge is still closed even if the flag is set");
    const postcheck = await check("postcheck.sql");
    assert.equal(Object.keys(postcheck).length, 5);
    for (const [name, value] of Object.entries(postcheck)) assert.equal(value, true, name);
    assert.deepEqual(await closed(), before);
    assert.equal((await command(previous)).oid, previousSend.oid);
    assert.equal((await command(delivery)).oid, previousDelivery.oid);
    assert.equal((await command(replacement)).body, previousSend.body);
    assert.deepEqual((await client.query("select * from messages_staff.deliver_next()")).rows, []);
    await assert.rejects(client.query("select messages_staff.send(null,null,null,null,null,null,null,null)"), { code: "55000" });
    await assert.rejects(client.query("select messages_staff.send_v2(null,null,null,null,null,null,null,null)"), { code: "55000" });
    await assert.rejects(client.query(
      "insert into messages_staff.send_delivery(message_id,outcome,decided_at) values($1,'suppressed',now())",
      [randomUUID()]), { code: "55000", message: "Scoped Messages delivery is held" });
    assert.equal((await one(`select count(*)::int as unexpected from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid=to_regprocedure($1) and a.grantee<>p.proowner`, [replacement])).unexpected, 0);
    assert.deepEqual(await closed(), before);
  } finally {
    if (originalFlag === undefined) delete process.env.MESSAGES_SCOPED_SEND_ENABLED;
    else process.env.MESSAGES_SCOPED_SEND_ENABLED = originalFlag;
    await db.drop();
  }
});

test("The v136 command catalogue supports a disposable terminal-pause rehearsal with delivery held", async () => {
  const db = await createPagesDatabase({ through: "202701071000", label: "messages_held_pause" });
  const { client } = db;
  const admission = async () => (await client.query("select enabled, epoch from messages_staff.admission")).rows[0];
  const setAdmission = (open) => client.query("select messages_staff.set_rehearsal_admission($1)", [open]);
  const oldFlag = process.env.MESSAGES_SCOPED_SEND_ENABLED;
  const oldUrl = process.env.DATABASE_URL;
  let server;

  try {
    const sql = await readFile(new URL("./support/messages-v136-admission-rehearsal.sql", import.meta.url), "utf8");
    await client.query("begin");
    try {
      await client.query(sql);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
    const f = fixtures(client);
    const club = await f.club("Messages rehearsal club");
    const team = await f.team(club, "Messages rehearsal team");
    const coach = await f.user("Rehearsal coach");
    const recipient = await f.user("Rehearsal athlete");
    const unrelated = await f.user("Unrelated athlete");
    await f.grantTeam(coach, team);
    await f.makeAthlete(recipient);
    await f.makeAthlete(unrelated);
    const athlete = await f.one("select id from public.athletes where user_id=$1", [recipient]);
    await client.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type)
      values($1,$2,$3,'team')`, [athlete.id, club, team]);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)",
      [coach, team]);
    process.env.MESSAGES_SCOPED_SEND_ENABLED = "true";
    server = await startServer(db.url);
    const coachCookie = await server.cookieFor(coach);
    const recipientCookie = await server.cookieFor(recipient);
    const send = (body) => server.api(coachCookie, "/api/messages/scoped-send", { method: "POST", body });
    const message = { recipientUserId: recipient, workspaceContext: "team:" + team, body: "Training note", requestId: randomUUID() };
    assert.equal((await send(message)).status, 404);
    assert.deepEqual(await admission(), { enabled: false, epoch: "0" });
    await assert.rejects(client.query("update messages_staff.admission set enabled=true, epoch=1"), { code: "55000" });
    await setAdmission(true);
    assert.deepEqual(await admission(), { enabled: true, epoch: "1" });
    await assert.rejects(setAdmission(true), { code: "55000" });
    await assert.rejects(client.query("select * from messages_staff.send(null,null,null,null,null,null,null,null)"),
      { code: "55000" });
    assert.equal((await send(message)).status, 404);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.club_admin);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);
    const audience = await server.api(coachCookie, "/api/messages");
    assert.equal(audience.body.staffSend?.contextKey, message.workspaceContext);
    assert.equal((await send({ ...message, recipientUserId: unrelated })).status, 404);
    const sent = await send(message);
    assert.equal(sent.status, 201, sent.text);
    const replay = await send(message);
    assert.equal(replay.status, 200, replay.text);
    assert.deepEqual(replay.body, sent.body);
    const inbox = await server.api(recipientCookie, "/api/messages/" + sent.body.conversationId);
    assert.equal(inbox.status, 200, inbox.text);
    assert.match(inbox.text, /Training note/);
    const intent = () => f.one("select outcome from messages_staff.send_delivery where message_id=$1", [sent.body.messageId]);
    assert.deepEqual(await intent(), { outcome: "pending" });
    assert.deepEqual((await client.query("select * from messages_staff.deliver_next()")).rows, []);
    await assert.rejects(client.query(`insert into public.messages(conversation_id,sender_user_id,body)
      values($1,$2,'Unreceipted local probe')`, [sent.body.conversationId, coach]), { code: "23514" });
    await setAdmission(false);
    const pausedInbox = await server.api(coachCookie, "/api/messages");
    assert.equal(pausedInbox.body.staffSend, undefined);
    assert.equal((await send({ ...message, requestId: randomUUID() })).status, 404);
    assert.equal((await server.api(recipientCookie, "/api/messages/" + sent.body.conversationId)).status, 200);
    assert.deepEqual(await intent(), { outcome: "pending" });
    assert.deepEqual(await admission(), { enabled: false, epoch: "1" });
    await assert.rejects(setAdmission(true), { code: "55000" });
    assert.deepEqual((await client.query("select * from messages_staff.deliver_next()")).rows, []);
  } finally {
    try {
      await server?.stop();
    } finally {
      if (oldFlag === undefined) delete process.env.MESSAGES_SCOPED_SEND_ENABLED;
      else process.env.MESSAGES_SCOPED_SEND_ENABLED = oldFlag;
      if (oldUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldUrl;
      await db.drop();
    }
  }
});
