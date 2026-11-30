import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { test } from "node:test";
import express from "express";
import { applyMessagesV125, checkMessagesV125, messagesV125Previous } from "./support/messages-staff-v125-fixture.mjs";
import pg from "pg";
import { deliverNextScopedMessageNotification } from "../src/scopedMessageNotification.js";
import { runScopedMessageDeliveryOnce, startScopedMessageDeliverySchedule } from "../src/scopedMessageDeliveryWorker.js";
import { scopedMessageSendHandler } from "../src/scopedMessageSend.js";
import { buildDatabase, fixtures, ROLE_IDS } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";

const route = "/api/messages/scoped-send";
const preMarkerServer = "18d0dbbcdbb589da22c347f7786ce44d42321f40";

test("scoped Messages sends through real sessions only in the active native scope and keeps private reads", async () => {
  const previousUrl = process.env.DATABASE_URL;
  const db = await buildDatabase({ label: "messages_http", upTo: messagesV125Previous });
  const k = new pg.Client({ connectionString: db.url });
  let appPool;
  let server, archived;
  try {
    await k.connect();
    const workerEnv = { MESSAGES_DELIVERY_WORKER_ENABLED: "true" };
    assert.deepEqual(await runScopedMessageDeliveryOnce({ env: {} }), { state: "disabled" });
    assert.equal(startScopedMessageDeliverySchedule({ env: {} }).started, false);
    const f = fixtures(k);
    const club = await f.club("Scope club");
    const foreignClub = await f.club("Foreign club");
    const team = await f.team(club, "Scope team");
    const otherTeam = await f.team(club, "Sibling team");
    const coach = await f.user("Scope coach");
    const admin = await f.user("Scope admin");
    const recipient = await f.user("Scope athlete");
    const sibling = await f.user("Sibling coach");
    const foreignStaff = await f.user("Foreign coach");
    await f.grantTeam(coach, team);
    await f.grantTeam(sibling, otherTeam);
    await f.grantClub(admin, club);
    await f.grantClub(admin, foreignClub);
    await f.grantClub(foreignStaff, foreignClub);
    await f.makeAthlete(recipient);
    const athlete = await f.one("select id from public.athletes where user_id=$1", [recipient]);
    await k.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type)
      values($1,$2,$3,'team')`, [athlete.id, club, team]);
    const selectWorkspace = (userId, type, id) => k.query(
      `insert into public.user_workspace_preferences(user_id, workspace_type, scope_id) values($1,$2,$3)
       on conflict(user_id) do update set workspace_type=excluded.workspace_type, scope_id=excluded.scope_id`,
      [userId, type, id],
    );
    await selectWorkspace(coach, "team", team);
    await selectWorkspace(admin, "club", club);
    await selectWorkspace(foreignStaff, "club", foreignClub);
    const { id: personal } = await f.one(
      "insert into public.message_conversations(conversation_type,created_by_user_id) values('direct',$1) returning id", [admin],
    );
    await k.query(`insert into public.message_participants(conversation_id,user_id,participant_role)
      values($1,$2,'owner'),($1,$3,'member')`, [personal, admin, recipient]);
    const executeScopeSql = (name) => checkMessagesV125(k, name);
    await executeScopeSql("preflight");
    await applyMessagesV125(db.url);
    await executeScopeSql("postcheck");
    const signature = "messages_staff.send(uuid,text,text,uuid,uuid,uuid,text,uuid)";
    const refuseDrift = async (statement, restore) => {
      await k.query(statement);
      try {
        for (const stage of ["postcheck", "rollback"]) {
          await assert.rejects(executeScopeSql(stage), /catalogue|ACL/i);
          await k.query("rollback");
        }
      } finally {
        await k.query(restore);
      }
    };
    await refuseDrift(`alter function ${signature} security definer`, `alter function ${signature} security invoker`);
    await refuseDrift(`grant execute on function ${signature} to public`, `revoke execute on function ${signature} from public`);
    await k.query("begin");
    await k.query(`insert into public.schema_migrations(migration_name,checksum,runner_version)
      values('migrations_v2/202612281000_fake_later_test.sql',repeat('0',64),'test')`);
    await assert.rejects(executeScopeSql("rollback"), /exact latest registry entry/);
    await k.query("rollback");
    await executeScopeSql("rollback");
    assert.equal((await f.one("select to_regprocedure($1) as command", [signature])).command, null);
    await executeScopeSql("preflight");
    await applyMessagesV125(db.url);
    await executeScopeSql("postcheck");

    process.env.DATABASE_URL = db.url;
    const { authMiddleware, requireAuth, createSession } = await import("../src/auth.js");
    const { app: legacy } = await import("../src/server.js");
    const { pool, query } = await import("../src/db.js");
    appPool = pool;
    assert.equal((await query("select current_database() as name")).rows[0].name, new URL(db.url).pathname.slice(1));
    const app = express();
    app.post(route, express.json(), authMiddleware, requireAuth, scopedMessageSendHandler(query));
    app.use(legacy);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const api = async (path, cookie, body) => {
      const response = await fetch(base + path, {
        ...(body !== undefined ? { method: "POST", body: JSON.stringify(body) } : {}),
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      });
      const text = await response.text();
      return { status: response.status, text, data: JSON.parse(text) };
    };
    const [coachCookie, adminCookie, recipientCookie, foreignCookie] = await Promise.all(
      [coach, admin, recipient, foreignStaff].map(async user => "optimove_session=" + await createSession(user)),
    );
    const send = (cookie, recipientUserId = recipient, extra = {}) =>
      api(route, cookie, { recipientUserId, body: "Training note", requestId: randomUUID(), ...extra });
    const counts = () => f.one(`select (select count(*)::int from messages_staff.scope) as scopes,
      (select count(*)::int from public.messages) as messages`);

    assert.equal((await send(null)).status, 401);
    const closed = await send(adminCookie);
    assert.equal(closed.status, 404);
    assert.deepEqual(await counts(), { scopes: 0, messages: 0 });
    assert.equal(await deliverNextScopedMessageNotification(query), null);
    assert.deepEqual(await runScopedMessageDeliveryOnce({ pool: appPool, env: workerEnv }), { state: "drained", published: 0, suppressed: 0 });
    const oldRoute = await api("/api/messages/" + personal + "/messages", recipientCookie, { body: "Private reply" });
    assert.equal(oldRoute.status, 201, oldRoute.text);
    const installer = await readFile(new URL("./support/messages-admission-epoch-lab.sql", import.meta.url), "utf8");
    await k.query("begin");
    try {
      await k.query(installer);
      await k.query("commit");
    } catch (error) {
      await k.query("rollback");
      throw error;
    }
    assert.deepEqual(await f.one("select enabled,epoch from messages_staff.admission"), { enabled: false, epoch: "0" });
    await assert.rejects(k.query("update messages_staff.admission set enabled=true,epoch=1"), { code: "55000" });
    assert.deepEqual(await send(adminCookie), closed);
    await k.query("select messages_staff.set_rehearsal_admission(true)");
    assert.deepEqual(await f.one("select enabled,epoch from messages_staff.admission"), { enabled: true, epoch: "1" });
    await assert.rejects(k.query("select messages_staff.set_rehearsal_admission(true)"), { code: "55000" });

    assert.deepEqual(await send(coachCookie), closed);
    await editVariablesManageTestRole(k, "messages.send", true);
    await editVariablesManageTestRole(k, "messages.send", true, ROLE_IDS.team_coach);
    assert.equal((await send(coachCookie, recipient, { scopeId: club })).status, 400);
    assert.deepEqual(await send(coachCookie, sibling), closed);
    assert.deepEqual(await send(foreignCookie), closed);
    assert.deepEqual(await send(coachCookie, randomUUID()), closed);
    assert.deepEqual(await send(adminCookie, recipient, { conversationId: personal }), closed);

    const sameRequest = randomUUID();
    const [start, parallel] = await Promise.all([
      send(coachCookie, recipient, { requestId: sameRequest }),
      send(coachCookie, recipient, { requestId: sameRequest }),
    ]);
    assert.deepEqual([start.status, parallel.status].sort(), [200, 201]);
    assert.deepEqual(start.data, parallel.data);
    const differentBody = await send(coachCookie, recipient, { requestId: sameRequest, body: "Changed message" });
    assert.equal(differentBody.status, 409, differentBody.text);
    assert.deepEqual(await counts(), { scopes: 1, messages: 2 });
    const distinctRequest = await send(coachCookie);
    assert.equal(distinctRequest.status, 201, distinctRequest.text);
    assert.notEqual(distinctRequest.data.messageId, start.data.messageId);
    assert.equal(distinctRequest.data.conversationId, start.data.conversationId);
    assert.equal((await f.one("select count(*)::int as n from messages_staff.send_receipt")).n, 2);
    const audit = await f.one(
      "select actor_user_id, recipient_user_id, scope_type, scope_id, message_id from messages_staff.send_receipt where request_id=$1",
      [sameRequest],
    );
    assert.deepEqual(audit, {
      actor_user_id: coach, recipient_user_id: recipient, scope_type: "team", scope_id: team,
      message_id: start.data.messageId,
    });
    await assert.rejects(k.query("update messages_staff.send_receipt set fingerprint=fingerprint"), { code: "23514" });
    await k.query("alter table messages_staff.send_receipt add constraint test_durable_intent_failure check(false) not valid");
    try {
      const coachHash = createHash("sha256").update(coachCookie.split("=")[1]).digest("base64url");
      await assert.rejects(k.query("select * from messages_staff.send($1,$2,'team',$3,$4,null,'Forced rollback',$5)",
        [coach, coachHash, team, recipient, randomUUID()]), { code: "23514" });
      assert.deepEqual(await counts(), { scopes: 1, messages: 3 });
      assert.equal((await f.one("select count(*)::int as n from messages_staff.send_receipt")).n, 2);
    } finally {
      await k.query("alter table messages_staff.send_receipt drop constraint test_durable_intent_failure");
    }
    const thread = start.data.conversationId;
    assert.deepEqual(await counts(), { scopes: 1, messages: 3 });
    const notices = [];
    const consume = () => deliverNextScopedMessageNotification(
      query, (userIds, event, payload) => notices.push({ userIds, event, payload }),
    );
    const firstUse = await f.one("select first_committed_send_at from messages_staff.send_state");
    assert.ok(firstUse.first_committed_send_at);
    await assert.rejects(k.query("update messages_staff.send_state set first_committed_send_at=null"), { code: "23514" });
    await k.query(`alter table messages_staff.send_delivery
      add constraint test_delivery_commit_failure check(outcome<>'published') not valid`);
    try {
      await assert.rejects(runScopedMessageDeliveryOnce({ pool: appPool, env: workerEnv }), { code: "23514" });
      assert.equal(notices.length, 0);
      assert.equal((await f.one("select count(*)::int n from messages_staff.send_delivery where outcome='pending'")).n, 2);
      assert.equal((await f.one("select count(*)::int n from public.app_notifications where type='message_received'")).n, 0);
    } finally {
      await k.query("alter table messages_staff.send_delivery drop constraint test_delivery_commit_failure");
    }
    const [deliveryA, deliveryB] = await Promise.all([consume(), consume()]);
    assert.deepEqual([deliveryA.outcome, deliveryB.outcome], ["published", "published"]);
    assert.equal(new Set([deliveryA.message_id, deliveryB.message_id]).size, 2);
    assert.equal(await consume(), null);
    assert.equal(notices.length, 2);
    for (const notice of notices) {
      assert.deepEqual(notice.userIds, [coach, recipient]);
      assert.equal(notice.event, "messages_changed");
      assert.equal(notice.payload.conversationId, thread);
    }
    const { rows: durable } = await k.query(`select entity_id,body,recipient_user_id from public.app_notifications
      where type='message_received' and dedupe_key like 'scoped-message:%'`);
    assert.equal(durable.length, 2);
    assert.ok(durable.every(row => row.body === null && row.recipient_user_id === recipient));
    const notificationsRead = await api("/api/notifications", recipientCookie);
    assert.equal(notificationsRead.status, 200);
    assert.ok(!notificationsRead.data.notifications.some(notice => notice.type === "message_received"));
    await assert.rejects(k.query("update messages_staff.send_delivery set outcome='suppressed'"), { code: "23514" });
    await k.query("delete from public.app_notifications where entity_id=$1", [deliveryA.message_id]);
    assert.equal(await consume(), null, "removing a hidden notice does not recreate it");
    const single = new pg.Pool({ connectionString: db.url, max: 1 });
    try {
      await single.query("set statement_timeout = '11s'");
      assert.deepEqual(await runScopedMessageDeliveryOnce({ pool: single, env: workerEnv }),
        { state: "drained", published: 0, suppressed: 0 });
      assert.equal((await single.query("show statement_timeout")).rows[0].statement_timeout, "11s");

      const held = await single.connect();
      let notifyCheckout;
      const checkoutQueued = new Promise(resolve => { notifyCheckout = resolve; });
      let queryCount = 0;
      const observedPool = {
        async connect() {
          const checkout = single.connect();
          notifyCheckout();
          const checkoutClient = await checkout;
          return {
            query(...args) { queryCount += 1; return checkoutClient.query(...args); },
            release(error) { checkoutClient.release(error); },
          };
        },
      };
      const queuedSchedule = startScopedMessageDeliverySchedule({
        pool: observedPool, env: workerEnv, startupDelayMs: 0,
      });
      let stoppedWhileQueued;
      try {
        await Promise.race([checkoutQueued, new Promise((_, reject) => {
          const timeout = setTimeout(() => reject(new Error("Delivery checkout was not queued.")), 3_000);
          timeout.unref();
        })]);
      } finally {
        stoppedWhileQueued = queuedSchedule.stop();
        held.release();
        await stoppedWhileQueued;
      }
      assert.equal(queryCount, 0, "stopping a queued delivery never opens a transaction");

      await k.query("begin");
      await k.query("select from messages_staff.admission for update");
      const schedule = startScopedMessageDeliverySchedule({ pool: single, env: workerEnv, startupDelayMs: 0, intervalMs: 0 });
      let finished = false;
      try {
        const deadline = Date.now() + 4_000;
        let waiting = false;
        while (!waiting && Date.now() < deadline) {
          const blocked = await appPool.query("select exists(select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query='select * from messages_staff.deliver_next()') as waiting");
          waiting = blocked.rows[0].waiting;
          if (waiting) break;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.equal(waiting, true, "the in-flight delivery holds a pool client until stop can finish");
        assert.equal(single.idleCount, 0);
        const stopped = schedule.stop().then(() => { finished = true; });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(finished, false);
        await k.query("commit");
        await stopped;
        assert.equal(single.idleCount, 1);
      } finally {
        await k.query("rollback");
        await schedule.stop();
      }
    } finally {
      await single.end();
    }
    const personalRead = await api("/api/messages/" + personal, recipientCookie);
    assert.deepEqual(personalRead.data.messages.map(message => message.body), ["Private reply"]);
    const nativeRead = await api("/api/messages/" + thread, recipientCookie);
    assert.equal(nativeRead.status, 200, nativeRead.text);
    assert.equal(nativeRead.data.messages.length, 2);
    const generic = await api("/api/messages/" + thread + "/messages", recipientCookie, { body: "Generic bypass" });
    const missing = await api("/api/messages/" + randomUUID() + "/messages", recipientCookie, { body: "Generic bypass" });
    assert.deepEqual(generic, missing);

    await editVariablesManageTestRole(k, "messages.send", false, ROLE_IDS.team_coach);
    assert.deepEqual(await send(coachCookie, recipient, { requestId: sameRequest }), closed);
    assert.deepEqual(await send(coachCookie, recipient, { conversationId: thread }), closed);
    await selectWorkspace(admin, "club", foreignClub);
    assert.deepEqual(await send(adminCookie), closed);
    await selectWorkspace(admin, "club", club);
    assert.deepEqual(await send(adminCookie, recipient, { conversationId: thread }), closed);

    const clubSend = await send(adminCookie);
    assert.equal(clubSend.status, 201, clubSend.text);
    assert.notEqual(clubSend.data.conversationId, thread);
    assert.deepEqual(await counts(), { scopes: 2, messages: 4 });
    const exactScope = await f.one(
      "select scope_type,scope_id,club_id,team_id from messages_staff.scope where conversation_id=$1",
      [clubSend.data.conversationId],
    );
    assert.deepEqual(exactScope, { scope_type: "club", scope_id: club, club_id: club, team_id: null });

    await k.query("begin");
    let pending;
    try {
      await k.query(`update public.message_participants set blocked_at=now(), blocked_by_user_id=$2
        where conversation_id=$1 and user_id=$2`, [personal, recipient]);
      pending = send(adminCookie);
      const deadline = Date.now() + 5_000;
      let waiting = false;
      while (!waiting && Date.now() < deadline) {
        waiting = (await appPool.query(`select exists(select 1 from pg_stat_activity
          where datname=current_database() and wait_event_type='Lock'
            and query like 'with workspace as materialized%') as waiting`)).rows[0].waiting;
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(waiting, true, "the app waits on the existing exact-pair block row");
      await k.query("commit");
    } catch (error) {
      await k.query("rollback");
      await pending;
      throw error;
    }
    const blocked = await pending;
    assert.equal(blocked.status, 403, blocked.text);
    assert.deepEqual(await counts(), { scopes: 2, messages: 4 });

    await k.query("update public.athlete_memberships set ends_at=now() where athlete_id=$1", [athlete.id]);
    assert.deepEqual(await send(adminCookie), closed);

    const hash = createHash("sha256").update(adminCookie.split("=")[1]).digest("base64url");
    await k.query("delete from public.auth_sessions where token_hash=$1", [hash]);
    assert.equal((await send(adminCookie)).status, 401);
    await k.query("update public.users set is_active=false where id=$1", [recipient]);
    const schedulers = Array.from({ length: 2 }, () => startScopedMessageDeliverySchedule({
      pool: appPool, env: workerEnv, startupDelayMs: 0, intervalMs: 5_000,
    }));
    try {
      const deadline = Date.now() + 5_000;
      let outcome;
      while (Date.now() < deadline) {
        ({ outcome } = await f.one("select outcome from messages_staff.send_delivery where message_id=$1", [clubSend.data.messageId]));
        if (outcome === "suppressed") break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.equal(outcome, "suppressed");
    } finally {
      await Promise.all(schedulers.map(scheduler => scheduler.stop()));
    }
    assert.equal(await consume(), null);
    assert.equal(notices.length, 2, "inactive recipients receive no delayed hints");
    assert.deepEqual(await f.one("select first_committed_send_at from messages_staff.send_state"), firstUse);
    archived = await previousDashboardServer(db.url, {
      MESSAGES_SCOPED_SEND_ENABLED: "false", MESSAGES_DELIVERY_WORKER_ENABLED: "false",
    }, preMarkerServer);
    assert.equal(archived.commit, preMarkerServer);
    const archivedPost = (conversation, cookie) => fetch(archived.baseUrl + "/api/messages/" + conversation + "/messages", {
      method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ body: "Restarted old writer" }),
    });
    const scopeBeforeRestart = await f.one("select count(*)::int as count from public.messages where conversation_id=$1", [thread]);
    const oldScopedWrite = await archivedPost(thread, coachCookie);
    assert.equal(oldScopedWrite.status, 500, await oldScopedWrite.text());
    assert.deepEqual(await f.one("select count(*)::int as count from public.messages where conversation_id=$1", [thread]), scopeBeforeRestart);
    await assert.rejects(k.query("insert into public.messages(conversation_id,sender_user_id,body) values($1,$2,$3)",
      [thread,coach,"Bare write to scoped history"]), { code: "23514", message: "Scoped message requires its durable receipt" });

    // Restore the fixture's eligibility for a positive control immediately
    // before pause. No denial below relies on a revoked grant or a pair block.
    await k.query("update public.users set is_active=true where id=$1", [recipient]);
    await k.query("update public.athlete_memberships set ends_at=null where athlete_id=$1", [athlete.id]);
    await k.query("update public.message_participants set blocked_at=null,blocked_by_user_id=null where conversation_id=$1", [personal]);
    await editVariablesManageTestRole(k, "messages.send", true, ROLE_IDS.team_coach);
    const oldPersonalWrite = await archivedPost(personal, recipientCookie);
    assert.equal(oldPersonalWrite.status, 201, await oldPersonalWrite.text());
    const installed = await readFile(new URL("./support/messages-command-held-lab.sql", import.meta.url), "utf8");
    await k.query("begin");
    try {
      await k.query(installed);
      await k.query("commit");
    } catch (error) {
      await k.query("rollback");
      throw error;
    }
    const sessionHash = createHash("sha256").update(coachCookie.split("=")[1]).digest("base64url");
    const args = [coach, sessionHash, "team", team, recipient, thread, "Held delivery proof", randomUUID()];
    const v2Sql = "select * from messages_staff.send_v2($1,$2,$3,$4,$5,$6,$7,$8)";
    await assert.rejects(k.query("select * from messages_staff.send($1,$2,$3,$4,$5,$6,$7,$8)", args), { code: "55000" });
    assert.deepEqual(await send(coachCookie, recipient, { conversationId: thread }), closed);
    const { rows: [sentV2] } = await k.query(v2Sql, args);
    assert.equal(sentV2.replayed, false);
    const messageAtPause = sentV2.message_id;
    const { rows: [replayed] } = await k.query(v2Sql, args);
    assert.deepEqual(replayed, { ...sentV2, replayed: true });
    assert.equal(await consume(), null, "v125 consumer leaves the new delivery pending during open admission");
    await assert.rejects(k.query("update messages_staff.send_delivery set outcome='suppressed' where message_id=$1",
      [messageAtPause]), { code: "55000", message: "Scoped Messages delivery is held" });
    assert.deepEqual(await f.one("select outcome from messages_staff.send_delivery where message_id=$1",
      [messageAtPause]), { outcome: "pending" });

    const noDelivery = startScopedMessageDeliverySchedule({ pool: appPool, env: {}, startupDelayMs: 0 });
    assert.equal(noDelivery.started, false);
    assert.equal(await f.one("select count(*)::int as n from public.app_notifications where entity_id=$1",
      [messageAtPause]).then(row => row.n), 0);
    const recipientInbox = await api("/api/messages", recipientCookie);
    assert.equal(recipientInbox.status, 200, recipientInbox.text);
    assert.ok(recipientInbox.data.conversations.some((conversation) => conversation.id === thread),
      "the recipient sees the conversation with delivery off");
    const recipientThread = await api("/api/messages/" + thread, recipientCookie);
    assert.equal(recipientThread.status, 200, recipientThread.text);
    assert.ok(recipientThread.data.messages.some((message) => message.id === messageAtPause),
      "the recipient can read the committed message before notification delivery");

    const oldApi = (path, cookie, body) => fetch(archived.baseUrl + "/api/messages" + path, {
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
      headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    });
    const outOfScope = await oldApi("", foreignCookie);
    assert.equal(outOfScope.status, 200);
    assert.ok(!(await outOfScope.json()).conversations.some(conversation => conversation.id === thread));
    const participants = async () => (await k.query(
      "select * from public.message_participants where conversation_id=$1 order by user_id", [thread],
    )).rows;
    const beforeForeign = await participants();
    for (const [suffix, body] of [["", undefined], ["/hide", {}], ["/block", { blocked: true }]]) {
      const foreign = await oldApi("/" + thread + suffix, foreignCookie, body);
      const missing = await oldApi("/" + randomUUID() + suffix, foreignCookie, body);
      assert.equal(foreign.status, 404, suffix);
      assert.equal(missing.status, foreign.status, suffix);
      assert.equal(await foreign.text(), await missing.text(), suffix);
    }
    assert.deepEqual(await participants(), beforeForeign);
    const ownHistory = await oldApi("/" + thread, recipientCookie);
    assert.equal(ownHistory.status, 200);
    assert.ok((await ownHistory.json()).messages.some(message => message.id === messageAtPause));
    const ownBlock = await oldApi("/" + thread + "/block", recipientCookie, { blocked: true });
    assert.equal(ownBlock.status, 200);
    assert.equal((await ownBlock.json()).blocked, true);
    const ownHide = await oldApi("/" + thread + "/hide", recipientCookie, {});
    assert.equal(ownHide.status, 200);
    const afterOwn = await participants();
    assert.deepEqual(afterOwn.filter(row => row.user_id !== recipient), beforeForeign.filter(row => row.user_id !== recipient));
    const own = afterOwn.find(row => row.user_id === recipient);
    assert.ok(own.last_read_at && own.hidden_at && own.blocked_at);
    assert.equal(own.blocked_by_user_id, recipient);
    const unblock = await oldApi("/" + thread + "/block", recipientCookie, { blocked: false });
    assert.equal(unblock.status, 200);
    assert.equal((await unblock.json()).blocked, false);

    const stateBeforePause = await f.one(`select (select count(*)::int from messages_staff.scope) as scopes,
      (select count(*)::int from messages_staff.send_receipt) as receipts,
      (select count(*)::int from messages_staff.send_delivery) as intents`);
    const stale = new pg.Client({ connectionString: db.url });
    try {
      await stale.connect();
      await stale.query("begin isolation level repeatable read");
      assert.equal((await stale.query("select enabled from messages_staff.admission")).rows[0].enabled, true);
      await k.query("select messages_staff.set_rehearsal_admission(false)");
      await assert.rejects(stale.query(v2Sql, [...args.slice(0, -1), randomUUID()]), { code: "40001" });
      await stale.query("rollback");
    } finally { await stale.end(); }
    assert.deepEqual(await f.one("select enabled,epoch from messages_staff.admission"), { enabled: false, epoch: "1" });
    await assert.rejects(k.query("select messages_staff.set_rehearsal_admission(true)"), { code: "55000" });
    assert.deepEqual(await send(coachCookie, recipient, { conversationId: thread }), closed);
    assert.equal(await consume(), null);
    assert.deepEqual(await f.one("select outcome from messages_staff.send_delivery where message_id=$1",
      [messageAtPause]), { outcome: "pending" });
    await assert.rejects(k.query("insert into public.messages(conversation_id,sender_user_id,body) values($1,$2,$3)",
      [thread,coach,"Bare write after pause"]), { code: "55000" });
    assert.deepEqual(await f.one(`select (select count(*)::int from messages_staff.scope) as scopes,
      (select count(*)::int from messages_staff.send_receipt) as receipts,
      (select count(*)::int from messages_staff.send_delivery) as intents`), stateBeforePause);
    const stillReadable = await api("/api/messages/" + thread, coachCookie);
    assert.equal(stillReadable.status, 200, stillReadable.text);
    assert.equal(stillReadable.data.messages.length, scopeBeforeRestart.count + 1);
    assert.ok(stillReadable.data.messages.some((message) => message.id === messageAtPause));

  } finally {
    await archived?.stop();
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await appPool?.end();
    await k.end();
    await db.drop();
    process.env.DATABASE_URL = previousUrl;
  }
});
