import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { encryptCredential, generateKeyEntry, parseKeyring } from "../src/sourceCredentialCrypto.js";
import { openClaimStoreFixture } from "./support/source-provider-v121-lab-admission.mjs";
import { test } from "node:test";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { applyCheckLinkOperator, PREVIOUS_CHECK_LINK_BUILD, readCheckLinkOperator } from "./support/import-check-link-operator-fixture.mjs";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";
import { asActor, fixtures, ROLE_IDS, startServer } from "./support/permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./support/variables-manage-grants.mjs";

test("fresh v128 preserves native Imports while the prior build and independent Sources fence stay compatible", async () => {
  const keys = ["DATABASE_URL", "OPTIMOVE_SOURCES_TEST_ROUTE", "SOURCE_CREDENTIAL_KEYS", "SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION"];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  let restoreFetch;
  const lab = await createPagesDatabase({ through: "202612291000", label: "imports_overlap" });
  const { client } = lab;
  let previous;
  let current;
  try {
    const f = fixtures(client);
    const club = await f.club("Imports club");
    const team = await f.team(club);
    const coach = await f.user("Imports coach");
    const athleteUser = await f.user("Imports athlete");
    const platform = await f.user("Imports platform matrix");
    const owningAdmin = await f.user("Imports club matrix");
    const customCoach = await f.user("Imports custom matrix");
    const mixed = await f.user("Imports mixed matrix");
    const foreignClub = await f.club("Imports foreign matrix");
    const foreign = await f.team(foreignClub);
    await f.grantPlatform(platform);
    await f.grantClub(owningAdmin,club);
    await f.grantTeam(customCoach,team);
    await f.grantTeam(mixed,team);
    await f.grantClub(mixed,foreignClub);
    await client.query(`insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
      values($1,'platform',null),($2,'club',$3),($4,'team',$5),($6,'team',$5)`,
      [platform,owningAdmin,club,customCoach,team,mixed]);
    await asActor(lab.url,platform,async actor => {
      await actor.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[club]]);
      const {rows:[{id:custom}]}=await actor.query(`
        insert into public.permission_custom_roles
          (user_id,base_role_id,scope_type,scope_id,club_id,holding_row_table,holding_row_id,holding_row_version,
           frozen_from,frozen_from_revision,created_by_user_id)
        select $1,r.id,'team',$3,$4,'user_team_roles',h.id,h.updated_at,'default',r.revision,$5
        from public.user_team_roles h cross join public.permission_roles r
        where h.user_id=$1 and h.team_id=$3 and r.id=$2 returning id
      `,[customCoach,ROLE_IDS.team_coach,team,club,platform]);
      await actor.query(`insert into public.permission_custom_role_items
        select $1,permission_word from public.permission_role_items where role_id=$2`,[custom,ROLE_IDS.team_coach]);
      await actor.query(`insert into public.permission_custom_role_changes
        (custom_role_id,revision_after,kind,performed_by_user_id,basis,reason,items_added)
        values($1,1,'create',$2,'platform_admin','Disposable custom parity',
          array(select permission_word from public.permission_custom_role_items where custom_role_id=$1))`,[custom,platform]);
    });
    await f.grantTeam(coach, team);
    await f.makeAthlete(athleteUser);
    const { id: athlete } = await f.one("select id from public.athletes where user_id=$1", [athleteUser]);
    await client.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type) values($1,$2,$3,'team')", [athlete, club, team]);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'team',$2)", [coach, team]);
    await client.query("insert into training_load.gpexe_team_settings(owner_team_id,gpexe_team_id,configured_by_user_id) values($1,'793',$2)", [team, coach]);

    previous = await previousDashboardServer(lab.url, {}, PREVIOUS_CHECK_LINK_BUILD);
    process.env.OPTIMOVE_SOURCES_TEST_ROUTE = "true";
    process.env.SOURCE_CREDENTIAL_KEYS = generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION = "1";
    current = await startServer(lab.url);
    const cookie = await current.cookieFor(coach);
    const teams = "/api/training-load/gpexe/teams/";
    const old = async (tail, body) => {
      const response = await fetch(previous.baseUrl + teams + team + tail, {
        method: body ? "POST" : "GET", headers: { cookie, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const now = (tail, body) => current.api(cookie, teams + team + tail, { method: body ? "POST" : "GET", body });
    assert.equal((await old("/athlete-links")).status, 200);
    assert.equal((await now("/athlete-links")).status, 200);
    await enableTeamImportSwitch(client,team,coach,{ mode:"team" });
    const cases = [
      [owningAdmin,team,200,false], [coach,team,200,false], [customCoach,team,200,false],
      [mixed,team,200,false], [mixed,foreign,404,false], [owningAdmin,foreign,404,false],
      [platform,team,200,true], [platform,randomUUID(),404,true],
    ];
    const matrix=await Promise.all(cases.map(async ([user,target,status,isPlatform]) => ({
      cookie:await current.cookieFor(user),target,status,isPlatform,
    })));
    async function snapshot({cookie,target}) {
      const status=await current.api(cookie,teams+target+"/status");
      const links=await current.api(cookie,teams+target+"/athlete-links");
      const check=await current.api(cookie,teams+target+"/checks",{
        method:"POST",body:{from:"invalid",to:"invalid"},
      });
      const {canCheck,canLink,...viewer}=status.body.viewer ?? {};
      return { stable:{status:status.status,links:links.status,check:check.status,viewer},canCheck,canLink };
    }
    const before=await Promise.all(matrix.map(snapshot));
    const packet = await readCheckLinkOperator(client);
    await applyCheckLinkOperator(lab, packet);
    const staged=await Promise.all(matrix.map(snapshot));
    for(const [index,{status,isPlatform}] of matrix.entries()) {
      assert.equal(staged[index].stable.status,status);
      assert.equal(staged[index].stable.links,status);
      assert.equal(staged[index].stable.check,status===200?400:404);
      assert.deepEqual(staged[index].stable,before[index].stable);
      assert.deepEqual([staged[index].canCheck,staged[index].canLink],
        status===200&&!isPlatform?[true,true]:[undefined,undefined]);
    }
    assert.deepEqual(await f.one(`
      select enabled,epoch::int as epoch from training_load.source_provider_admission where singleton
    `),{enabled:false,epoch:0});
    assert.deepEqual(await f.one(`
      select enabled,epoch::int as epoch from messages_staff.admission where singleton
    `),{enabled:false,epoch:0});
    await assert.rejects(client.query("update messages_staff.admission set enabled=true"),{code:"55000"});
    await assert.rejects(client.query("update training_load.source_provider_admission set enabled=true"),{code:"55000"});
    const settings = "/api/organization/roles";
    const platformCookie = matrix.find(row => row.isPlatform).cookie;
    const words = ["import.check","import.link"];
    const retained = items => words.filter(word => items.includes(word));
    const postSettings = (tail,body={}) => current.api(platformCookie,settings+tail,{
      method:"POST",body:{requestKey:randomUUID(),reason:"Disposable v128 Settings proof",...body},
    });
    for (const roleId of [ROLE_IDS.club_admin,ROLE_IDS.team_coach]) {
      const details = await current.api(platformCookie,settings+"/"+roleId+"?clubId="+club);
      assert.equal(details.status,200,details.text);
      assert.deepEqual(retained(details.body.items),words);
      const kept = await postSettings("/"+roleId+"/change",{
        expectedRevision:details.body.revision,items:details.body.items,description:"An ordinary Settings edit",
      });
      assert.equal(kept.status,200,kept.text);
      assert.deepEqual(retained(kept.body.role.items),words);
      const omitted = await postSettings("/"+roleId+"/change",{
        expectedRevision:kept.body.role.revision,items:kept.body.role.items.filter(word=>!words.includes(word)),
      });
      assert.deepEqual([omitted.status,omitted.body.error],[409,"permission_not_available_yet"]);
    }
    const copied = await postSettings("/"+ROLE_IDS.team_coach+"/copy",{clubId:club,name:"Disposable native copy"});
    assert.equal(copied.status,200,copied.text);
    assert.deepEqual(retained(copied.body.role.items),[]);
    assert.deepEqual(copied.body.dropped.filter(drop=>words.includes(drop.word)).map(drop=>drop.word).sort(),words);

    const clubRoles=await current.api(platformCookie,settings+"/clubs/"+club+"/roles");
    assert.equal(clubRoles.status,200,clubRoles.text);
    const clubRole=clubRoles.body.systemRoles.find(role=>role.roleId===ROLE_IDS.club_admin);
    assert.deepEqual(retained(clubRole.effectiveItems),words);
    const version=await postSettings("/"+ROLE_IDS.club_admin+"/clubs/"+club+"/version",{
      expectedRevision:clubRole.version?.revision??null,add:[],remove:["calendar.settings.manage"],
    });
    assert.equal(version.status,200,version.text);
    assert.deepEqual(retained(version.body.role.effectiveItems),words);
    const userPath="/users/"+customCoach+"/clubs/"+club;
    const person=await current.api(platformCookie,settings+userPath);
    assert.equal(person.status,200,person.text);
    const custom=person.body.holdings.find(holding=>holding.roleId===ROLE_IDS.team_coach).custom;
    assert.deepEqual(retained(custom.items),words);
    const saved=await postSettings(userPath+"/custom",{
      expectedRevision:custom.revision,roleId:ROLE_IDS.team_coach,scopeType:"team",scopeId:team,
      add:[],remove:["calendar.events.manage"],
    });
    assert.equal(saved.status,200,saved.text);
    assert.deepEqual(retained(saved.body.custom.items),words);
    const status = async () => (await now("/status")).body.viewer;
    assert.deepEqual([(await status()).canCheck, (await status()).canLink], [true, true]);
    await editVariablesManageTestRole(client, "import.link", false, ROLE_IDS.team_coach);
    assert.deepEqual([(await status()).canCheck, (await status()).canLink], [true, false]);
    await editVariablesManageTestRole(client, "import.link", true, ROLE_IDS.team_coach);
    await editVariablesManageTestRole(client, "import.check", false, ROLE_IDS.team_coach);
    assert.deepEqual([(await status()).canCheck, (await status()).canLink], [false, true]);

    await editVariablesManageTestRole(client, "import.check", false, ROLE_IDS.team_coach);
    await editVariablesManageTestRole(client, "import.link", false, ROLE_IDS.team_coach);
    await enableTeamImportSwitch(client, team, coach, { mode: "team" });
    const approvalOnly = await status();
    assert.deepEqual({
      canCheck: approvalOnly.canCheck, canLink: approvalOnly.canLink,
      canApprove: approvalOnly.canApprove, undoImport: approvalOnly.undoImport,
    }, { canCheck: false, canLink: false, canApprove: true, undoImport: true });
    const missing = await current.api(cookie, teams + randomUUID() + "/status");
    const invalidWindow = { from: "yesterday", to: "today" };
    const blockedCheck = await now("/checks", invalidWindow);
    const oldInvalid = await old("/checks", invalidWindow);
    assert.equal(oldInvalid.status, 400, "old writer still validates its body while checked Check is revoked");
    assert.deepEqual([blockedCheck.status, blockedCheck.text], [missing.status, missing.text]);
    const body = { athleteId: athlete, gpexeAthleteId: "288" };
    const blockedLink = await now("/athlete-links", body);
    assert.deepEqual([blockedLink.status, blockedLink.text], [missing.status, missing.text]);
    const oldLink = await old("/athlete-links", body);
    assert.equal(oldLink.status, 201, JSON.stringify(oldLink.body));
    const oldUnlink = await old("/athlete-links/" + oldLink.body.link.id + "/unlink", {});
    assert.equal(oldUnlink.status, 200, JSON.stringify(oldUnlink.body));
    const first = async () => (await f.one("select first_checked_write_at from training_load.import_check_link_bridge_use")).first_checked_write_at;
    assert.equal(await first(), null, "legacy writes and checked refusals cannot claim scoped use");

    await editVariablesManageTestRole(client, "import.check", true, ROLE_IDS.team_coach);
    const checkedInvalid = await now("/checks", invalidWindow);
    assert.deepEqual([checkedInvalid.status, checkedInvalid.body], [oldInvalid.status, oldInvalid.body]);
    assert.equal(await first(), null);

    const operator = await f.user("Source test operator");
    await f.grantPlatform(operator);
    await client.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'platform')", [operator]);
    const { id: session } = await f.one(
      "insert into public.auth_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '1 hour') returning id",
      [operator, randomUUID()],
    );
    const connection = randomUUID();
    const credential = encryptCredential("fixture-only", {
      connectionId: connection, ownerScope: "club", ownerClubId: club, ownerTeamId: null,
      sourceSystem: "gpexe", hostKey: "server3", credentialKind: "exchanged_token",
    }, parseKeyring(process.env.SOURCE_CREDENTIAL_KEYS));
    await client.query(`
      insert into training_load.source_credential_connections(id,source_system,owner_scope,owner_club_id,
        host_key,account_label,credential_kind,created_by_user_id,state,last_verified_at,
        credential_ciphertext,credential_nonce,credential_auth_tag,credential_key_version)
      values($1,'gpexe','club',$2,'server3','Source test','exchanged_token',$3,'verified',now(),$4,$5,$6,$7)
    `, [connection, club, operator, credential.ciphertext, credential.nonce, credential.authTag, credential.keyVersion]);
    await client.query(`
      insert into training_load.source_team_bindings(team_id,connection_id,source_system,source_team_id,bound_by_user_id,legacy_gpexe_settings_team_id)
      values($1,$2,'gpexe','793',$3,$1)
    `, [team, connection, operator]);
    const { setImportSourceFetchForTests } = await import("../src/sourceImportCredentialResolver.js");
    const { setCheckRunObserver } = await import("../src/gpexeImportService.js");
    let providerCalls = 0;
    setImportSourceFetchForTests(async () => {
      providerCalls++;
      return new Response("fixture refusal", { status: 403 });
    });
    restoreFetch = () => {
      setImportSourceFetchForTests(null);
      setCheckRunObserver(null);
    };
    const attempt = randomUUID();
    const nonce = randomBytes(32);
    const claim = async (phase, outcome = null) => (await f.one(`
      select training_load.source_provider_claim_command($1,$2,$3,$4,$5,$6,$7,'platform','platform_admin','test',null,null,20000,5000,$8) as result
    `, [phase, attempt, nonce, operator, session, club, connection, outcome])).result;
    await openClaimStoreFixture(client);
    assert.equal(await claim("reserve"), "reserved");
    assert.equal(await claim("consume"), "dispatching");
    const day = new Date().toISOString().slice(0, 10);
    const validWindow = { from: day, to: day };
    const busy = await now("/checks", validWindow);
    assert.deepEqual([busy.status, busy.body.error], [409, "gpexe_change_busy"], busy.text);
    assert.equal(providerCalls, 0);
    assert.equal(await first(), null);
    assert.equal((await f.one("select count(*)::int as count from training_load.gpexe_import_checks")).count, 0);
    assert.equal(await claim("finalize", "succeeded"), "succeeded");

    const done = new Promise(resolve => setCheckRunObserver(resolve));
    const started = await now("/checks", validWindow);
    assert.equal(started.status, 202, started.text);
    await Promise.race([done, new Promise((_, reject) => {
      const timeout = setTimeout(() => reject(new Error("Check did not finish")), 5000);
      timeout.unref();
    })]);
    assert.equal(providerCalls, 1);
    assert.ok((await first()) instanceof Date);

    await editVariablesManageTestRole(client, "import.link", true, ROLE_IDS.team_coach);
    const linked = await now("/athlete-links", { ...body, gpexeAthleteId: "289" });
    assert.equal(linked.status, 201, linked.text);
    const recorded = await first();
    assert.ok(recorded instanceof Date);
    assert.equal((await now("/athlete-links/" + linked.body.link.id + "/unlink", {})).status, 200);
    assert.deepEqual(await first(), recorded, "the real authorized write marker is sticky");
    await assert.rejects(client.query(packet.rollback), /refuses checked/);
    await client.query("rollback");
  } finally {
    restoreFetch?.();
    try {
      try { await current?.stop(); } finally { await previous?.stop(); }
    } finally {
      await lab.drop();
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }
});
