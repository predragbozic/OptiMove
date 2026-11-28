import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";
import { encryptCredential, generateKeyEntry, parseKeyring } from "../src/sourceCredentialCrypto.js";

test("armed Test mount keeps the first epoch legacy and never falls back after close", async () => {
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
    assert.deepEqual(await count(),{count:1});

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
