import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import pg from "pg";
import { loadScopedMessagesAudience, scopedMessagesAdmissionOpen } from "../src/scopedMessagesAudience.js";
import { verifyRuntimeSchema } from "../src/verifyRuntimeSchema.js";
import { runScopedMessageDeliveryOnce } from "../src/scopedMessageDeliveryWorker.js";
import { sameInboxDatabase } from "../src/scopedInboxLocal.js";
import { importsApproveAvailable } from "../src/importsApprovePhase.js";
import { importsUndoAvailable } from "../src/importsUndoPhase.js";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";

test("Inbox and public connections must target the same effective database with different logins", () => {
  const owner = "postgres://postgres.project@localhost:5432/postgres?sslmode=require";
  const runtime = "postgres://inbox.project@localhost/postgres?sslmode=require";
  assert.equal(sameInboxDatabase(owner, runtime), true);
  for (const changed of [
    runtime + "&host=other", runtime + "&port=5433", runtime + "&user=postgres.project",
    runtime + "&dbname=other", runtime.replace(".project", ".different"), runtime.replace("/postgres?", "/other?"),
  ]) assert.equal(sameInboxDatabase(owner, changed), false);
  assert.equal(sameInboxDatabase(owner + "&host=other", runtime), false);
  assert.equal(sameInboxDatabase(owner, owner), false);
  assert.equal(sameInboxDatabase(owner.replace(":5432", ""), runtime, "5433"), false);
  assert.equal(sameInboxDatabase(owner.replace("/postgres?", "/?"), runtime.replace("/postgres?", "/?")), false);
  assert.equal(sameInboxDatabase(owner.replace("postgres.project@", ""), runtime), false);
});

async function startInboxProcess(args, env, label) {
  const child = spawn(process.execPath, args, {
    env: { ...process.env, ...env, PORT: "0", NODE_ENV: "test" },
    stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true,
  });
  const exited = once(child, "exit");
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  };
  try {
    const port = await new Promise((resolve, reject) => {
      let output = "";
      let errors = "";
      const timeout = setTimeout(() => reject(new Error(label + " timed out: " + errors)), 12000);
      child.on("error", (error) => { clearTimeout(timeout); reject(error); });
      child.on("exit", () => { clearTimeout(timeout); reject(new Error(label + " exited: " + errors)); });
      child.stderr.on("data", (chunk) => { errors += chunk; });
      child.stdout.on("data", (chunk) => {
        output += chunk;
        const match = output.match(new RegExp(label + " listening on port (\\d+)"));
        if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
      });
    });
    const base = "http://127.0.0.1:" + port;
    return {
      base, stop, sendControl: (message) => child.send(message),
      async api(cookie, path, { method = "GET", body } = {}) {
        const response = await fetch(base + path, {
          method, headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        const text = await response.text();
        return { status: response.status, text, body: JSON.parse(text) };
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

test("Messages v138 installs closed, then a separate runtime role can send but cannot operate or deliver", async () => {
  const db = await createPagesDatabase({ through: "202701081000", label: "messages_v138" });
  const { client } = db;
  const role = "messages_runtime_" + randomUUID().replaceAll("-", "");
  const workerRole = role + "_svc";
  const checks = new URL("../../docs/runbooks/messages-v138/", import.meta.url);
  const oldFlag = process.env.MESSAGES_SCOPED_SEND_ENABLED;
  const oldUrl = process.env.DATABASE_URL;
  let runtime;
  let server;
  let worker;
  let gateway;
  let restartGateway;
  let roleCreated = false;
  let workerRoleCreated = false;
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

    // The v138 checks above need the exact migration boundary. The deployed
    // worker below verifies the complete migration ledger for its build.
    const teamReplyMigration = await readFile(new URL("../../migrations_v2/202701151130_messages_team_athlete_replies.sql", import.meta.url), "utf8");
    await client.query("begin");
    try {
      await client.query("alter function messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid) security invoker");
      await assert.rejects(client.query(teamReplyMigration), (error) =>
        error.code === "55000" && error.message.includes("exact closed Messages writer"));
    } finally {
      await client.query("rollback");
    }
    await db.applyThrough("999999999999");
    assert.deepEqual(await check("replies-delivery-staff-postcheck.sql"), {
      reviewed_migrations: true, send_closed: true, delivery_closed: true, native_grants_exact: true, private_controls: true,
    });
    const f = fixtures(client);
    const club = await f.club("v138 club");
    const team = await f.team(club, "v138 team");
    const actor = await f.user("v138 staff");
    const recipient = await f.user("v138 athlete");
    const outsider = await f.user("v138 outsider");
    await f.grantTeam(actor, team);
    await f.makeAthlete(recipient);
    const athlete = await f.one("select id from public.athletes where user_id=$1", [recipient]);
    await client.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type) values($1,$2,$3,'team')",
      [athlete.id, club, team]);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)", [actor,team]);
    process.env.MESSAGES_SCOPED_SEND_ENABLED = "true";

    // Only the disposable fixture grants access to this distinct login.
    await client.query(`grant usage on schema messages_staff to ${role};
      grant select on public.schema_migrations to ${role};
      grant select on messages_staff.admission, messages_staff.scope, public.user_workspace_preferences,
        public.users, public.auth_sessions, public.clubs, public.teams, public.user_club_roles,
        public.user_team_roles, public.athletes, public.athlete_memberships, public.permissions,
        public.user_global_roles, public.club_permission_ceiling, public.permission_roles, public.user_role_assignments,
        public.permission_custom_roles, public.permission_custom_role_items, public.permission_club_role_versions,
        public.permission_club_role_version_items, public.permission_role_items,
        public.message_conversations, public.message_participants, public.messages, public.coach_profiles to ${role};
      grant update (last_read_at,hidden_at,blocked_at,blocked_by_user_id) on public.message_participants to ${role};
      grant update (last_message_at,updated_at) on public.message_conversations to ${role};
      grant execute on function public.user_has_permission(uuid,text,text,uuid),
        public.permission_club_module_closed(uuid,text), public.permission_module_parent(text),
        public.permission_user_holdings(uuid), public.permission_role_club_items(uuid,uuid),
        public.permission_club_closed_modules(uuid) to ${role};
      grant insert (user_id,token_hash,expires_at) on public.auth_sessions to ${role};
      grant delete on public.auth_sessions to ${role};
      grant insert on public.messages to ${role}`);
    for (const table of policyTables) {
      await client.query(`create policy v138_runtime_read on ${table} for select to ${role} using (true)`);
    }
    const runtimeUrl = new URL(db.url);
    runtimeUrl.username = role;
    await assert.rejects(verifyRuntimeSchema(client.query.bind(client)), /separate database login/);
    const migration = "migrations_v2/202701091000_messages_v138_admission_prepared.sql";
    const { checksum } = await f.one("select checksum from public.schema_migrations where migration_name=$1", [migration]);
    const boot = (url) => spawn(process.execPath, [
      fileURLToPath(new URL("../src/server.js", import.meta.url)), "--verify-runtime-schema",
    ], { env: { ...process.env, DATABASE_URL: url, NODE_ENV: "test", PORT: "0" }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });

    await client.query("update public.schema_migrations set checksum=repeat('0',64) where migration_name=$1", [migration]);
    try {
      const refused = boot(runtimeUrl.href);
      const refusedExit = once(refused, "exit");
      let failureOutput = "";
      refused.stderr.on("data", (chunk) => { failureOutput += chunk; });
      refused.stdout.on("data", (chunk) => { failureOutput += chunk; });
      const stopRefused = setTimeout(() => refused.kill(), 20000);
      try {
        assert.deepEqual(await refusedExit, [1, null], failureOutput);
        assert.match(failureOutput, /Required runtime migration differs from the build/);
      } finally {
        clearTimeout(stopRefused);
      }
    } finally {
      await client.query("update public.schema_migrations set checksum=$1 where migration_name=$2", [checksum,migration]);
    }

    const guardedServer = boot(runtimeUrl.href);
    const guardedExit = once(guardedServer, "exit");
    try {
      const running = await new Promise((resolve, reject) => {
        let output = "";
        const timeout = setTimeout(() => reject(new Error("Restricted runtime did not start")), 20000);
        guardedExit.then(([code]) => { clearTimeout(timeout); reject(new Error("Restricted runtime stopped: " + code)); });
        guardedServer.stdout.on("data", (chunk) => {
          output += chunk;
          if (output.includes("Optimove backend listening")) {
            clearTimeout(timeout);
            resolve(true);
          }
        });
      });
      assert.equal(running, true);
    } finally {
      guardedServer.kill();
      await guardedExit;
    }
    server = await startServer(runtimeUrl.href);
    assert.deepEqual((await server.pool.query("select current_user, session_user")).rows[0],
      { current_user: role, session_user: role });
    for (const capability of [
      "update (checksum) on public.schema_migrations",
      "execute on function messages_staff.set_admission(boolean)",
      "execute on function messages_staff.deliver_next()",
    ]) {
      await client.query(`grant ${capability} to ${role}`);
      try {
        await assert.rejects(verifyRuntimeSchema(server.pool.query.bind(server.pool)), /separate database login/);
      } finally {
        await client.query(`revoke ${capability} from ${role}`);
      }
    }
    await verifyRuntimeSchema(server.pool.query.bind(server.pool));
    const operatorRole = role + "_ops";
    await client.query(`create role ${operatorRole} nologin;
      grant usage on schema messages_staff to ${operatorRole};
      grant execute on function messages_staff.set_admission(boolean) to ${operatorRole};
      grant ${operatorRole} to ${role} with inherit false`);
    try {
      await assert.rejects(verifyRuntimeSchema(server.pool.query.bind(server.pool)), /separate database login/);
      await client.query(`revoke execute on function messages_staff.set_admission(boolean) from ${operatorRole};
        grant select on messages_staff.send_receipt to ${operatorRole}`);
      const sql = await readFile(new URL("runtime-role-check.sql", checks), "utf8");
      const { rows: [acl] } = await server.pool.query(sql);
      assert.equal(acl.operator_isolation_ready, false, "assumable private-table rights fail the ACL check");
    } finally {
      await client.query(`revoke ${operatorRole} from ${role}; drop owned by ${operatorRole}; drop role ${operatorRole}`);
    }
    const runtimeQuery = server.pool.query.bind(server.pool);
    assert.equal(await importsApproveAvailable(client), true, "owner baseline for Approve");
    assert.equal(await importsUndoAvailable(client), true, "owner baseline for Undo");
    assert.equal(await importsApproveAvailable(runtimeQuery), false, "Inbox ACL does not carry Approve");
    assert.equal(await importsUndoAvailable(runtimeQuery), false, "Inbox ACL does not carry Undo");
    const sourceClaim = "training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,text,uuid,text,integer,integer,text)";
    const { oid: sourceClaimOid } = await f.one("select $1::regprocedure::oid as oid", [sourceClaim]);
    const canClaim = async (query) => (await query(
      "select has_function_privilege(current_user,$1::oid,'EXECUTE') as allowed", [sourceClaimOid],
    )).rows[0].allowed;
    assert.equal(await canClaim(client.query.bind(client)), true);
    assert.equal(await canClaim(runtimeQuery), false, "Inbox ACL cannot claim a Sources command");
    await client.query(`grant usage on schema training_load to ${role}`);
    try {
      assert.equal(await importsApproveAvailable(runtimeQuery), false, "schema usage alone does not restore Approve");
      assert.equal(await importsUndoAvailable(runtimeQuery), false, "schema usage alone does not restore Undo");
      assert.equal(await canClaim(runtimeQuery), false, "schema usage alone does not restore the Sources claim");
    } finally {
      await client.query(`revoke usage on schema training_load from ${role}`);
    }
    const { createSession, hashPassword } = await import("../src/auth.js");
    const password = randomUUID();
    const { email } = await f.one("update public.users set password_hash=$1 where id=$2 returning email",
      [hashPassword(password), actor]);
    const signIn = await fetch(server.base + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(signIn.status, 200);
    const actorCookie = signIn.headers.get("set-cookie")?.split(";")[0];
    assert.match(actorCookie ?? "", /^optimove_session=[a-zA-Z0-9_-]+$/);
    const sessionToken = actorCookie.split("=")[1];
    await signIn.json();
    const cookieFor = async (user) => "optimove_session=" + await createSession(user, client);
    const recipientCookie = await cookieFor(recipient);
    const outsiderCookie = await cookieFor(outsider);
    const { id: personalId } = await f.one("insert into public.message_conversations (conversation_type) values ('direct') returning id");
    await client.query(`insert into public.message_participants (conversation_id,user_id)
      values ($1,$2),($1,$3)`, [personalId, actor, recipient]);
    await client.query(`insert into public.messages (conversation_id,sender_user_id,body)
      values ($1,$2,'Existing personal note')`, [personalId,actor]);
    const personal = await server.api(recipientCookie, "/api/messages/" + personalId);
    assert.equal(personal.status, 200, personal.text);
    assert.match(personal.text, /Existing personal note/);
    const personalPath = "/api/messages/" + personalId;
    const personalReply = (body) => server.api(actorCookie, personalPath + "/messages", { method: "POST", body: { body } });
    const blockPersonal = (blocked) => server.api(recipientCookie, personalPath + "/block", { method: "POST", body: { blocked } });
    const reply = await personalReply("Personal reply");
    assert.equal(reply.status, 201, reply.text);
    assert.equal((await blockPersonal(true)).body.blocked, true);
    assert.equal((await personalReply("Blocked reply")).status, 403);
    assert.equal((await blockPersonal(false)).body.blocked, false);
    assert.equal((await server.api(recipientCookie, personalPath + "/hide", { method: "POST" })).body.hidden, true);
    assert.equal((await personalReply("Personal reply after hiding")).status, 201);
    const visibleAgain = await server.api(recipientCookie, "/api/messages");
    assert.equal(visibleAgain.status, 200, visibleAgain.text);
    assert.ok(visibleAgain.body.conversations.some(({ id }) => id === personalId));
    runtime = new pg.Client({ connectionString: runtimeUrl.href });
    await runtime.connect();
    const query = runtime.query.bind(runtime);
    assert.equal((await query("select current_user, session_user")).rows[0].current_user, role);
    const command = "messages_staff.send_v2(uuid,text,text,uuid,uuid,uuid,text,uuid)";
    assert.equal(await scopedMessagesAdmissionOpen(query), false);
    await assert.rejects(query("select messages_staff.set_admission(true)"), { code: "42501" });
    await assert.rejects(query("select * from messages_staff.deliver_next()"), { code: "42501" });
    await assert.rejects(query("select * from messages_staff.send_receipt"), { code: "42501" });

    const roleSql = await readFile(new URL("runtime-role-check.sql", checks), "utf8");
    const roleCheck = async (pool) => (await pool.query(roleSql)).rows[0];
    const isolated = { effective_role: role, login_role: role, isolated_login_ready: true,
      inbox_acl_ready: false, operator_isolation_ready: true };
    assert.deepEqual(await roleCheck(server.pool), isolated);
    const ownerCheck = await roleCheck(client);
    assert.equal(ownerCheck.isolated_login_ready, false);
    assert.equal(ownerCheck.operator_isolation_ready, false);
    await client.query(`grant execute on function ${command} to ${role}`);
    assert.deepEqual(await roleCheck(server.pool), { ...isolated, inbox_acl_ready: true });
    assert.equal(await scopedMessagesAdmissionOpen(query), false);
    const key = createHash("sha256").update(randomUUID()).digest("base64url");
    const env = { OPTIMOVE_INBOX_INTERNAL_KEY: key };
    await client.query(`create role ${workerRole} login`);
    workerRoleCreated = true;
    const grants = await readFile(new URL("isolated-inbox-grants.sql.in", checks), "utf8");
    await client.query(grants.replaceAll("__inbox_runtime_role__", workerRole));
    assert.deepEqual(await f.one(`select
      has_column_privilege($1,'public.users','password_hash','SELECT') as passwords,
      has_table_privilege($1,'public.athletes','SELECT') as full_athletes,
      has_table_privilege($1,'public.messages','SELECT,INSERT,UPDATE,DELETE') as raw_messages,
      has_schema_privilege($1,'training_load','USAGE') as training_load`, [workerRole]),
      { passwords: false, full_athletes: false, raw_messages: false, training_load: false });
    const acl = await readFile(new URL("isolated-inbox-closed-acl.sql.in", checks), "utf8");
    const checkWorkerAcl = async () => (await client.query(acl.replaceAll("__inbox_runtime_role__", workerRole)))
      .find((result) => result.command === "SELECT").rows[0];
    assert.deepEqual(await checkWorkerAcl(), { scoped_grants_exact: false, admission_closed: true });
    await client.query(`revoke usage on schema messages_staff from ${role};
      revoke select on messages_staff.admission, messages_staff.scope from ${role};
      revoke execute on function ${command} from ${role}`);
    assert.deepEqual(await checkWorkerAcl(), { scoped_grants_exact: true, admission_closed: true });
    await client.query(`grant usage on schema messages_staff to ${role};
      grant select on messages_staff.admission, messages_staff.scope to ${role};
      grant execute on function ${command} to ${role}`);
    const workerUrl = new URL(db.url);
    workerUrl.username = workerRole;
    const workerArgs = [fileURLToPath(new URL("../src/scopedInboxServer.js", import.meta.url))];
    await assert.rejects(startInboxProcess(workerArgs, { ...env, DATABASE_URL: db.url }, "Scoped Inbox"),
      /Scoped Inbox startup refused/);
    worker = await startInboxProcess(workerArgs,
      { ...env, DATABASE_URL: workerUrl.href }, "Scoped Inbox");
    const gatewayEntry = `const { app } = await import('./backend/src/server.js');
      const { localInbox } = await import('./backend/src/scopedInboxLocal.js');
      localInbox.start();
      process.on('message', () => localInbox.stop());
      const server = app.listen(0, '127.0.0.1', async () => {
        for (let i=0; !localInbox.endpoint() && i<80; i++) await new Promise(resolve => setTimeout(resolve,100));
        if (!localInbox.endpoint()) throw new Error('Local Inbox did not start');
        console.log('Gateway listening on port ' + server.address().port);
      });`;
    const startGateway = () => startInboxProcess(["--input-type=module", "-e", gatewayEntry],
      { DATABASE_URL: db.url, OPTIMOVE_INBOX_DATABASE_URL: workerUrl.href, MESSAGES_SCOPED_SEND_ENABLED: "false" }, "Gateway");
    gateway = await startGateway();
    assert.equal((await fetch(worker.base + "/health")).status, 204);
    const privateSend = worker.base + "/internal/scoped-inbox/send";
    assert.equal((await fetch(privateSend, { method: "POST", headers: { cookie: actorCookie } })).status, 404);
    const anonymous = await fetch(privateSend, { method: "POST", headers: { "x-optimove-inbox-key": key } });
    assert.equal(anonymous.status, 401);
    await worker.stop();
    const personalThroughGateway = await gateway.api(recipientCookie, personalPath);
    assert.equal(personalThroughGateway.status, 200, personalThroughGateway.text);
    const closedSend = await gateway.api(actorCookie, "/api/messages/scoped-send", { method: "POST", body: {} });
    assert.equal(closedSend.status, 404, closedSend.text);
    const { rows: staffGrants } = await client.query(`select r.basic_key from public.permission_role_items i
      join public.permission_roles r on r.id=i.role_id
      join public.permission_role_changes change on change.role_id=r.id and change.revision_after=r.revision
      where i.permission_word='messages.send'
        and change.migration_name='migrations_v2/202701151150_messages_native_staff_grants.sql'
      order by r.basic_key`);
    assert.deepEqual(staffGrants.map((row) => row.basic_key), ["club_admin", "team_coach"]);
    assert.equal((await f.one("select not enabled and epoch=0 as closed from messages_staff.admission")).closed, true);
    // Rehearse the application refusing send without the grants as well.
    await editVariablesManageTestRole(client, "messages.send", false, ROLE_IDS.club_admin);
    await editVariablesManageTestRole(client, "messages.send", false, ROLE_IDS.team_coach);
    await client.query("select messages_staff.set_admission(true)");
    assert.equal(await scopedMessagesAdmissionOpen(query), true);
    assert.equal(await scopedMessagesAdmissionOpen(client.query.bind(client)), false, "owner route refuses live admission");
    const body = { recipientUserId: recipient, workspaceContext: "team:" + team, body: "v138 note", requestId: randomUUID() };
    const send = async (input) => {
      const response = await gateway.api(actorCookie, "/api/messages/scoped-send",
        { method: "POST", body: input });
      return { code: response.status, value: response.body };
    };
    const req = { user: { id: actor }, sessionToken };
    assert.equal(await loadScopedMessagesAudience(query, req), null);
    const deniedPicker = await gateway.api(actorCookie, "/api/messages");
    assert.equal(deniedPicker.status, 200, deniedPicker.text);
    assert.equal(deniedPicker.body.staffSend, undefined);
    assert.equal((await send(body)).code, 404);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.club_admin);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);
    const audience = await loadScopedMessagesAudience(query, req);
    assert.ok(audience, "The dedicated role must load the scoped recipient picker");
    assert.equal(audience.contextKey, body.workspaceContext);
    assert.deepEqual(audience.recipients.map(({ userId }) => userId), [recipient]);
    const picker = await gateway.api(actorCookie, "/api/messages");
    assert.equal(picker.status, 200, picker.text);
    assert.deepEqual(picker.body.staffSend, audience);
    const outsiderSend = await gateway.api(outsiderCookie, "/api/messages/scoped-send", { method: "POST", body });
    assert.equal(outsiderSend.status, 404, outsiderSend.text);
    const sent = await send(body);
    assert.equal(sent.code, 201);
    assert.deepEqual(await send(body), { code: 200, value: sent.value });
    const { messageId, conversationId } = sent.value;
    assert.deepEqual(await loadScopedMessagesAudience(query, req, conversationId), audience);
    const actorThread = await gateway.api(actorCookie, "/api/messages/" + conversationId);
    assert.equal(actorThread.status, 200, actorThread.text);
    assert.deepEqual(actorThread.body.staffSend, audience);
    const inbox = await gateway.api(recipientCookie, "/api/messages/" + conversationId);
    assert.equal(inbox.status, 200);
    assert.match(inbox.text, /v138 note/);
    assert.equal(inbox.body.staffSend?.contextKey, "team:" + team);
    assert.deepEqual(inbox.body.staffSend.recipients.map(({ userId }) => userId), [actor]);
    const athleteReplyInput = { recipientUserId: actor, workspaceContext: "team:" + team, conversationId,
      body: "Athlete reply in the same thread", requestId: randomUUID() };
    const athleteSend = (input) => gateway.api(recipientCookie, "/api/messages/scoped-send", { method: "POST", body: input });
    assert.equal((await athleteSend({ ...athleteReplyInput, conversationId: null })).status, 404);
    assert.equal((await athleteSend({ ...athleteReplyInput, recipientUserId: outsider })).status, 404);
    assert.equal((await athleteSend({ ...athleteReplyInput, workspaceContext: "team:" + randomUUID() })).status, 404);
    const athleteReply = await athleteSend(athleteReplyInput);
    assert.equal(athleteReply.status, 201, athleteReply.text);
    assert.equal(athleteReply.body.conversationId, conversationId);
    const replayReply = await athleteSend(athleteReplyInput);
    assert.equal(replayReply.status, 200, replayReply.text);
    assert.deepEqual(replayReply.body, athleteReply.body);
    assert.deepEqual(await f.one(`select r.actor_user_id,r.recipient_user_id,r.conversation_id,d.outcome,d.notification_id
      from messages_staff.send_receipt r join messages_staff.send_delivery d on d.message_id=r.message_id
      where r.request_id=$1 and r.message_id=$2`, [athleteReplyInput.requestId,athleteReply.body.messageId]),
      { actor_user_id: recipient, recipient_user_id: actor, conversation_id: conversationId, outcome: "pending", notification_id: null });
    const coachInbox = await gateway.api(actorCookie, "/api/messages/" + conversationId);
    assert.match(coachInbox.text, /Athlete reply in the same thread/);
    const coachReply = await send({ ...body, conversationId, body: "Coach reply in the same thread", requestId: randomUUID() });
    assert.equal(coachReply.code, 201);
    assert.equal(coachReply.value.conversationId, conversationId);
    const toggleThreadBlock = (blocked) => gateway.api(actorCookie, "/api/messages/" + conversationId + "/block",
      { method: "POST", body: { blocked } });
    assert.equal((await toggleThreadBlock(true)).body.blocked, true);
    assert.equal((await athleteSend({ ...athleteReplyInput, requestId: randomUUID() })).status, 403);
    assert.equal((await toggleThreadBlock(false)).body.blocked, false);
    await client.query("update public.athlete_memberships set ends_at=clock_timestamp() where athlete_id=$1 and team_id=$2", [athlete.id,team]);
    const leftTeam = await gateway.api(recipientCookie, "/api/messages/" + conversationId);
    assert.equal(leftTeam.status, 200, leftTeam.text);
    assert.equal(leftTeam.body.staffSend, undefined);
    assert.equal((await athleteSend({ ...athleteReplyInput, requestId: randomUUID() })).status, 404);
    await client.query("update public.athlete_memberships set ends_at=null where athlete_id=$1 and team_id=$2", [athlete.id,team]);
    await editVariablesManageTestRole(client, "messages.send", false, ROLE_IDS.team_coach);
    const revokedCoach = await gateway.api(recipientCookie, "/api/messages/" + conversationId);
    assert.equal(revokedCoach.body.staffSend, undefined);
    assert.equal((await athleteSend({ ...athleteReplyInput, requestId: randomUUID() })).status, 404);
    await editVariablesManageTestRole(client, "messages.send", true, ROLE_IDS.team_coach);

    await f.grantClub(actor, club);
    await client.query("update public.user_workspace_preferences set workspace_type='club', scope_id=$2 where user_id=$1", [actor,club]);
    const clubThread = await send({ ...body, workspaceContext: "club:" + club, requestId: randomUUID() });
    assert.equal(clubThread.code, 201);
    const clubInbox = await gateway.api(recipientCookie, "/api/messages/" + clubThread.value.conversationId);
    assert.equal(clubInbox.status, 200, clubInbox.text);
    assert.equal(clubInbox.body.staffSend, undefined);
    assert.equal((await athleteSend({ ...athleteReplyInput, workspaceContext: "club:" + club,
      conversationId: clubThread.value.conversationId, requestId: randomUUID() })).status, 404);
    await client.query("update public.user_workspace_preferences set workspace_type='team', scope_id=$2 where user_id=$1", [actor,team]);
    const recipientList = await gateway.api(recipientCookie, "/api/messages");
    assert.equal(recipientList.status, 200, recipientList.text);
    assert.ok(recipientList.body.conversations.some(({ id }) => id === conversationId));
    const outsiderList = await gateway.api(outsiderCookie, "/api/messages");
    assert.equal(outsiderList.status, 200, outsiderList.text);
    assert.ok(!outsiderList.body.conversations.some(({ id }) => id === conversationId));
    assert.equal((await gateway.api(outsiderCookie, "/api/messages/" + conversationId)).status, 404);
    await assert.rejects(query("insert into public.messages(conversation_id,sender_user_id,body) values($1,$2,'v138 legacy probe')",
      [conversationId,actor]), { code: "23514" });
    const intent = () => f.one("select outcome, notification_id from messages_staff.send_delivery where message_id=$1", [messageId]);
    assert.deepEqual(await intent(), { outcome: "pending", notification_id: null });
    assert.deepEqual((await client.query("select * from messages_staff.deliver_next()")).rows, []);
    await assert.rejects(query("update messages_staff.in_app_delivery set enabled=true"), { code: "42501" });
    const deliveryEnv = { MESSAGES_DELIVERY_WORKER_ENABLED: "true" };
    const deliveryPool = new pg.Pool({ connectionString: db.url, max: 2 });
    try {
      await client.query("update messages_staff.in_app_delivery set enabled=true where singleton");
      assert.deepEqual(await runScopedMessageDeliveryOnce({ pool: deliveryPool, env: {} }), { state: "disabled" });
      assert.deepEqual(await intent(), { outcome: "pending", notification_id: null });
      const drains = await Promise.all(Array.from({ length: 2 }, () =>
        runScopedMessageDeliveryOnce({ pool: deliveryPool, env: deliveryEnv })));
      assert.equal(drains.reduce((count, drain) => count + drain.published, 0), 4);
      const firstNotice = await intent();
      assert.equal(firstNotice.outcome, "published");
      assert.ok(firstNotice.notification_id);
      assert.equal((await f.one(`select count(*)::int as count from public.app_notifications
        where dedupe_key='scoped-message:' || $1::uuid`, [messageId])).count, 1);
      const athleteNotices = await gateway.api(recipientCookie, "/api/notifications");
      const notice = athleteNotices.body.notifications.find(({ id }) => id === firstNotice.notification_id);
      assert.equal(notice?.type, "scoped_message_received");
      assert.equal(notice.entity_type, "message_conversation");
      assert.equal(notice.entity_id, conversationId);
      assert.equal(notice.body, null, "notification contains no message text");
      assert.equal((await gateway.api(outsiderCookie, "/api/notifications/" + notice.id + "/read", { method: "POST" })).status, 404);
      const coachNotices = await gateway.api(actorCookie, "/api/notifications");
      assert.equal(coachNotices.body.notifications.filter(({ type }) => type === "scoped_message_received").length, 1);
      assert.equal((await gateway.api(recipientCookie, "/api/notifications/" + notice.id + "/read", { method: "POST" })).status, 200);
      assert.ok((await gateway.api(recipientCookie, "/api/notifications")).body.notifications.find(({ id }) => id === notice.id).read_at);

      const blockedNotice = await send({ ...body, conversationId, requestId: randomUUID() });
      assert.equal(blockedNotice.code, 201);
      const personalBlock = (blocked) => gateway.api(actorCookie, personalPath + "/block",
        { method: "POST", body: { blocked } });
      assert.equal((await personalBlock(true)).body.blocked, true);
      assert.deepEqual(await runScopedMessageDeliveryOnce({ pool: deliveryPool, env: deliveryEnv }),
        { state: "drained", published: 0, suppressed: 1 });
      assert.deepEqual(await f.one("select outcome,notification_id from messages_staff.send_delivery where message_id=$1",
        [blockedNotice.value.messageId]), { outcome: "suppressed", notification_id: null });
      assert.equal((await personalBlock(false)).body.blocked, false);
    } finally {
      await client.query("update messages_staff.in_app_delivery set enabled=false where singleton");
      await deliveryPool.end();
    }
    const heldNotice = await send({ ...body, conversationId, requestId: randomUUID() });
    assert.equal(heldNotice.code, 201);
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
    const pausedActor = await gateway.api(actorCookie, "/api/messages/" + conversationId);
    assert.equal(pausedActor.status, 200, pausedActor.text);
    assert.equal(pausedActor.body.staffSend, undefined);
    const afterPause = await gateway.api(recipientCookie, "/api/messages/" + conversationId);
    assert.equal(afterPause.status, 200, afterPause.text);
    assert.match(afterPause.text, /v138 note/);
    gateway.sendControl("stop");
    for (let attempt = 0; attempt < 20; attempt++) {
      if ((await send({ ...body, requestId: randomUUID() })).code === 503) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal((await send({ ...body, requestId: randomUUID() })).code, 503);
    assert.equal((await gateway.api(recipientCookie, personalPath)).status, 200);
    const logout = await gateway.api(actorCookie, "/api/auth/logout", { method: "POST" });
    assert.equal(logout.status, 200, logout.text);
    assert.equal((await gateway.api(actorCookie, "/api/messages")).status, 401);
    await assert.rejects(client.query("select messages_staff.set_admission(true)"), { code: "55000" });
    assert.deepEqual((await client.query("select enabled, login_role= session_user and operator_role=current_user as owner from messages_staff.admission_audit order by enabled desc")).rows,
      [{ enabled: true, owner: true }, { enabled: false, owner: true }]);
    assert.deepEqual(await f.one("select outcome,notification_id from messages_staff.send_delivery where message_id=$1",
      [heldNotice.value.messageId]), { outcome: "pending", notification_id: null });
    const workerPresent = async () => (await f.one(
      "select exists(select from pg_stat_activity where datname=current_database() and usename=$1) as present",
      [workerRole],
    )).present;
    for (let attempt = 0; attempt < 100 && await workerPresent(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(await workerPresent(), false, "the stopped child releases its database connections");
    restartGateway = await startGateway();
    assert.equal(await workerPresent(), true, "there must be a live child before terminating the parent");
    await restartGateway.stop();
    for (let attempt = 0; attempt < 100 && await workerPresent(); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(await workerPresent(), false, "terminating the parent disconnects the Inbox child");
  } finally {
    try {
      await runtime?.end();
      await restartGateway?.stop();
      await gateway?.stop();
      await worker?.stop();
      if (workerRoleCreated) await client.query(`drop owned by ${workerRole}; drop role ${workerRole}`);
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
