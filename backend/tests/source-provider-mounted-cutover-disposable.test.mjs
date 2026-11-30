import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";
import { encryptCredential, generateKeyEntry, parseKeyring } from "../src/sourceCredentialCrypto.js";

test("armed Sources mount preserves the first epoch, team isolation and no fallback after close", async () => {
  const lab = await createPagesDatabase({ through: "202612291000", label: "source_mounted_cutover" });
  const { client } = lab;
  const originals = Object.fromEntries(["OPTIMOVE_SOURCES_TEST_ROUTE","SOURCE_CREDENTIAL_KEYS",
    "SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION","DATABASE_URL"].map(key => [key, process.env[key]]));
  const keyEntry = generateKeyEntry(1);
  let server;
  let unarmed;
  let previous;
  let setFetch;
  let allowLegacy;
  let legacy;
  try {
    const w = fixtures(client);
    const club = await w.club("Mounted Test club");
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
    previous = await previousDashboardServer(lab.url, { OPTIMOVE_SOURCES_TEST_ROUTE: "false" },
      "d113bd569b209b8f2dbe7f14414b34be7ab7b3bc");
    const testPath = "/api/training-load/sources/gpexe/connections/" + id + "/test";
    const invalidBody = { unexpected: true };
    const previousInvalid = await fetch(previous.baseUrl + testPath, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(invalidBody),
    });
    const armedInvalid = await server.api(cookie, testPath, { method: "POST", body: invalidBody });
    assert.equal(previousInvalid.status, 400);
    assert.deepEqual([armedInvalid.status, armedInvalid.body], [previousInvalid.status, await previousInvalid.json()]);
    let notifyLegacy;
    const reachedLegacy=new Promise(resolve => { notifyLegacy=resolve; });
    const holdLegacy=new Promise(resolve => { allowLegacy=resolve; });
    let requests=0;
    setFetch(async (url, init) => {
      assert.equal(String(url),"https://server3.gpexe.com/rest/v1/team/");
      assert.equal(init.headers.Authorization,"Token "+secret);
      requests++;
      if (requests === 1) {
        notifyLegacy();
        await holdLegacy;
      }
      return new Response(JSON.stringify([{id:111,name:"Test team"}]),
        {headers:{"content-type":"application/json","x-total-count":"1"}});
    });
    legacy=call();
    await Promise.race([reachedLegacy, legacy.then(result=>assert.fail(result.text))]);
    await client.query("begin");
    try {
      await assert.rejects(client.query("lock table training_load.source_provider_admission in access exclusive mode nowait"),{code:"55P03"});
    } finally { await client.query("rollback"); }
    allowLegacy();
    const before=await legacy;
    assert.equal(before.status,200,before.text);
    assert.equal(before.body.result.state,"verified");
    const count=()=>w.one("select count(*)::int as count from training_load.source_provider_attempts");
    assert.deepEqual(await count(),{count:0});

    await openClaimStoreFixture(client);
    const after=await call();
    assert.equal(after.status,200,after.text);
    assert.equal(after.body.result.state,"verified");
    assert.deepEqual(await count(),{count:1});
    assert.equal((await w.one("select state from training_load.source_provider_attempts")).state,"succeeded");
    assert.equal(requests,2);


    // Reserve a target team through another actor and connection. The armed
    // HTTP Bind must refuse the team even when its actor and connection are free.
    const independent = await w.team(club, "Independent mounted team");
    const binder = await w.user("Mounted Bind operator");
    await w.grantPlatform(binder);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [binder]);
    await client.query(`insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id)
      values($1,'9101',$3),($2,'9102',$3)`, [team, independent, actor]);
    const binderConnection = randomUUID();
    const binderCredential = encryptCredential(secret, {
      connectionId:binderConnection, ownerScope:"club", ownerClubId:club, ownerTeamId:null,
      sourceSystem:"gpexe", hostKey:"server3", credentialKind:"exchanged_token",
    }, parseKeyring(keyEntry));
    await client.query(`insert into training_load.source_credential_connections(id,source_system,owner_scope,owner_club_id,host_key,
      account_label,credential_kind,created_by_user_id,state,last_verified_at,
      credential_ciphertext,credential_nonce,credential_auth_tag,credential_key_version)
      values($1,'gpexe','club',$2,'server3','Independent Bind','exchanged_token',$3,'verified',now(),$4,$5,$6,$7)`,
    [binderConnection, club, binder, binderCredential.ciphertext, binderCredential.nonce, binderCredential.authTag, binderCredential.keyVersion]);
    const { id: actorSession } = await w.one("select id from public.auth_sessions where user_id=$1", [actor]);
    const attempt = randomUUID();
    const digest = randomBytes(32);
    const claim = async (command, outcome = null) => (await w.one(`
      select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,'platform','platform_admin','bind',$8,'9101',20000,100,$9) as state
    `, [command, attempt, digest, actor, actorSession, club, id, team, outcome])).state;
    assert.equal(await claim("reserve"), "reserved");
    assert.equal(await claim("consume"), "dispatching");
    const binderCookie = await server.cookieFor(binder);
    const bind = (teamId, sourceTeamId) => server.api(binderCookie,
      "/api/training-load/sources/gpexe/connections/" + binderConnection + "/bindings",
      { method: "POST", body: { teamId, sourceTeamId } });
    const targetReads = [];
    setFetch(async (url, init) => {
      const targetUrl = String(url);
      assert.match(targetUrl, /^https:\/\/server3\.gpexe\.com\/rest\/v1\/team\/910[12]\/$/);
      assert.equal(init.headers.Authorization, "Token " + secret);
      targetReads.push(targetUrl.split("/").at(-2));
      return new Response(JSON.stringify({ id: Number(targetReads.at(-1)), name: "Mounted Bind team" }),
        { headers: { "content-type": "application/json" } });
    });
    await assert.rejects(client.query("select training_load.hold_gpexe_team_lock($1,'binding')", [team]),
      { code: "P0001", message: /GPEXE check, import or connection change is running/ });
    const refused = await bind(team, "9101");
    assert.equal(refused.status, 409, refused.text);
    assert.equal(refused.body.error, "try_again");
    assert.deepEqual(targetReads, [], "the reserved team did not reach the provider");
    assert.deepEqual(await w.one("select count(*)::int as n from training_load.source_team_bindings where team_id=$1", [team]), { n: 0 });
    const parallel = await bind(independent, "9102");
    assert.equal(parallel.status, 201, parallel.text);
    assert.deepEqual(targetReads, ["9102"], "another team proceeds while the first team is reserved");
    assert.equal((await w.one("select state from training_load.source_provider_attempts where id=$1", [attempt])).state, "dispatching");
    assert.equal(await claim("finalize", "not_sent"), "not_sent");
    const afterRelease = await bind(team, "9101");
    assert.equal(afterRelease.status, 201, afterRelease.text);
    assert.deepEqual(targetReads, ["9102", "9101"]);
    assert.deepEqual(await w.one("select count(*)::int as n from training_load.source_team_bindings where team_id=$1 and state='active'", [team]), { n: 1 });

    await client.query("alter table training_load.source_provider_admission add column test_only boolean not null default true");
    const today = new Date().toISOString().slice(0, 10);
    const activeTeamPath = "/api/training-load/gpexe/teams/" + team;
    const blockedCheck = await server.api(cookie, activeTeamPath + "/checks",
      { method: "POST", body: { from: today, to: today } });
    assert.equal(blockedCheck.status, 409, blockedCheck.text);
    assert.equal(blockedCheck.body.error, "try_again");
    assert.equal(blockedCheck.body.message, "Import Check is paused while the source connection is being tested.");
    const blockedLoad = await server.api(cookie, activeTeamPath + "/athlete-identities/loads",
      { method: "POST", body: { requestKey: randomUUID() } });
    assert.equal(blockedLoad.status, 409, blockedLoad.text);
    assert.equal(blockedLoad.body.error, "try_again");
    assert.deepEqual(targetReads, ["9102", "9101"], "neither gated route sends a provider request");

    await client.query("update training_load.source_provider_admission set enabled=false where singleton");
    const closed=await call();
    assert.equal(closed.status,409,closed.text);
    assert.equal(closed.body.error,"try_again");
    assert.equal(requests,2,"a Test after emergency close did not use legacy transport");

    const currentBuild = execFileSync("git", ["rev-parse", "HEAD"], { cwd: new URL("../../", import.meta.url), encoding: "utf8" }).trim();
    unarmed = await previousDashboardServer(lab.url, { OPTIMOVE_SOURCES_TEST_ROUTE: "false" }, currentBuild);
    const response = await fetch(unarmed.baseUrl + "/api/training-load/sources/gpexe/connections/" + id + "/test", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, "try_again");
    assert.deepEqual(await count(),{count:2});

    const day = new Date().toISOString().slice(0, 10);
    const teamBase = unarmed.baseUrl + "/api/training-load/gpexe/teams/" + team;
    for (const [suffix, body] of [
      ["/checks", { from: day, to: day }],
      ["/athlete-identities/loads", { requestKey: randomUUID() }],
    ]) {
      const retired = await fetch(teamBase + suffix, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(retired.status, 409, suffix);
      assert.equal((await retired.json()).error, "try_again", suffix);
    }
    assert.deepEqual(await w.one(`
      select (select count(*)::int from training_load.gpexe_import_checks where owner_team_id=$1) as checks,
             (select count(*)::int from training_load.gpexe_athlete_identity_requests where owner_team_id=$1) as loads
    `, [team]), { checks: 0, loads: 0 });
  } finally {
    allowLegacy?.();
    await legacy?.catch(()=>{});
    setFetch?.(null);
    await unarmed?.stop();
    await previous?.stop();
    await server?.stop();
    for(const [key,value] of Object.entries(originals)) {
      if(value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
    await lab.drop();
  }
});
