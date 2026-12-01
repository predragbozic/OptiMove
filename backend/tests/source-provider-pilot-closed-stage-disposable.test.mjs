import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";
import { encryptCredential, generateKeyEntry, parseKeyring } from "../src/sourceCredentialCrypto.js";

test("disposable Sources admission runs only durable Test and preserves its evidence after close", async () => {
  const lab = await createPagesDatabase({ through: "202701071000", label: "sources_test_only" });
  const { client } = lab;
  const originals = Object.fromEntries(["OPTIMOVE_SOURCES_TEST_ROUTE", "SOURCE_CREDENTIAL_KEYS",
    "SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION", "DATABASE_URL"].map(key => [key, process.env[key]]));
  const keyEntry = generateKeyEntry(1);
  let server;
  let setFetch;
  try {
    const w = fixtures(client);
    const club = await w.club("Test-only club");
    const team = await w.team(club, "Mounted Test team");
    const actor = await w.user("Mounted Test operator");
    await w.grantPlatform(actor);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [actor]);
    const id = randomUUID();
    const secret = "private-fixture-placeholder";
    const credential = encryptCredential(secret, {
      connectionId:id,ownerScope:"club",ownerClubId:club,ownerTeamId:null,
      sourceSystem:"gpexe",hostKey:"server3",credentialKind:"exchanged_token",
    }, parseKeyring(keyEntry));
    await client.query(`
      insert into training_load.source_credential_connections(id,source_system,owner_scope,owner_club_id,host_key,
        account_label,credential_kind,created_by_user_id,state,last_verified_at,
        credential_ciphertext,credential_nonce,credential_auth_tag,credential_key_version)
      values($1,'gpexe','club',$2,'server3','Local Test','exchanged_token',$3,'verified',now(),$4,$5,$6,$7)
    `,[id,club,actor,credential.ciphertext,credential.nonce,credential.authTag,credential.keyVersion]);
    process.env.OPTIMOVE_SOURCES_TEST_ROUTE="true";
    process.env.SOURCE_CREDENTIAL_KEYS=keyEntry;
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION="1";
    server=await startServer(lab.url);
    ({setSourceFetchForTests:setFetch}=await import("../src/sourceConnectionService.js"));
    const cookie=await server.cookieFor(actor);
    const call=()=>server.api(cookie,"/api/training-load/sources/gpexe/connections/"+id+"/test",{method:"POST",body:{}});
    const { id: session } = await w.one("select id from public.auth_sessions where user_id=$1", [actor]);
    const claim = (operation) => client.query(`
      select training_load.source_provider_claim_command('reserve',$1,$2,$3,$4,$5,$6,
        'platform','platform_admin',$7,$8,$9,20000,100,null) as state
    `, [randomUUID(), randomBytes(32), actor, session, club, id, operation,
      operation === "bind" ? team : null, operation === "bind" ? "9101" : null]);
    await client.query(`insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id)
      values($1,'9101',$2)`, [team, actor]);

    assert.deepEqual((await claim("test")).rows, [{ state: "disabled" }]);
    await assert.rejects(client.query("update training_load.source_provider_admission set enabled=true where singleton"));
    const checks = new URL("../../docs/runbooks/sources-pilot-closed-rehearsal/", import.meta.url);
    const preflight = await readFile(new URL("preflight.sql", checks), "utf8");
    await client.query(preflight);
    await client.query("begin");
    try {
      await client.query(`create trigger unexpected_pilot_guard before truncate
        on training_load.source_provider_admission for each statement
        execute function training_load.source_provider_store_closed()`);
      await assert.rejects(client.query(preflight), /exact unused v127/);
    } finally {
      await client.query("rollback");
    }
    await lab.applyThrough("202701081000");
    assert.deepEqual((await client.query(await readFile(new URL("postcheck.sql", checks), "utf8"))).rows, [{
      exact_migration: true, team_lock_matches: true, pilot_closed: true, no_attempts: true, physical_closure: true, closure_triggers: true, private_claim: true,
    }]);
    assert.deepEqual((await client.query(
      "select enabled, epoch::int, test_only, pilot_actor from training_load.source_provider_admission where singleton"
    )).rows, [{ enabled: false, epoch: 0, test_only: false, pilot_actor: null }]);
    await assert.rejects(client.query("update training_load.source_provider_admission set enabled=true where singleton"));
    const sql = await readFile(new URL("./support/source-provider-pilot-terminal-rehearsal.sql", import.meta.url), "utf8");
    await client.query("begin");
    try {
      await client.query("select set_config('optimove.test_sources_pilot_actor',$1,true)", [actor]);
      await client.query(sql);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }

    for (const operation of ["connect", "reconnect", "bind"]) {
      assert.deepEqual((await claim(operation)).rows, [{ state: "missing" }]);
    }
    assert.deepEqual(await w.one("select count(*)::int as n from training_load.source_provider_attempts"), { n: 0 });
    const exitPilot = "update training_load.source_provider_admission set enabled=false, test_only=false where singleton";
    let sends = 0;
    setFetch(async (url, init) => {
      sends++;
      await assert.rejects(client.query(exitPilot), { code: "55000", message: "Sources Test attempts must settle before exit" });
      assert.equal(String(url), "https://server3.gpexe.com/rest/v1/team/");
      assert.equal(init.headers.Authorization, "Token " + secret);
      return new Response(JSON.stringify([{ id: 9101, name: "Fixture team" }]),
        { headers: { "content-type": "application/json", "x-total-count": "1" } });
    });
    const unopened = randomUUID();
    await client.query(`
      insert into training_load.source_credential_connections(id,source_system,owner_scope,owner_club_id,host_key,
        account_label,credential_kind,created_by_user_id,state)
      values($1,'gpexe','club',$2,'server3','Unconnected Test','exchanged_token',$3,'not_connected')
    `, [unopened, club, actor]);
    const requestBody = { username: "synthetic-user", password: "synthetic-password" };
    const root = "/api/training-load/sources/gpexe/connections/";
    for (const [operation, body] of [
      ["connect", requestBody],
      ["reconnect", { ...requestBody, confirmation: { sourceSystem: "gpexe", ownerClubId: club, affectedTeamCount: 0 } }],
      ["bindings", { teamId: team, sourceTeamId: "9101" }],
    ]) {
      const blocked = await server.api(cookie, root + (operation === "connect" ? unopened : id) + "/" + operation, { method: "POST", body });
      assert.equal(blocked.status, 409, operation + ": " + blocked.text);
      assert.deepEqual(blocked.body, { error: "try_again", message: "Only Test connection is available right now." }, operation);
    }
    const foreignClub = await w.club("Foreign fixture club");
    const foreignTeam = await w.team(foreignClub, "Foreign fixture team");
    const bindPath = root + id + "/bindings";
    const bind = teamId => server.api(cookie, bindPath, { method: "POST", body: { teamId, sourceTeamId: "9101" } });
    const foreign = await bind(foreignTeam);
    const missing = await bind(randomUUID());
    assert.equal(foreign.status, 404, foreign.text);
    assert.equal(missing.status, foreign.status);
    assert.equal(missing.text, foreign.text);
    assert.equal(sends, 0, "only Test can send a provider request in this admission");
    assert.deepEqual(await w.one("select count(*)::int as n from training_load.source_provider_attempts"), { n: 0 });
    const other = await w.user("Other platform administrator");
    await w.grantPlatform(other);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [other]);
    const otherCookie = await server.cookieFor(other);
    const denied = await server.api(otherCookie, root + id + "/test", { method: "POST", body: {} });
    const missingConnection = await server.api(otherCookie, root + randomUUID() + "/test", { method: "POST", body: {} });
    assert.equal(denied.status, 404, denied.text);
    assert.equal(denied.text, missingConnection.text);
    assert.equal(sends, 0, "a second otherwise authorized administrator cannot contact the provider");
    const tested = await call();
    assert.equal(tested.status, 200, tested.text);
    assert.equal(tested.body.result.state, "verified");
    const attempts = async () => (await client.query(
      "select id, operation, state, admission_epoch from training_load.source_provider_attempts order by id")).rows;
    const evidence = await attempts();
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0].operation, "test");
    assert.equal(evidence[0].state, "succeeded");
    assert.equal(evidence[0].admission_epoch, "1");

    await client.query(exitPilot);
    assert.deepEqual((await client.query(
      "select enabled, epoch::int, test_only, pilot_actor from training_load.source_provider_admission where singleton"
    )).rows, [{ enabled: false, epoch: 1, test_only: false, pilot_actor: actor }]);
    for (const forbidden of [
      exitPilot,
      "update training_load.source_provider_admission set enabled=true, test_only=true where singleton",
      "update training_load.source_provider_admission set epoch=0, pilot_actor=null where singleton",
      "update training_load.source_provider_admission set epoch=2 where singleton",
      "update training_load.source_provider_admission set pilot_actor=null where singleton",
      "delete from training_load.source_provider_admission where singleton",
      "insert into training_load.source_provider_admission(singleton, enabled, epoch) values (false, false, 0)",
      "truncate training_load.source_provider_admission",
    ]) await assert.rejects(client.query(forbidden), { code: "55000", message: "Sources Test pilot transition refused" });
    const refused = await call();
    assert.equal(refused.status, 409, refused.text);
    assert.equal(refused.body.error, "try_again");
    assert.equal(sends, 1, "the reclosed route did not fall back or resend");
    assert.deepEqual(await attempts(), evidence);
  } finally {
    setFetch?.(null);
    try { await server?.stop(); } finally {
      for (const [key, value] of Object.entries(originals)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await lab.drop();
    }
  }
});
