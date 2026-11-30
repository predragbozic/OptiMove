import { assertCheckedTrackNoEffect, readTrackFirstUse } from "./import-approve-track-v67-fixture.mjs";
import { previousDashboardServer } from "./dashboard-pages-old-server.mjs";
import { applyImportScopeDraft, renderImportScopeDraft } from "./import-scope-operator-fixture.mjs";
import { ROLE_IDS } from "./permission-roles-world.mjs";
import { editVariablesManageTestRole } from "./variables-manage-grants.mjs";
// Exact v128 disposable HTTP world for the independently staged Approve candidate.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import pg from "pg";
import { createGpexePilotOrg } from "../_gpexe-disposable-db.mjs";
import { makeBundle as makeFixtureBundle, standardAthletes } from "../_gpexe-fixtures.mjs";
import { bindThroughRoutes, createFakeSource } from "./gpexe-fake-source.mjs";
import { enableTeamImportSwitch } from "./team-import-switch.mjs";
import { activateBinding } from "./mapped-world.mjs";

const makeBundle = (options) => makeFixtureBundle({ detailsDrills: [0, 1], ...options });


if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set (see backend/.env.example) to run this test.");
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
const ORIGINAL_SWITCH = process.env.GPEXE_IMPORT_APPLY_ENABLED;
const ORIGINAL_KEYS = process.env.SOURCE_CREDENTIAL_KEYS;
const D1 = "2026-09-14";
let src;
let connections;
let resolver;
let db;
let admin;
let server;
let apiBase;
let service;
let createSession;
let appPool;

before(async () => {
  const { createPagesDatabase } = await import("./dashboard-pages-db.mjs");
  db = await createPagesDatabase({ through: "202612301000", label: "approve_mounted" });
  admin = new pg.Client({ connectionString: db.url });
  await admin.connect();
  assert.equal((await admin.query("select current_database() as db")).rows[0].db, db.name, "SAFETY: unexpected database");
  await admin.query("alter table public.users alter column first_name set default 'Fixture', alter column last_name set default 'User'; alter table public.athletes alter column athlete_id set default gen_random_uuid()::text, alter column first_name set default 'Fixture', alter column last_name set default 'Athlete'");
  process.env.DATABASE_URL = db.url;
  delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
  process.env.SOURCE_CREDENTIAL_KEYS = (await import("../../src/sourceCredentialCrypto.js")).generateKeyEntry(1);
  const serverModule = await import("../../src/server.js");
  service = await import("../../src/gpexeImportService.js");
  connections = await import("../../src/sourceConnectionService.js");
  resolver = await import("../../src/sourceImportCredentialResolver.js");
  src = createFakeSource();
  connections.setSourceFetchForTests(src.fetchImpl);
  resolver.setImportSourceFetchForTests(src.fetchImpl);
  service.setGpexeClientFactory(() => { throw new Error("TRAP: the legacy client factory was called for a bound team"); });
  ({ createSession } = await import("../../src/auth.js"));
  ({ pool: appPool } = await import("../../src/db.js"));
  server = http.createServer(serverModule.app);
  await new Promise((resolve) => server.listen(0, resolve));
  apiBase = `http://localhost:${server.address().port}`;
});

after(async () => {
  service?.setGpexeClientFactory(null);
  connections?.setSourceFetchForTests(null);
  resolver?.setImportSourceFetchForTests(null);
  if (ORIGINAL_KEYS === undefined) delete process.env.SOURCE_CREDENTIAL_KEYS; else process.env.SOURCE_CREDENTIAL_KEYS = ORIGINAL_KEYS;
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (appPool) await appPool.end();
  if (admin) await admin.end();
  if (db) await db.drop();
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
  if (ORIGINAL_SWITCH === undefined) delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
  else process.env.GPEXE_IMPORT_APPLY_ENABLED = ORIGINAL_SWITCH;
});

async function api(path, { method = "GET", body, cookie } = {}) {
  const res = await fetch(`${apiBase}/api/training-load/gpexe${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch { parsed = {}; }
  return { status: res.status, body: parsed, text, headers: res.headers };
}

async function makeUser(label) {
  return (await admin.query(`insert into public.users (email, full_name, display_name) values ($1,$2,$2) returning id`, [`${label}-${Math.random().toString(16).slice(2)}@test.local`, label])).rows[0].id;
}
async function setWorkspace(userId, type, scopeId) {
  await admin.query(
    `insert into public.user_workspace_preferences (user_id, workspace_type, scope_id) values ($1,$2,$3)
     on conflict (user_id) do update set workspace_type = excluded.workspace_type, scope_id = excluded.scope_id`,
    [userId, type, scopeId],
  );
}
async function coachOf(teamId, label = "coach") {
  const id = await makeUser(label);
  await admin.query(`insert into public.user_team_roles (user_id, team_id, role, is_active) values ($1,$2,'team_coach',true)`, [id, teamId]);
  await setWorkspace(id, "team", teamId);
  return { id, cookie: `optimove_session=${await createSession(id)}` };
}
async function platformAdmin() {
  const id = await makeUser("platform admin");
  await admin.query(`insert into public.user_global_roles (user_id, role, is_active) values ($1,'platform_admin',true)`, [id]);
  await setWorkspace(id, "platform", null);
  return { id, cookie: `optimove_session=${await createSession(id)}` };
}
async function clubAdminOf(clubId) {
  const id = await makeUser("club admin");
  await admin.query(`insert into public.user_club_roles (user_id, club_id, role, is_active) values ($1,$2,'club_admin',true)`, [id, clubId]);
  await setWorkspace(id, "club", clubId);
  return { id, cookie: `optimove_session=${await createSession(id)}` };
}

function cleanBundle({ sessionId, hour = 8, ids = [101, 102], updatedOn = "2026-09-14T20:18:09.337", distance101 = null }) {
  const byId = Object.fromEntries(standardAthletes().map((a) => [a.id, a]));
  const athletes = ids.map((id, i) => {
    const a = structuredClone(byId[id]);
    a.tracks = [sessionId * 10 + i];
    for (const part of a.parts) delete part.track;
    return a;
  });
  if (distance101 !== null) athletes.find((a) => a.id === 101)?.parts.forEach((p) => { if (p.drill === null) p.distance = distance101; });
  return makeBundle({ sessionId, gpexeTeamId: 77, start: `2026-09-14T${String(hour).padStart(2, "0")}:08:12`, updatedOn, athletes });
}

let nextGpexeTeamId = 7000;
async function setupTeam() {
  const org = await createGpexePilotOrg(admin, { athleteNames: ["A101", "B102", "C103", "D", "E", "F105"] });
  const [a, b, c] = org.athleteIds;
  // The roster counts a membership only from its start: the pilot org adds athletes "now", after the sessions imported here.
  await admin.query(`delete from public.athlete_memberships where team_id = $1`, [org.teamId]);
  for (const athleteId of org.athleteIds) {
    await admin.query(`insert into public.athlete_memberships (athlete_id, club_id, team_id, membership_type, status, starts_at) values ($1,$2,$3,'team','active','2026-01-01T00:00:00Z')`, [athleteId, org.clubId, org.teamId]);
  }
  const coach = await coachOf(org.teamId);
  const padmin = await platformAdmin();
  const cadmin = await clubAdminOf(org.clubId);
  const sourceTeamId = String(nextGpexeTeamId++);
  assert.equal((await api(`/teams/${org.teamId}/settings`, { method: "PUT", cookie: padmin.cookie, body: { gpexeTeamId: sourceTeamId } })).status, 200);
  src.show(sourceTeamId);
  const { bindingId } = await bindThroughRoutes({ apiBase, cookie: padmin.cookie, clubId: org.clubId, teamId: org.teamId, sourceTeamId });
  await enableTeamImportSwitch(admin, org.teamId);
  await activateBinding(admin, bindingId);
  for (const [gpexeAthleteId, athleteId] of [["101", a], ["102", b], ["103", c]]) {
    assert.equal((await api(`/teams/${org.teamId}/athlete-links`, { method: "POST", cookie: coach.cookie, body: { gpexeAthleteId, athleteId } })).status, 201);
  }
  return { ...org, coach, padmin, cadmin, sourceTeamId, bindingId };
}

async function checkNow(team, bundles) {
  src.serve(team.sourceTeamId, bundles);
  const started = await api(`/teams/${team.teamId}/checks`, { method: "POST", cookie: team.coach.cookie, body: { from: D1, to: D1 } });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  for (let i = 0; i < 200; i += 1) {
    const r = await api(`/teams/${team.teamId}/checks/${started.body.check.id}`, { cookie: team.coach.cookie });
    if (r.body.check?.status !== "running") {
      assert.equal(r.body.check.status, "succeeded", JSON.stringify(r.body.check));
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("check did not finish");
}

async function listFor(team, { cookie = team.padmin.cookie, includeSuperseded = false } = {}) {
  return (await api(`/teams/${team.teamId}/candidates${includeSuperseded ? "?includeSuperseded=true" : ""}`, { cookie })).body.candidates;
}

async function withSwitchOn(fn) {
  process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
  try {
    return await fn();
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
    service.setApprovalObserver(null);
    service.setApprovalCommitForTests(null);
  }
}

// One session found, reviewed and imported through the real batch approval. Returns the imported candidate.

const key = () => crypto.randomUUID();
const setMode = (team, mode, enabled = true) => enableTeamImportSwitch(admin, team.teamId, team.padmin.id, { mode, enabled });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function newClient() {
  const client = new pg.Client({ connectionString: db.url });
  await client.connect();
  return client;
}
test("22. mounted Approve remains native with the draft closed and uses same-team scope after permission staging", async () => {
  const packet = await renderImportScopeDraft(admin, "approve");
  await applyImportScopeDraft(admin, packet);
  const team = await setupTeam();
  await setMode(team, "team");
  const ids = [7690,7691,7692,7693];
  await checkNow(team, ids.map((sessionId,i) => cleanBundle({sessionId,hour:6+i*2})));
  const listed = await listFor(team);
  const entries = ids.map(id=>listed.find(candidate=>candidate.gpexeTeamSessionId===String(id)));
  const approve = (candidate,cookie=team.coach.cookie) => withSwitchOn(()=>api(
    "/teams/"+team.teamId+"/candidates/"+candidate.id+"/approve",
    {method:"POST",cookie,body:{previewHash:candidate.previewHash}},
  ));
  const native = await approve(entries[0]);
  assert.equal(native.status,200,native.text);
  assert.equal((await admin.query("select first_scoped_write_at is null untouched from training_load.import_approve_scope_use")).rows[0].untouched,true);

  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  const denied = await approve(entries[1]);
  assert.equal(denied.status,404,denied.text);
  assert.equal((await admin.query("select count(*)::int n from training_load.gpexe_import_approvals where candidate_id=$1",[entries[1].id])).rows[0].n,0);
  await editVariablesManageTestRole(admin,"import.approve",true,ROLE_IDS.team_coach);
  const scoped = await approve(entries[1]);
  assert.equal(scoped.status,200,scoped.text);
  assert.equal((await admin.query("select first_scoped_write_at is not null used from training_load.import_approve_scope_use")).rows[0].used,true);
  assert.equal((await admin.query("select count(*)::int n from training_load.import_approve_scope_witness")).rows[0].n,0);

  service.setCandidateReadFaultForTests(() => { throw new Error("local candidate read fault"); });
  let committedReadFailure;
  try {
    committedReadFailure = await approve(entries[3]);
  } finally {
    service.setCandidateReadFaultForTests(null);
  }
  assert.equal(committedReadFailure.status,200,committedReadFailure.text);
  assert.equal(committedReadFailure.body.candidateReadError.error,"candidate_read_failed");
  assert.equal((await admin.query("select count(*)::int n from training_load.gpexe_import_approvals where candidate_id=$1",[entries[3].id])).rows[0].n,1);

  const foreign = await setupTeam();
  await setMode(foreign,"team");
  const hidden=await approve(entries[2],foreign.coach.cookie);
  assert.equal(hidden.status,404,hidden.text);
  const platform = await approve(entries[2],team.padmin.cookie);
  assert.equal(platform.status,200,platform.text);
  assert.equal((await admin.query("select approval_basis from training_load.gpexe_import_approvals where candidate_id=$1",[entries[2].id])).rows[0].approval_basis,"platform_admin");
});

test("23. mounted Approve batch rechecks session after its first committed item", async () => {
  if (!(await admin.query("select to_regclass('training_load.import_approve_scope_witness') is not null installed")).rows[0].installed) {
    const packet = await renderImportScopeDraft(admin, "approve");
    await applyImportScopeDraft(admin, packet);
  }
  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  if (!ddl.includes("'import.approve'")) await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  if (!(await admin.query("select exists(select from public.permission_role_items where role_id=$1 and permission_word='import.approve') allowed", [ROLE_IDS.team_coach])).rows[0].allowed) await editVariablesManageTestRole(admin,"import.approve",true,ROLE_IDS.team_coach);
  for(const [index,lost] of ["expired","revoked"].entries()){
    const team=await setupTeam();await setMode(team,"team");
    const ids=[7700+index*10,7701+index*10,7702+index*10];
    await checkNow(team,ids.map((sessionId,i)=>cleanBundle({sessionId,hour:6+i*2})));
    const listed=await listFor(team), entries=ids.map(id=>listed.find(candidate=>candidate.gpexeTeamSessionId===String(id)));
    const hash=crypto.createHash("sha256").update(team.coach.cookie.slice("optimove_session=".length)).digest("base64url");
    let commits=0;
    service.setApprovalCommitForTests(async client=>{
      const result=await client.query("commit");
      if(++commits===1){
        if(lost==="expired")await admin.query("update public.auth_sessions set expires_at=clock_timestamp()-interval '1 second' where token_hash=$1",[hash]);
        else await admin.query("delete from public.auth_sessions where token_hash=$1",[hash]);
      }
      return result;
    });
    let result;
    try{
      result=await withSwitchOn(()=>api("/teams/"+team.teamId+"/imports",{method:"POST",cookie:team.coach.cookie,body:{
        candidateIds:entries.map(entry=>entry.id),previewHashes:Object.fromEntries(entries.map(entry=>[entry.id,entry.previewHash])),
      }}));
    }finally{service.setApprovalCommitForTests(null);}
    assert.equal(result.status,200,result.text);
    assert.deepEqual(result.body.results.map(item=>[item.outcome,item.code]),[["imported",null],["refused","not_an_approver"],["not_attempted",null]]);
    assert.equal(commits,1);
    assert.equal((await admin.query("select count(*)::int n from training_load.import_approve_scope_witness")).rows[0].n,0);
  }
});

test("24. mounted track choice uses scoped Approve and checks current authority before an old receipt", async () => {
  const packet = await renderImportScopeDraft(admin, "approve");
  await applyImportScopeDraft(admin,packet);
  const team=await setupTeam();await setMode(team,"team");
  const athletes=standardAthletes().map(athlete=>structuredClone(athlete));
  athletes[0].tracks=[77901];athletes[1].tracks=[77902];
  for(const athlete of athletes.slice(0,2)) for(const part of athlete.parts)delete part.track;
  await checkNow(team,[makeBundle({sessionId:7790,gpexeTeamId:77,start:"2026-09-14T10:08:12",athletes})]);
  const candidate=(await listFor(team)).find(item=>item.gpexeTeamSessionId==="7790");
  assert.ok(candidate);
  const body={requestKey:key(),choice:"none",expectedChoiceId:null};
  const url="/teams/"+team.teamId+"/candidates/"+candidate.id+"/track-choices/103";
  const put=(payload=body)=>api(url,{method:"PUT",cookie:team.coach.cookie,body:payload});
  const archive = await previousDashboardServer(db.url, {}, "b38bb73531eb98cf17f6f85a4e3e63534995dd85");
  let native;
  try {
    const response = await fetch(archive.baseUrl + "/api/training-load/gpexe" + url, {
      method: "PUT", headers: { cookie: team.coach.cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, 201, text);
    native = { body: JSON.parse(text) };
    await setMode(team,"team",false);
    const sendArchived = async payload => {
      const response = await fetch(archive.baseUrl + "/api/training-load/gpexe" + url, {
        method:"PUT",headers:{cookie:team.coach.cookie,"content-type":"application/json"},body:JSON.stringify(payload),
      });
      return {status:response.status,body:await response.json()};
    };
    const archivedReplay = await sendArchived(body);
    assert.equal(archivedReplay.status,200);
    assert.equal(archivedReplay.body.replayed,true);
    assert.equal(archivedReplay.body.choice.id,native.body.choice.id);
    const archivedFresh = await sendArchived({requestKey:key(),choice:"cleared",expectedChoiceId:native.body.choice.id});
    assert.equal(archivedFresh.status,409,JSON.stringify(archivedFresh.body));
    assert.equal(archivedFresh.body.error,"team_import_switch_off");
    assert.equal(await readTrackFirstUse(admin),null);
    await setMode(team,"team",true);
  } finally {
    await archive.stop();
  }
  assert.equal(await readTrackFirstUse(admin),null);
  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  const denied=await put();assert.equal(denied.status,404,denied.text);
  await editVariablesManageTestRole(admin,"import.approve",true,ROLE_IDS.team_coach);
  const replay=await put();assert.equal(replay.status,200,replay.text);
  assert.equal(replay.body.replayed,true);assert.equal(replay.body.choice.id,native.body.choice.id);
  assert.equal(await readTrackFirstUse(admin),null, "legacy receipt replay is not a checked write");
  await assertCheckedTrackNoEffect(admin,team,candidate,{id:native.body.choice.id,requestKey:body.requestKey});
  await admin.query("insert into public.user_club_roles(user_id,club_id,role,is_active) values ($1,$2,'club_admin',true)",
    [team.coach.id,team.clubId]);
  const legacyRight = await admin.query("select basis from training_load.lock_gpexe_import_approver($1,$2)", [team.coach.id,team.teamId]);
  assert.equal(legacyRight.rows[0].basis,"club_admin", "legacy account-wide priority differs from active Team standing");
  await setMode(team,"team",false);
  const switchOffApproval=await withSwitchOn(()=>api("/teams/"+team.teamId+"/candidates/"+candidate.id+"/approve",{
    method:"POST",cookie:team.coach.cookie,body:{previewHash:candidate.previewHash},
  }));
  assert.equal(switchOffApproval.status,409,switchOffApproval.text);
  assert.equal(switchOffApproval.body.error,"team_import_switch_off");
  const switchOffBatch=await withSwitchOn(()=>api("/teams/"+team.teamId+"/imports",{
    method:"POST",cookie:team.coach.cookie,body:{candidateIds:[candidate.id],previewHashes:{[candidate.id]:candidate.previewHash}},
  }));
  assert.equal(switchOffBatch.status,409,switchOffBatch.text);
  assert.equal(switchOffBatch.body.error,"team_import_switch_off");
  const freshWhileOff=await put({requestKey:key(),choice:"cleared",expectedChoiceId:native.body.choice.id});
  assert.equal(freshWhileOff.status,409,freshWhileOff.text);
  assert.equal(freshWhileOff.body.error,"team_import_switch_off");
  const replaySessionHash=crypto.createHash("sha256").update(team.coach.cookie.slice("optimove_session=".length)).digest("base64url");
  await admin.query("begin");
  try {
    await admin.query("select training_load.import_approve_scope_begin($1,$2,$3,$4,'team',$2,$5,'track_choice')",[
      team.coach.id,team.teamId,candidate.id,team.clubId,replaySessionHash,
    ]);
    await admin.query("select * from training_load.import_approve_scope_right($1,$2,$3,false,'track_choice',true)",[team.coach.id,team.teamId,candidate.id]);
    await admin.query("select set_config('optimove.track_choice_actor',$1 || ':' || pg_current_xact_id()::text,true)",[team.coach.id]);
    await assert.rejects(admin.query(
      "insert into training_load.gpexe_track_choices " +
      "(owner_team_id,gpexe_team_session_id,gpexe_athlete_id,track_set_fingerprint,choice,chosen_by_user_id,chosen_basis,supersedes_choice_id,request_key,request_hash) " +
      "select owner_team_id,gpexe_team_session_id,gpexe_athlete_id,track_set_fingerprint,'cleared',chosen_by_user_id,chosen_basis,id,$2,request_hash " +
      "from training_load.gpexe_track_choices where id=$1",
      [native.body.choice.id,key()],
    ),{code:"55000",message:"team_import_switch_off"});
  } finally {
    await admin.query("rollback");
  }
  const savedWhileOff=await put();
  assert.equal(savedWhileOff.status,200,savedWhileOff.text);
  assert.equal(savedWhileOff.body.replayed,true);
  assert.equal(savedWhileOff.body.choice.id,native.body.choice.id);
  assert.equal(await readTrackFirstUse(admin),null);
  await setMode(team,"team",true);
  const checked=await put({requestKey:key(),choice:"cleared",expectedChoiceId:native.body.choice.id});
  assert.equal(checked.status,201,checked.text);
  assert.equal((await admin.query("select chosen_basis from training_load.gpexe_track_choices where id=$1", [checked.body.choice.id])).rows[0].chosen_basis,"team_coach");
  const used=await readTrackFirstUse(admin);
  assert.ok(used instanceof Date, "new v67 receipt marks checked use");
  await editVariablesManageTestRole(admin,"import.approve",false,ROLE_IDS.team_coach);
  const revoked=await put();assert.equal(revoked.status,404,revoked.text);
  await admin.query(ddl);
  await assert.rejects(admin.query(packet.rollback), /rollback requires untouched inactive scope/);
  await admin.query("rollback");
  assert.deepEqual(await readTrackFirstUse(admin),used);

  assert.equal((await admin.query("select count(*)::int n from training_load.import_approve_scope_witness")).rows[0].n,0);
});

test("25. native Settings still maps protected database failures while Approve staging is absent", async () => {
  const team=await setupTeam();
  const connect=appPool.connect;
  let injected=false;
  appPool.connect=async function(...args){
    if(args.length || injected)return connect.apply(this,args);
    const client=await connect.call(this),query=client.query,release=client.release;
    client.query=async function(sql,params){
      if(!injected && sql==="begin"){
        injected=true;
        throw Object.assign(new Error("local protected Settings refusal"),{code:"42501"});
      }
      return query.call(this,sql,params);
    };
    client.release=function(...args){
      client.query=query;client.release=release;return release.apply(this,args);
    };
    return client;
  };
  let answer;
  try{
    answer=await api("/teams/"+team.teamId+"/settings",{method:"PUT",cookie:team.padmin.cookie,body:{gpexeTeamId:"7999"}});
  }finally{appPool.connect=connect;}
  assert.equal(injected,true);
  assert.equal(answer.status,500,answer.text);
  assert.equal(answer.body.error,"internal_error");
  assert.equal(answer.body.message,"The GPEXE team could not be set; nothing was changed.");
});

test("26. mounted owning Club approval follows independently revocable policy and inherited Imports licence", async () => {
  await admin.query(fs.readFileSync(new URL("./imports-club-exception-fixture.sql",import.meta.url),"utf8"));
  const packet=await renderImportScopeDraft(admin,"approve");
  await applyImportScopeDraft(admin,packet);
  const team=await setupTeam();await setMode(team,"team");
  const ids=[7800,7801,7802,7803,7804,7805];
  await checkNow(team,ids.map((sessionId,i)=>cleanBundle({sessionId,hour:4+i*2})));
  const listed=await listFor(team),entries=ids.map(id=>listed.find(candidate=>candidate.gpexeTeamSessionId===String(id)));
  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  const holding=(await admin.query("select id from public.user_club_roles where user_id=$1 and club_id=$2 and role='club_admin' and is_active",[team.cadmin.id,team.clubId])).rows[0].id;
  const approve=entry=>withSwitchOn(()=>api("/teams/"+team.teamId+"/candidates/"+entry.id+"/approve",{
    method:"POST",cookie:team.cadmin.cookie,body:{previewHash:entry.previewHash},
  }));
  const change=async(revision,operation,denied)=>(await admin.query(
    "select training_load.imports_club_exception_change($1,$2,$3,$4,$5,$6,$7,'Private HTTP policy proof') revision",
    [team.padmin.id,team.clubId,team.cadmin.id,holding,revision,operation,denied],
  )).rows[0].revision;
  const native=await approve(entries[0]);assert.equal(native.status,200,native.text);
  assert.equal(await change(0,"approve",true),1);
  const denied=await approve(entries[1]);assert.equal(denied.status,403,denied.text);
  assert.equal((await admin.query("select is_active from public.user_club_roles where id=$1",[holding])).rows[0].is_active,true);
  await admin.query("begin");
  try{
    await admin.query("select public.lock_club_ceiling($1::uuid[],'shared')",[[team.clubId]]);
    assert.equal((await admin.query("select training_load.imports_club_exception_allowed($1,$2,$3,'undo') allowed",[team.cadmin.id,team.clubId,team.teamId])).rows[0].allowed,true);
  }finally{await admin.query("rollback");}
  assert.equal(await change(1,"approve",false),2);
  assert.equal(await change(2,"undo",true),3);
  const independent=await approve(entries[1]);assert.equal(independent.status,200,independent.text);

  const {asActor}=await import("./permission-roles-world.mjs");
  const ceiling=async(module,action)=>asActor(db.url,team.padmin.id,async client=>{
    await client.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[team.clubId]]);
    if(action==="close")await client.query("insert into public.club_permission_ceiling(club_id,module_word,closed_by_user_id,reason) values($1,$2,$3,'Private licence proof')",[team.clubId,module,team.padmin.id]);
    else await client.query("delete from public.club_permission_ceiling where club_id=$1 and module_word=$2",[team.clubId,module]);
    await client.query("insert into public.club_permission_ceiling_changes(club_id,module_word,action,performed_by_user_id,reason) values($1,$2,$3,$4,'Private licence proof')",[team.clubId,module,action,team.padmin.id]);
  });
  for(const [index,module]of ["training_load","imports"].entries()){
    await ceiling(module,"close");
    const closed=await approve(entries[index+2]);assert.ok([403,404].includes(closed.status),closed.text);
    assert.equal((await admin.query("select count(*)::int n from training_load.gpexe_import_approvals where candidate_id=$1",[entries[index+2].id])).rows[0].n,0);
    await ceiling(module,"open");
    const reopened=await approve(entries[index+2]);assert.equal(reopened.status,200,reopened.text);
  }
  assert.equal((await admin.query("select count(*)::int n from training_load.import_approve_scope_witness")).rows[0].n,0);
});

test("27. revoked next batch item cannot disclose an already-imported approval identifier", async () => {
  const packet=await renderImportScopeDraft(admin,"approve");await applyImportScopeDraft(admin,packet);
  const team=await setupTeam();await setMode(team,"team");
  const ids=[7810,7811,7812];await checkNow(team,ids.map((sessionId,i)=>cleanBundle({sessionId,hour:6+i*2})));
  const list=await listFor(team),entries=ids.map(id=>list.find(entry=>entry.gpexeTeamSessionId===String(id)));
  const imported=await withSwitchOn(()=>api("/teams/"+team.teamId+"/candidates/"+entries[1].id+"/approve",{
    method:"POST",cookie:team.padmin.cookie,body:{previewHash:entries[1].previewHash},
  }));
  assert.equal(imported.status,200,imported.text);
  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  await editVariablesManageTestRole(admin,"import.approve",true,ROLE_IDS.team_coach);
  const hash=crypto.createHash("sha256").update(team.coach.cookie.slice("optimove_session=".length)).digest("base64url");
  let commits=0;
  service.setApprovalCommitForTests(async client=>{
    const result=await client.query("commit");
    if(++commits===1)await admin.query("delete from public.auth_sessions where token_hash=$1",[hash]);
    return result;
  });
  let answer;
  try{
    answer=await withSwitchOn(()=>api("/teams/"+team.teamId+"/imports",{
      method:"POST",cookie:team.coach.cookie,body:{candidateIds:entries.map(entry=>entry.id),previewHashes:Object.fromEntries(entries.map(entry=>[entry.id,entry.previewHash]))},
    }));
  }finally{service.setApprovalCommitForTests(null);}
  assert.equal(answer.status,200,answer.text);
  assert.deepEqual(answer.body.results.map(result=>[result.outcome,result.code]),[["imported",null],["refused","not_an_approver"],["not_attempted",null]]);
  assert.equal(answer.body.results[1].approvalId ?? null,null);
});

test("28. scoped stale and missing-binding approvals leave candidate previews unchanged", async () => {
  const packet=await renderImportScopeDraft(admin,"approve");await applyImportScopeDraft(admin,packet);
  const team=await setupTeam();await setMode(team,"team");
  const ids=[7820,7821];await checkNow(team,ids.map((sessionId,i)=>cleanBundle({sessionId,hour:8+i*2})));
  const list=await listFor(team),entries=ids.map(id=>list.find(entry=>entry.gpexeTeamSessionId===String(id)));
  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  await editVariablesManageTestRole(admin,"import.approve",true,ROLE_IDS.team_coach);
  const read=async id=>(await admin.query("select to_jsonb(c) row from training_load.gpexe_import_candidates c where id=$1",[id])).rows[0].row;
  const approve=(entry,hash)=>withSwitchOn(()=>api("/teams/"+team.teamId+"/candidates/"+entry.id+"/approve",{
    method:"POST",cookie:team.coach.cookie,body:{previewHash:hash},
  }));
  const staleBefore=await read(entries[0].id);
  const stale=await approve(entries[0],"0".repeat(64));
  assert.equal(stale.status,409,stale.text);assert.equal(stale.body.error,"preview_changed");
  assert.deepEqual(await read(entries[0].id),staleBefore);
  const connectionId=(await admin.query("select connection_id from training_load.source_team_bindings where id=$1",[team.bindingId])).rows[0].connection_id;
  const response=await fetch(apiBase+"/api/training-load/sources/gpexe/connections/"+connectionId+"/bindings/"+team.bindingId+"/unbind",{
    method:"POST",headers:{"content-type":"application/json",cookie:team.padmin.cookie},
    body:JSON.stringify({requestKey:key(),reason:"Private missing binding proof",expected:{teamId:team.teamId,sourceTeamId:team.sourceTeamId}}),
  });
  const unbound=await response.text();assert.equal(response.status,200,unbound);
  const bindingBefore=await read(entries[1].id);
  const missing=await approve(entries[1],entries[1].previewHash);
  assert.equal(missing.status,409,missing.text);assert.equal(missing.body.error,"preview_changed");
  assert.deepEqual(await read(entries[1].id),bindingBefore);
  assert.equal((await admin.query("select count(*)::int n from training_load.gpexe_import_approvals where owner_team_id=$1",[team.teamId])).rows[0].n,0);
});

test("29. absent switch preserves eligible grant 409 and denies the ineligible native lane", async () => {
  const packet=await renderImportScopeDraft(admin,"approve");await applyImportScopeDraft(admin,packet);
  const team=await createGpexePilotOrg(admin,{athleteNames:["Switch proof"]});
  const coach=await coachOf(team.teamId),platform=await platformAdmin();
  assert.equal((await admin.query("select count(*)::int n from training_load.gpexe_team_import_switch where owner_team_id=$1",[team.teamId])).rows[0].n,0);
  const {rows:[{ddl}]}=await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'","'variables.view', 'import.approve'"));
  await editVariablesManageTestRole(admin,"import.approve",true,ROLE_IDS.team_coach);
  const candidateId=key(),previewHash="0".repeat(64);
  const call=()=>withSwitchOn(()=>api("/teams/"+team.teamId+"/candidates/"+candidateId+"/approve",{
    method:"POST",cookie:coach.cookie,body:{previewHash},
  }));
  const denied=await call();assert.equal(denied.status,403,denied.text);
  const grant=await api("/teams/"+team.teamId+"/approvers",{
    method:"POST",cookie:platform.cookie,body:{userId:coach.id,reason:"Exact pilot switch fixture"},
  });
  assert.ok([200,201].includes(grant.status),grant.text);
  const eligible=await call();assert.equal(eligible.status,409,eligible.text);
  assert.equal(eligible.body.error,"team_import_switch_off");
  const batch=await withSwitchOn(()=>api("/teams/"+team.teamId+"/imports",{
    method:"POST",cookie:coach.cookie,body:{candidateIds:[candidateId],previewHashes:{[candidateId]:previewHash}},
  }));
  assert.equal(batch.status,409,batch.text);assert.equal(batch.body.error,"team_import_switch_off");
});

test("30. archived approval, checked approval and queued Club revocation complete without a lock cycle", async () => {
  await admin.query(fs.readFileSync(new URL("./imports-club-exception-fixture.sql", import.meta.url), "utf8"));
  const packet = await renderImportScopeDraft(admin, "approve");
  await applyImportScopeDraft(admin, packet);
  const team = await setupTeam();
  await setMode(team, "team");
  await checkNow(team, [cleanBundle({ sessionId: 7830 })]);
  const candidate = (await listFor(team)).find(entry => entry.gpexeTeamSessionId === "7830");
  assert.ok(candidate);
  const { rows: [{ ddl }] } = await admin.query("select pg_get_functiondef(to_regprocedure('public.permission_word_honoured(text)')) ddl");
  await admin.query(ddl.replace("'variables.view'", "'variables.view', 'import.approve'"));
  const holding = (await admin.query(
    "select id from public.user_club_roles where user_id=$1 and club_id=$2 and role='club_admin' and is_active",
    [team.cadmin.id, team.clubId],
  )).rows[0].id;
  await admin.query(
    "create function training_load.import_approve_lab_pause() returns trigger language plpgsql as $pause$ " +
    "begin if new.candidate_id='" + candidate.id + "'::uuid then perform pg_advisory_xact_lock(67128021); end if; return null; end $pause$;" +
    "create trigger zzz_import_approve_lab_pause after insert on training_load.gpexe_import_approvals for each row execute function training_load.import_approve_lab_pause();"
  );
  const archive = await previousDashboardServer(db.url, { GPEXE_IMPORT_APPLY_ENABLED: "true" }, "b38bb73531eb98cf17f6f85a4e3e63534995dd85");
  const blocker = await newClient();
  const policyWriter = await newClient();
  const path = "/teams/" + team.teamId + "/candidates/" + candidate.id + "/approve";
  const body = { previewHash: candidate.previewHash };
  let oldPending;
  let checkedPending;
  let revokePending;
  const blockedBy = async blockingPid => {
    for (let attempt = 0; attempt < 120; attempt++) {
      const row = (await admin.query(
        "select pid from pg_stat_activity where datname=current_database() and $1=any(pg_blocking_pids(pid)) and pid<>$2 limit 1",
        [blockingPid, admin.processID],
      )).rows[0];
      if (row) return row.pid;
      await sleep(20);
    }
    assert.fail("the expected real PostgreSQL lock wait was not observed");
  };
  try {
    await blocker.query("begin");
    await blocker.query("select pg_advisory_xact_lock(67128021)");
    oldPending = fetch(archive.baseUrl + "/api/training-load/gpexe" + path, {
      method: "POST", headers: { cookie: team.cadmin.cookie, "content-type": "application/json" }, body: JSON.stringify(body),
    });
    oldPending.catch(() => {});
    const oldPid = await blockedBy(blocker.processID);
    checkedPending = withSwitchOn(() => api(path, { method: "POST", cookie: team.cadmin.cookie, body }));
    checkedPending.catch(() => {});
    const checkedPid = await blockedBy(oldPid);
    revokePending = policyWriter.query(
      "select training_load.imports_club_exception_change($1,$2,$3,$4,0,'approve',true,'Queued exact holder withdrawal') revision",
      [team.padmin.id, team.clubId, team.cadmin.id, holding],
    );
    revokePending.catch(() => {});
    assert.equal(await blockedBy(checkedPid), policyWriter.processID);
    await blocker.query("commit");
    const oldResponse = await oldPending;
    const oldText = await oldResponse.text();
    assert.equal(oldResponse.status, 200, oldText);
    const checked = await checkedPending;
    assert.equal(checked.status, 409, checked.text);
    assert.equal(checked.body.error, "preview_changed");
    assert.equal((await revokePending).rows[0].revision, 1);
    assert.equal((await admin.query(
      "select count(*)::int n from training_load.gpexe_import_approvals where candidate_id=$1", [candidate.id],
    )).rows[0].n, 1);
    assert.equal(await readTrackFirstUse(admin), null);
    const denied = await withSwitchOn(() => api(path, { method: "POST", cookie: team.cadmin.cookie, body }));
    assert.equal(denied.status, 403, denied.text);
    assert.equal(denied.body.error, "not_an_approver");
  } finally {
    await blocker.query("rollback").catch(() => {});
    await blocker.end();
    await Promise.allSettled([oldPending, checkedPending, revokePending].filter(Boolean));
    await policyWriter.end();
    await archive.stop();
  }
});

test('31. exact numbered v129 keeps reviewed runtime on native fallback without activation',async()=>{
  await db.applyThrough('202612311000');
  const migration='202612311000_training_load_v129_import_approve_closed.sql';
  const bytes=fs.readFileSync(new URL('../../../migrations_v2/'+migration,import.meta.url));
  const expected=crypto.createHash('sha256').update(bytes).digest('hex');
  assert.equal(expected,'b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e');
  assert.equal((await admin.query('select checksum from public.schema_migrations where migration_name=$1',['migrations_v2/'+migration])).rows[0].checksum,expected);
  const closed=async()=>{
    const row=(await admin.query(`select not public.permission_word_honoured('import.approve') as closed,
      (select first_scoped_write_at is null from training_load.import_approve_scope_use where singleton) as unused,
      (select count(*)=0 from training_load.import_approve_scope_witness) as empty`)).rows[0];
    assert.deepEqual(row,{closed:true,unused:true,empty:true});
  };
  await closed();
  const team=await setupTeam();await setMode(team,'team');
  const athletes=standardAthletes().map(a=>structuredClone(a));
  athletes[0].tracks=[78921];athletes[1].tracks=[78922];
  for(const athlete of athletes.slice(0,2))for(const part of athlete.parts)delete part.track;
  await checkNow(team,[cleanBundle({sessionId:7890,hour:6}),cleanBundle({sessionId:7891,hour:8}),
    makeBundle({sessionId:7892,gpexeTeamId:77,start:'2026-09-14T10:08:12',athletes})]);
  const listed=await listFor(team),single=listed.find(c=>c.gpexeTeamSessionId==='7890'),batch=listed.find(c=>c.gpexeTeamSessionId==='7891'),track=listed.find(c=>c.gpexeTeamSessionId==='7892');
  assert.ok(single&&batch&&track);
  await withSwitchOn(async()=>{
    const one=await api(`/teams/${team.teamId}/candidates/${single.id}/approve`,{method:'POST',cookie:team.coach.cookie,body:{previewHash:single.previewHash}});
    assert.equal(one.status,200,one.text);
    const many=await api(`/teams/${team.teamId}/imports`,{method:'POST',cookie:team.coach.cookie,body:{candidateIds:[batch.id],previewHashes:{[batch.id]:batch.previewHash}}});
    assert.equal(many.status,200,many.text);assert.equal(many.body.results[0].outcome,'imported',many.text);
  });
  await closed();
  const path=`/teams/${team.teamId}/candidates/${track.id}/track-choices/103`;
  const input={requestKey:key(),choice:'none',expectedChoiceId:null};
  const put=(body=input)=>api(path,{method:'PUT',cookie:team.coach.cookie,body});
  const native=await put();assert.equal(native.status,201,native.text);
  await setMode(team,'team',false);
  const replay=await put();assert.equal(replay.status,200,replay.text);assert.equal(replay.body.choice.id,native.body.choice.id);assert.equal(replay.body.replayed,true);
  const paused=await put({requestKey:key(),choice:'cleared',expectedChoiceId:native.body.choice.id});
  assert.equal(paused.status,409,paused.text);assert.equal(paused.body.error,'team_import_switch_off');
  const archive=await previousDashboardServer(db.url,{},'b38bb73531eb98cf17f6f85a4e3e63534995dd85');
  try{
    const send=async body=>{const r=await fetch(archive.baseUrl+'/api/training-load/gpexe'+path,{method:'PUT',headers:{cookie:team.coach.cookie,'content-type':'application/json'},body:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
    const oldReplay=await send(input);assert.equal(oldReplay.status,200,JSON.stringify(oldReplay.body));assert.equal(oldReplay.body.choice.id,native.body.choice.id);assert.equal(oldReplay.body.replayed,true);
    const oldPaused=await send({requestKey:key(),choice:'cleared',expectedChoiceId:native.body.choice.id});assert.equal(oldPaused.status,409,JSON.stringify(oldPaused.body));assert.equal(oldPaused.body.error,'team_import_switch_off');
    await setMode(team,'team',true);
    const oldInput={requestKey:key(),choice:'cleared',expectedChoiceId:native.body.choice.id};
    const oldCreated=await send(oldInput);assert.equal(oldCreated.status,201,JSON.stringify(oldCreated.body));
    const newReplay=await put(oldInput);assert.equal(newReplay.status,200,newReplay.text);assert.equal(newReplay.body.choice.id,oldCreated.body.choice.id);assert.equal(newReplay.body.replayed,true);
  }finally{await archive.stop();}
  await closed();
  assert.equal((await admin.query('select count(*)::int n from training_load.gpexe_import_approvals where owner_team_id=$1',[team.teamId])).rows[0].n,2);
  const post=fs.readFileSync(new URL('../../../docs/runbooks/import-approve-v129/postcheck.sql',import.meta.url),'utf8');
  const {assertCheckLinkOperator}=await import('./import-check-link-operator-fixture.mjs');
  await assertCheckLinkOperator(admin,post);
});

test('33. numbered closed v131 keeps native status, Undo and approval unchanged with the dormant JS',async()=>{
  await db.applyThrough('202701011000');
  const team=await setupTeam();await setMode(team,'team');
  const actors=[team.coach,team.cadmin,team.padmin];
  const status=actor=>api('/teams/'+team.teamId+'/status',{cookie:actor.cookie});
  const snapshot=async()=>{const out=[];for(const actor of actors){const r=await status(actor);assert.equal(r.status,200,r.text);out.push({viewer:r.body.viewer,switch:r.body.teamImportSwitch});}return out;};
  const before=await snapshot();await setMode(team,'team',false);const beforeOff=await snapshot();await setMode(team,'team',true);
  const calls=src.calls.length;
  await db.applyThrough('202701021000');
  const name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql';
  assert.equal((await admin.query('select checksum from public.schema_migrations where migration_name=$1',[name])).rows[0].checksum,'8fef1bb3d7949ce86011e705e652576f10604ebc1d4fe253853147fc072fa175');
  assert.deepEqual(await snapshot(),before);await setMode(team,'team',false);assert.deepEqual(await snapshot(),beforeOff);await setMode(team,'team',true);
  assert.equal(src.calls.length,calls,'closed informational status does not call a provider');
  const {rows:[phase]}=await admin.query("select management_ready,approve_active,contract_version,not public.permission_word_honoured('import.approve') as word_closed from training_load.imports_club_policy_stage()");
  assert.deepEqual(phase,{management_ready:false,approve_active:false,contract_version:1,word_closed:true});
  const read=await fetch(apiBase+'/api/organization/roles/users/'+team.cadmin.id+'/clubs/'+team.clubId,{headers:{cookie:team.padmin.cookie}});const person=await read.json();assert.equal(read.status,200,JSON.stringify(person));
  assert.ok(person.holdings.every(h=>!h.importsClubException));assert.ok(person.holdings.every(h=>h.actions.change));
  const catalogResponse=await fetch(apiBase+'/api/organization/roles/catalog?clubId='+team.clubId,{headers:{cookie:team.padmin.cookie}});const catalog=await catalogResponse.json();assert.equal(catalogResponse.status,200,JSON.stringify(catalog));
  for(const word of ['import.approve','import.undo']){const p=catalog.permissions.find(p=>p.word===word);assert.equal(p.honoured,false);assert.equal(p.storable,false);}
  await checkNow(team,[cleanBundle({sessionId:8290,hour:6})]);const candidate=(await listFor(team)).find(c=>c.gpexeTeamSessionId==='8290');assert.ok(candidate);
  const result=await withSwitchOn(()=>api('/teams/'+team.teamId+'/candidates/'+candidate.id+'/approve',{method:'POST',cookie:team.cadmin.cookie,body:{previewHash:candidate.previewHash}}));assert.equal(result.status,200,result.text);
  assert.equal((await admin.query('select count(*)::int n from training_load.gpexe_import_approvals where candidate_id=$1',[candidate.id])).rows[0].n,1);
  assert.equal(await readTrackFirstUse(admin),null);assert.equal((await admin.query('select count(*)::int n from training_load.import_approve_scope_witness')).rows[0].n,0);
});
