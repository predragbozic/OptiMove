import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import pg from "pg";
import { scopedMessageSendHandler } from "../src/scopedMessageSend.js";
import { loadScopedMessagesAudience, scopedMessagesAdmissionOpen } from "../src/scopedMessagesAudience.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";

test("Messages v138 installs closed, then a separate runtime role can send but cannot operate or deliver", async () => {
  const db = await createPagesDatabase({ through: "202701081000", label: "messages_v138" });
  const { client } = db;
  const role = "messages_runtime_" + randomUUID().replaceAll("-", "");
  const checks = new URL("../../docs/runbooks/messages-v138/", import.meta.url);
  const oldFlag = process.env.MESSAGES_SCOPED_SEND_ENABLED;
  const oldUrl = process.env.DATABASE_URL;
  let runtime;
  let server;
  let roleCreated = false;
  const policyTables = ["messages_staff.admission", "messages_staff.scope", "public.permissions",
    "public.club_permission_ceiling", "public.permission_roles", "public.user_role_assignments",
    "public.permission_custom_roles", "public.permission_custom_role_items", "public.permission_club_role_versions",
    "public.permission_club_role_version_items", "public.permission_role_items"];
  const check = async (name, { inTransaction = false } = {}) => {
    const sql = await readFile(new URL(name, checks), "utf8");
    const query = inTransaction ? sql.replace(/^begin read only;\s*/i, "").replace(/commit;\s*$/i, "") : sql;
    const results = await client.query(query);
    return results.find((result) => result.command === "SELECT").rows[0];
  };

  try {
    assert.deepEqual(await check("preflight.sql"), { ready: true });
    // A default grant on a new private table must abort the whole migration.
    await client.query(`create role ${role} login nosuperuser nocreaterole nobypassrls`);
    roleCreated = true;
    try {
      await client.query(`alter default privileges in schema messages_staff grant select on tables to ${role}`);
      await assert.rejects(db.applyThrough("202701091000"), (error) => error.cause?.code === "55000"
        && /unexpected privileges/.test(error.cause.message));
      const { rows: [state] } = await client.query(`select enabled, epoch,
        to_regclass('messages_staff.admission_audit') as audit from messages_staff.admission`);
      assert.deepEqual(state, { enabled: false, epoch: "0", audit: null });
    } finally {
      await client.query(`alter default privileges in schema messages_staff revoke select on tables from ${role}`);
    }
    await db.applyThrough("202701091000");
    const postcheck = await check("postcheck.sql");
    assert.equal(Object.keys(postcheck).length, 7);
    for (const [name, passed] of Object.entries(postcheck)) assert.equal(passed, true, name);

    const driftCases = [
      ["write_fences", "alter table messages_staff.admission_audit disable trigger messages_staff_admission_audit_keep"],
      ["prepared_closed", `alter table messages_staff.admission
        drop constraint messages_staff_admission_phase,
        add constraint messages_staff_admission_phase check (epoch >= 0)`],
      ["unused_without_grants", "update messages_staff.send_state set first_committed_send_at=clock_timestamp()"],
      ["unused_without_grants", `alter table public.message_conversations disable trigger messages_staff_marker_guard;
        alter table public.message_conversations disable trigger messages_staff_marker_has_scope;
        insert into public.message_conversations (conversation_type,source_type,source_id)
        values ('direct','staff_scoped',gen_random_uuid());
        alter table public.message_conversations enable trigger messages_staff_marker_guard;
        alter table public.message_conversations enable trigger messages_staff_marker_has_scope`],
    ];
    for (const [expectedFailure, drift] of driftCases) {
      await client.query("begin");
      try {
        await client.query(drift);
        const result = await check("postcheck.sql", { inTransaction: true });
        assert.deepEqual(result, { ...postcheck, [expectedFailure]: false }, drift);
      } finally {
        await client.query("rollback");
      }
    }
    assert.deepEqual(await check("postcheck.sql"), postcheck);

    const f = fixtures(client);
    const club = await f.club("v138 club");
    const team = await f.team(club, "v138 team");
    const actor = await f.user("v138 staff");
    const recipient = await f.user("v138 athlete");
    await f.grantTeam(actor, team);
    await f.makeAthlete(recipient);
    const athlete = await f.one("select id from public.athletes where user_id=$1", [recipient]);
    await client.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type) values($1,$2,$3,'team')",
      [athlete.id, club, team]);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)", [actor,team]);
    server = await startServer(db.url);
    const sessionToken = (await server.cookieFor(actor)).split("=")[1];
    const recipientCookie = await server.cookieFor(recipient);
    process.env.MESSAGES_SCOPED_SEND_ENABLED = "true";

    // Only the disposable fixture grants access to this distinct login.
    await client.query(`grant usage on schema messages_staff to ${role};
      grant select on messages_staff.admission, messages_staff.scope, public.user_workspace_preferences,
        public.users, public.auth_sessions, public.clubs, public.teams, public.user_club_roles,
        public.user_team_roles, public.athletes, public.athlete_memberships, public.permissions,
        public.user_global_roles, public.club_permission_ceiling, public.permission_roles, public.user_role_assignments,
        public.permission_custom_roles, public.permission_custom_role_items, public.permission_club_role_versions,
        public.permission_club_role_version_items, public.permission_role_items to ${role};
      grant execute on function public.user_has_permission(uuid,text,text,uuid),
        public.permission_club_module_closed(uuid,text), public.permission_module_parent(text),
        public.permission_user_holdings(uuid), public.permission_role_club_items(uuid,uuid) to ${role};
      grant insert on public.messages to ${role}`);
    for (const table of policyTables) {
      await client.query(`create policy v138_runtime_read on ${table} for select to ${role} using (true)`);
    }
    const runtimeUrl = new URL(db.url);
    runtimeUrl.username = role;
    runtime = new pg.Client({ connectionString: runtimeUrl.href });
    await runtime.connect();
    const query = runtime.query.bind(runtime);
    assert.equal((await query("select current_user, session_user")).rows[0].current_user, role);
    const command = "messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)";
    assert.equal(await scopedMessagesAdmissionOpen(query), false);
    await assert.rejects(query("select messages_staff.set_admission(true)"), { code: "42501" });
    await assert.rejects(query("select * from messages_staff.deliver_next()"), { code: "42501" });
    await assert.rejects(query("select * from messages_staff.send_receipt"), { code: "42501" });

    await client.query(`grant execute on function ${command} to ${role}`);
    assert.equal(await scopedMessagesAdmissionOpen(query), false);
    await client.query("select messages_staff.set_admission(true)");
    assert.equal(await scopedMessagesAdmissionOpen(query), true);
    const body = { recipientUserId: recipient, workspaceContext: "team:" + team, body: "v138 note", requestId: randomUUID() };
    const handle = scopedMessageSendHandler(query, { requireWorkspaceContext: true });
    const send = async (input) => {
      const response = { status(code) { this.code = code; return this; }, json(value) { return { code: this.code, value }; } };
      return handle({ user: { id: actor }, sessionToken, body: input }, response, (error) => { throw error; });
    };
    const req = { user: { id: actor }, sessionToken };
    assert.equal(await loadScopedMessagesAudience(query, req), null);
    assert.equal((await send(body)).code, 404);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.club_admin);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);
    const audience = await loadScopedMessagesAudience(query, req);
    assert.ok(audience, "The dedicated role must load the scoped recipient picker");
    assert.equal(audience.contextKey, body.workspaceContext);
    assert.deepEqual(audience.recipients.map(({ userId }) => userId), [recipient]);
    const sent = await send(body);
    assert.equal(sent.code, 201);
    assert.deepEqual(await send(body), { code: 200, value: sent.value });
    const { messageId, conversationId } = sent.value;
    assert.deepEqual(await loadScopedMessagesAudience(query, req, conversationId), audience);
    const inbox = await server.api(recipientCookie, "/api/messages/" + conversationId);
    assert.equal(inbox.status, 200);
    assert.match(inbox.text, /v138 note/);
    await assert.rejects(query("insert into public.messages(conversation_id,sender_user_id,body) values($1,$2,'v138 legacy probe')",
      [conversationId,actor]), { code: "23514" });
    const intent = () => f.one("select outcome, notification_id from messages_staff.send_delivery where message_id=$1", [messageId]);
    assert.deepEqual(await intent(), { outcome: "pending", notification_id: null });
    assert.deepEqual((await client.query("select * from messages_staff.deliver_next()")).rows, []);

    const hash = createHash("sha256").update(sessionToken).digest("base64url");
    await runtime.query("begin isolation level repeatable read");
    assert.equal(await scopedMessagesAdmissionOpen(query), true);
    await client.query("select messages_staff.set_admission(false)");
    await assert.rejects(runtime.query("select * from messages_staff.send_v2($1,$2,'team',$3,$4,$5,$6,$7)",
      [actor,hash,team,recipient,conversationId,"After pause",randomUUID()]), { code: "40001" });
    await runtime.query("rollback");
    assert.equal(await scopedMessagesAdmissionOpen(query), false);
    assert.equal((await send({ ...body, requestId: randomUUID() })).code, 404);
    assert.equal(await loadScopedMessagesAudience(query, req, conversationId), null);
    await assert.rejects(client.query("select messages_staff.set_admission(true)"), { code: "55000" });
    assert.deepEqual((await client.query("select enabled, login_role= session_user and operator_role=current_user as owner from messages_staff.admission_audit order by enabled desc")).rows,
      [{ enabled: true, owner: true }, { enabled: false, owner: true }]);
    assert.deepEqual(await intent(), { outcome: "pending", notification_id: null });
  } finally {
    try {
      await runtime?.end();
      await server?.stop();
      if (roleCreated) {
        for (const table of policyTables) await client.query(`drop policy if exists v138_runtime_read on ${table}`);
        await client.query(`drop owned by ${role}; drop role ${role}`);
      }
    } finally {
      if (oldFlag === undefined) delete process.env.MESSAGES_SCOPED_SEND_ENABLED;
      else process.env.MESSAGES_SCOPED_SEND_ENABLED = oldFlag;
      if (oldUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldUrl;
      await db.drop();
    }
  }
});
