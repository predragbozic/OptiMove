import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { makeBundle, standardAthletes } from "./_gpexe-fixtures.mjs";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { previousDashboardServer } from "./support/dashboard-pages-old-server.mjs";
import { bindThroughRoutes, createFakeSource } from "./support/gpexe-fake-source.mjs";
import { assertCheckLinkOperator } from "./support/import-check-link-operator-fixture.mjs";
import { activateBinding } from "./support/mapped-world.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";
import { enableTeamImportSwitch } from "./support/team-import-switch.mjs";
import { generateKeyEntry } from "../src/sourceCredentialCrypto.js";

const build = "b38bb73531eb98cf17f6f85a4e3e63534995dd85";
const filename = "202612311000_training_load_v129_import_approve_closed.sql";
const checksum = "b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e";
const day = "2026-09-14";
const sql = name => readFile(new URL("../../docs/runbooks/import-approve-v129/" + name + ".sql",import.meta.url),"utf8");
const readFirstUse = async client => (await client.query(
  "select first_scoped_write_at from training_load.import_approve_scope_use where singleton",
)).rows[0].first_scoped_write_at;

function bundle(sessionId, hour, multipleTracks) {
  const all = standardAthletes();
  const athletes = all.slice(0, multipleTracks ? 3 : 2).map((raw, index) => {
    const row = structuredClone(raw);
    if (!multipleTracks || index < 2) {
      row.tracks = [sessionId * 10 + index];
      for (const part of row.parts) delete part.track;
    }
    return row;
  });
  return makeBundle({ sessionId, gpexeTeamId:77, start:day+"T"+String(hour).padStart(2,"0")+":08:12", detailsDrills:[0,1], athletes });
}

async function seedTeam(client, app, source) {
  const f=fixtures(client);
  const club=await f.club("Archived Approve club");
  const team=await f.team(club);
  const coach=await f.user("Archived approve coach");
  const platform=await f.user("Archived approve platform");
  await f.grantTeam(coach,team);
  await f.grantPlatform(platform);
  await client.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values ($1,'team',$2),($3,'platform',null)",[coach,team,platform]);
  const cookie=await app.cookieFor(coach);
  const platformCookie=await app.cookieFor(platform);
  const root="/api/training-load/gpexe/teams/"+team;
  const providerTeam="7929";
  const settings=await app.api(platformCookie,root+"/settings",{method:"PUT",body:{gpexeTeamId:providerTeam}});
  assert.equal(settings.status,200,settings.text);
  source.show(providerTeam);
  const binding=await bindThroughRoutes({apiBase:app.base,cookie:platformCookie,clubId:club,teamId:team,sourceTeamId:providerTeam});
  await activateBinding(client,binding.bindingId);
  await enableTeamImportSwitch(client,team,platform,{mode:"team"});
  for (const external of ["101","102","103"]) {
    const user=await f.user("Archived athlete "+external);
    await f.makeAthlete(user);
    const {id}=await f.one("select id from public.athletes where user_id=$1",[user]);
    await client.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status,starts_at) values($1,$2,$3,'team','active','2026-01-01Z')",
      [id,club,team]);
    const link=await app.api(cookie,root+"/athlete-links",{method:"POST",body:{gpexeAthleteId:external,athleteId:id}});
    assert.equal(link.status,201,link.text);
  }
  return { root,club,team,coach,platform,cookie,platformCookie,providerTeam };
}

async function seedCandidates(app, source, org, block) {
  const ids=[7900+block*10,7901+block*10,7902+block*10];
  source.serve(org.providerTeam,ids.map((id,index)=>bundle(id,6+block*3+index,index===2)));
  const started=await app.api(org.cookie,org.root+"/checks",{method:"POST",body:{from:day,to:day}});
  assert.equal(started.status,202,started.text);
  let check;
  for (let attempt=0; attempt<200; attempt++) {
    check=await app.api(org.cookie,org.root+"/checks/"+started.body.check.id);
    if (check.body.check?.status!=="running") break;
    await delay(50);
  }
  assert.equal(check.body.check?.status,"succeeded",check.text);
  const list=await app.api(org.platformCookie,org.root+"/candidates");
  assert.equal(list.status,200,list.text);
  return ids.map(id=>{
    const candidate=list.body.candidates.find(c=>c.gpexeTeamSessionId===String(id));
    assert.ok(candidate, "archived fixture candidate "+id);
    return candidate;
  });
}

async function verifyPrivateDefaultAcl(client, migration) {
  await client.query("begin");
  try {
    for (const role of ["anon","authenticated","service_role"]) {
      const exists=(await client.query("select exists(select from pg_roles where rolname=$1) as present",[role])).rows[0].present;
      if (!exists) await client.query("create role "+role+" nologin");
      await client.query("alter default privileges in schema training_load grant all on tables to "+role);
      await client.query("alter default privileges in schema training_load grant execute on functions to "+role);
    }
    await client.query(migration.toString("utf8"));
    const { rows: [acl] }=await client.query(`
      select bool_and(not has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) as exempt
      from pg_roles r cross join pg_class c
      where r.rolname in ('anon','authenticated','service_role') and c.oid in (
        'training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass)`);
    assert.equal(acl.exempt,true);
    const { rows: [exec] }=await client.query(`
      select count(*)=21 and bool_and(not has_function_privilege(r.oid,p.oid,'EXECUTE')) as exempt
      from pg_roles r cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where r.rolname in ('anon','authenticated','service_role') and n.nspname='training_load'
        and starts_with(p.proname,'import_approve_scope_')`);
    assert.equal(exec.exempt,true);
  } finally {
    await client.query("rollback");
  }
}

async function archivedOperations(client, archived, org, [single,batch,track]) {
  async function old(tail, method, payload) {
    const response=await fetch(archived.baseUrl+org.root+tail,{
      method,headers:{cookie:org.cookie,"content-type":"application/json"},
      body:JSON.stringify(payload),
    });
    const raw=await response.text();
    return {status:response.status,body:JSON.parse(raw),raw};
  }
  const trackPath="/candidates/"+track.id+"/track-choices/103";
  await enableTeamImportSwitch(client,org.team,org.platform,{mode:"team",enabled:false});
  const paused=await old(trackPath,"PUT",{requestKey:randomUUID(),choice:"none",expectedChoiceId:null});
  assert.equal(paused.status,409,paused.raw);
  assert.equal(paused.body.error,"team_import_switch_off");
  await enableTeamImportSwitch(client,org.team,org.platform,{mode:"team"});

  const approved=await old("/candidates/"+single.id+"/approve","POST",{previewHash:single.previewHash});
  assert.equal(approved.status,200,approved.raw);
  const approvedBatch=await old("/imports","POST",{candidateIds:[batch.id],previewHashes:{[batch.id]:batch.previewHash}});
  assert.equal(approvedBatch.status,200,approvedBatch.raw);
  assert.equal(approvedBatch.body.results[0].outcome,"imported",approvedBatch.raw);
  const input={requestKey:randomUUID(),choice:"none",expectedChoiceId:null};
  const created=await old(trackPath,"PUT",input);
  assert.equal(created.status,201,created.raw);
  const replay=await old(trackPath,"PUT",input);
  assert.equal(replay.status,200,replay.raw);
  assert.equal(replay.body.choice.id, created.body.choice.id);
  assert.equal(replay.body.replayed,true);
  return (await client.query(`
    select (select jsonb_agg(to_jsonb(a) order by a.id) from training_load.gpexe_import_approvals a where a.owner_team_id=$1) as approvals,
           (select jsonb_agg(to_jsonb(c) order by c.id) from training_load.gpexe_track_choices c where c.owner_team_id=$1) as choices`,[org.team])).rows[0];
}

test("v129 closed SQL preserves actual archived #845 Approve and Track with rollback and reapply", async () => {
  const migration=await readFile(new URL("../../migrations_v2/"+filename,import.meta.url));
  assert.equal(createHash("sha256").update(migration).digest("hex"),checksum);
  const [preflight,postcheck,rollback]=await Promise.all(["preflight","postcheck","rollback"].map(sql));
  const original=Object.fromEntries(["DATABASE_URL","SOURCE_CREDENTIAL_KEYS","SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION","GPEXE_IMPORT_APPLY_ENABLED"].map(key=>[key,process.env[key]]));
  const lab=await createPagesDatabase({through:"202612301000",label:"approve_v129_closed"});
  const {client}=lab;
  let archived, app, attach, resolve;
  try {
    await assertCheckLinkOperator(client,preflight);
    await verifyPrivateDefaultAcl(client,migration);
    process.env.SOURCE_CREDENTIAL_KEYS=generateKeyEntry(1);
    process.env.SOURCE_CREDENTIAL_ACTIVE_KEY_VERSION="1";
    process.env.GPEXE_IMPORT_APPLY_ENABLED="true";
    app=await startServer(lab.url);
    attach=await import("../src/sourceConnectionService.js");
    resolve=await import("../src/sourceImportCredentialResolver.js");
    const source=createFakeSource();
    attach.setSourceFetchForTests(source.fetchImpl);
    resolve.setImportSourceFetchForTests(source.fetchImpl);
    const org=await seedTeam(client,app,source);
    archived=await previousDashboardServer(lab.url,{GPEXE_IMPORT_APPLY_ENABLED:"true"},build);
    const before=await archivedOperations(client,archived,org,await seedCandidates(app,source,org,0));

    async function apply(){
      await assertCheckLinkOperator(client,preflight);
      await lab.applyThrough("202612311000");
      await assertCheckLinkOperator(client,postcheck);
      await assert.rejects(client.query("select training_load.import_approve_scope_begin($1,$2,$3,$4,'team',$2,$5,'approve')",
        [org.coach,org.team,randomUUID(),org.club,"x".repeat(43)]),{code:"42501"});
      assert.equal(await readFirstUse(client),null);
    }
    await apply();
    const after=await archivedOperations(client,archived,org,await seedCandidates(app,source,org,1));
    for (const [key,amount] of [["approvals",2],["choices",1]]) {
      assert.equal(after[key].length,before[key].length+amount);
      assert.deepEqual(after[key].filter(row=>before[key].some(old=>old.id===row.id)),before[key]);
    }
    await assertCheckLinkOperator(client,postcheck);
    const later="migrations_v2/202701010000_approve_disposable_fixture.sql";
    await client.query("insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,'fixture')",[later,"a".repeat(64)]);
    await assert.rejects(client.query(rollback),/rollback registry changed/);
    await client.query("rollback");
    await client.query("delete from public.schema_migrations where migration_name=$1",[later]);
    await client.query("alter table training_load.gpexe_track_choices disable trigger gpexe_track_choices_scoped_use");
    await assert.rejects(client.query(rollback),/track scope catalog changed/);
    await client.query("rollback");
    await client.query("alter table training_load.gpexe_track_choices enable trigger gpexe_track_choices_scoped_use");
    await client.query(rollback);
    await apply();
    await archivedOperations(client,archived,org,await seedCandidates(app,source,org,2));
    await assertCheckLinkOperator(client,postcheck);
  } finally {
    attach?.setSourceFetchForTests(null);
    resolve?.setImportSourceFetchForTests(null);
    try { await archived?.stop(); } finally {
      try { await app?.stop(); } finally { await lab.drop(); }
    }
    for (const [key,value] of Object.entries(original)) {
      if (value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});
