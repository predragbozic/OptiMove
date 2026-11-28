import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";
import { inspectSourceHostOperatorRequest, runSourceHostOperatorRequest } from "../src/sourceHostOperator.js";

test("host command waits without row locks, rechecks active attempts, and records one authorized effect", async () => {
  const lab = await createPagesDatabase({ through: "202612241000", label: "host_operator" });
  const { client } = lab;
  const operator = new Client({ connectionString: lab.url, statement_timeout: 1000 });
  const holder = new Client({ connectionString: lab.url });
  const command = "training_load.source_host_operator_command(text,uuid,text,text,text,bigint,text,text)";
  try {
    await client.query(`
      create role opt_operator_fixture login;
      create role opt_operator_outside login;
      grant usage on schema training_load to opt_operator_outside;
      alter default privileges in schema training_load grant select on tables to opt_operator_outside;
      alter default privileges in schema training_load grant execute on functions to opt_operator_outside;
    `);
    await client.query(await readFile(new URL("./support/source-host-operator-fixture.sql", import.meta.url), "utf8"));
    await client.query("grant optimove_source_host_operator to opt_operator_fixture");
    await operator.connect();
    await holder.connect();
    await operator.query("set session authorization opt_operator_fixture");
    await holder.query("set session authorization opt_operator_outside");
    const query = operator.query.bind(operator);
    const request = (extra = {}) => ({
      requestId: randomUUID(), source: "gpexe", host: "server3", expectedState: "approved",
      expectedGeneration: "0", targetState: "retired", reason: "Planned host maintenance", ...extra,
    });
    const input = request();
    await assert.rejects(inspectSourceHostOperatorRequest(holder.query.bind(holder), input), { code: "42501" });
    await assert.rejects(holder.query("select * from training_load.source_host_operator_receipts"), { code: "42501" });
    const access = (await operator.query(`
      select has_table_privilege(current_user,'training_load.source_provider_attempts','SELECT') as attempts,
        has_table_privilege(current_user,'training_load.source_host_catalog','UPDATE') as catalog,
        has_table_privilege(current_user,'training_load.source_host_operator_receipts','SELECT') as audit,
        has_function_privilege(current_user,$1,'EXECUTE') as command
    `, [command])).rows[0];
    assert.deepEqual(access, { attempts: false, catalog: false, audit: false, command: true });
    assert.deepEqual(await inspectSourceHostOperatorRequest(query, input), { status: "ready" });
    assert.deepEqual(await inspectSourceHostOperatorRequest(query, request({ host: "unknown_host" })), { status: "missing" });
    assert.deepEqual(await runSourceHostOperatorRequest(query, request({ targetState: "approved" }), 1000),
      { status: "unchanged", generation: "0" });

    const world = fixtures(client);
    const actor = await world.user("Provider test administrator");
    const club = await world.club("Provider host retirement club");
    await world.grantPlatform(actor);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [actor]);
    const session = (await client.query(
      "insert into public.auth_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '1 hour') returning id",
      [actor, randomUUID()],
    )).rows[0].id;
    const connection = (await client.query(`
      insert into training_load.source_credential_connections(source_system,owner_scope,owner_club_id,host_key,account_label,credential_kind,created_by_user_id)
      values('gpexe','club',$1,'server3','Disposable host operator','exchanged_token',$2) returning id
    `, [club, actor])).rows[0].id;
    const nonce = createHash("sha256").update(randomUUID()).digest();
    const attemptId = randomUUID();
    const claim = async (cmd, outcome = null) => (await client.query(`
      select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,'platform','platform_admin','test',null,null,30000,100,$8) as result
    `, [cmd, attemptId, nonce, actor, session, club, connection, outcome])).rows[0].result;
    await openClaimStoreFixture(client);
    await client.query("begin");
    assert.equal(await claim("reserve"), "reserved");
    const racing = await runSourceHostOperatorRequest(query, input, 150);
    assert.deepEqual(racing, { status: "busy" });
    await client.query("commit");
    assert.equal(await claim("consume"), "dispatching");
    const audit = async () => (await client.query(
      "select actor::text,request_id,command,generation::text from training_load.source_host_operator_receipts order by generation",
    )).rows;
    assert.deepEqual(await audit(), []);
    const stayedWaiting = runSourceHostOperatorRequest(query, input, 3000);
    await delay(150);
    await client.query("set lock_timeout='200ms'");
    try {
      await client.query("update training_load.source_host_catalog set note=note where host_key='server3'");
    } finally {
      await client.query("reset lock_timeout");
    }
    assert.deepEqual(await inspectSourceHostOperatorRequest(query, request({ host: "e03" })), { status: "ready" });
    assert.deepEqual(await audit(), []);
    assert.equal(await claim("finalize", "not_sent"), "not_sent");
    assert.deepEqual(await stayedWaiting, { status: "changed", generation: "1" });
    let applies = 0;
    const lostAnswer = async (sql, args) => {
      const result = await query(sql, args);
      if (args[0] === "apply") {
        applies++;
        throw new Error("test commit acknowledgement lost");
      }
      return result;
    };
    const restore = request({ expectedState: "retired", expectedGeneration: "1", targetState: "approved" });
    await assert.rejects(runSourceHostOperatorRequest(lostAnswer, restore, 1000), /acknowledgement lost/);
    assert.equal(applies, 1);
    assert.deepEqual(await inspectSourceHostOperatorRequest(query, restore), { status: "replayed", generation: "2" });
    assert.deepEqual(await runSourceHostOperatorRequest(query, input, 1000), { status: "replayed", generation: "1" });
    assert.deepEqual(await runSourceHostOperatorRequest(query, request(), 1000), { status: "stale" });
    assert.deepEqual(await runSourceHostOperatorRequest(query, { ...input, reason: "Different command" }, 1000),
      { status: "request_mismatch" });
    await client.query(`
      create function training_load.fixture_refuse_host_audit() returns trigger language plpgsql as $test$
      begin raise exception 'fixture audit unavailable'; end
      $test$;
      create trigger fixture_refuse_host_audit before insert on training_load.source_host_operator_receipts
        for each row execute function training_load.fixture_refuse_host_audit();
    `);
    await assert.rejects(runSourceHostOperatorRequest(query, request({ expectedGeneration: "2" }), 1000),
      /fixture audit unavailable/);
    const persisted = (await client.query(
      "select state,provider_generation::text as generation from training_load.source_host_catalog where source_system='gpexe' and host_key='server3'",
    )).rows[0];
    assert.deepEqual(persisted, { state: "approved", generation: "2" });
    const journal = await audit();
    assert.deepEqual(journal.map(({ actor, request_id, generation }) => [actor, request_id, generation]), [
      ["opt_operator_fixture", input.requestId, "1"], ["opt_operator_fixture", restore.requestId, "2"],
    ]);
  } finally {
    await client.query("rollback").catch(() => {});
    await Promise.allSettled([operator.end(), holder.end()]);
    await client.query("drop owned by opt_operator_outside, opt_operator_fixture, optimove_source_host_operator").catch(() => {});
    await client.query("drop role if exists opt_operator_outside, opt_operator_fixture, optimove_source_host_operator");
    await lab.drop();
  }
});
