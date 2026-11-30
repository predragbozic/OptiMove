// Canonical v88 HTTP fixture setup, extracted without changing historical tests.
import {ROLE_IDS} from "./permission-roles-world.mjs";
import {editVariablesManageTestRole} from "./variables-manage-grants.mjs";
import { applyEstimateBridgeForCuratedFixture } from "./external-schedule-m2-fixture.mjs";
// ST-4 (docs/ai/session-type-plan.md section 7, 13 Q3): manual values on the roster - an entry for an athlete without a
// device record, a correction of a measured value, the restore of the measured values - migration v88's provenance table
// and guards, the roster's states, and the undo that removes manual values only after a confirmation that lists them.
// Disposable databases; the imports are the real approvals through the routes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import pg from "pg";
import { applyGpexeTestMigrations, createGpexeDisposableDb, createGpexePilotOrg, GPEXE_TEST_MIGRATIONS } from "../_gpexe-disposable-db.mjs";
import { makeBundle as makeFixtureBundle, standardAthletes } from "../_gpexe-fixtures.mjs";
import { bindThroughRoutes, createFakeSource } from "./gpexe-fake-source.mjs";
import { enableTeamImportSwitch } from "./team-import-switch.mjs";
import { activateBinding } from "./mapped-world.mjs";

const MIGRATIONS = GPEXE_TEST_MIGRATIONS.filter((m) => !m.includes("app_error_events"));
const sourceFenceDraft = true;
const V88_FILE = "202611221300_training_load_v88_manual_values.sql";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be set (see backend/.env.example) to run this test.");
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
const ORIGINAL_SWITCH = process.env.GPEXE_IMPORT_APPLY_ENABLED;
const ORIGINAL_KEYS = process.env.SOURCE_CREDENTIAL_KEYS;
const ORIGINAL_ESTIMATES = process.env.ESTIMATES_ENABLED;
const ORIGINAL_FLAG = process.env.MANUAL_VALUES_ENABLED;
const D1 = "2026-09-14";
let src;
let connections;
let resolver;
let db;
let admin;
let server;
let apiBase;
let service;
let manual;
let createSession;
let appPool;

before(async () => {
  assert.ok(MIGRATIONS.includes(V88_FILE), "v88 is in this suite's migrations");
  if (sourceFenceDraft) {
    const { createPagesDatabase } = await import("./dashboard-pages-db.mjs");
    db = await createPagesDatabase({ through: "202701041000", label: "undo_check" });
  } else db = await createGpexeDisposableDb({ baseDatabaseUrl: ORIGINAL_DATABASE_URL, label: "st4", roleRead: true, migrations: MIGRATIONS });
  admin = new pg.Client({ connectionString: db.url });
  await admin.connect();
  assert.equal((await admin.query("select current_database() as db")).rows[0].db, db.name, "SAFETY: unexpected database");
  if (sourceFenceDraft) {
    await admin.query("alter table public.users alter column first_name set default 'Fixture', alter column last_name set default 'User'; alter table public.athletes alter column athlete_id set default gen_random_uuid()::text, alter column first_name set default 'Fixture', alter column last_name set default 'Athlete'");
  } else await applyEstimateBridgeForCuratedFixture(db.url);
  process.env.DATABASE_URL = db.url;
  delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
  delete process.env.MANUAL_VALUES_ENABLED;
  process.env.ESTIMATES_ENABLED = "true";
  process.env.SOURCE_CREDENTIAL_KEYS = (await import("../../src/sourceCredentialCrypto.js")).generateKeyEntry(1);
  const serverModule = await import("../../src/server.js");
  service = await import("../../src/gpexeImportService.js");
  // The choice previews of tests 19-19d follow each other at once: no per-user interval in this suite.
  service.setRecomputeIntervalForTests(0);
  manual = await import("../../src/manualValueService.js");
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
  manual?.setManualValueTestHooks(null);
  service?.setGpexeClientFactory(null);
  service?.setRecomputeIntervalForTests(null);
  connections?.setSourceFetchForTests(null);
  resolver?.setImportSourceFetchForTests(null);
  const restore = (name, value) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  restore("SOURCE_CREDENTIAL_KEYS", ORIGINAL_KEYS);
  restore("ESTIMATES_ENABLED", ORIGINAL_ESTIMATES);
  restore("MANUAL_VALUES_ENABLED", ORIGINAL_FLAG);
  restore("GPEXE_IMPORT_APPLY_ENABLED", ORIGINAL_SWITCH);
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (appPool) await appPool.end();
  if (admin) await admin.end();
  if (db) await db.drop();
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
});

async function call(base, path, { method = "GET", body, cookie } = {}) {
  const res = await fetch(`${apiBase}${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch { parsed = {}; }
  return { status: res.status, body: parsed, text };
}
const api = (path, opts) => call("/api/training-load/gpexe", path, opts);
const tapi = (path, opts) => call("/api/training-activity", path, opts);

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

function athleteSpec(id) {
  const std = Object.fromEntries(standardAthletes().map((a) => [a.id, a]));
  if (std[id]) return structuredClone(std[id]);
  const a = structuredClone(std[102]);
  a.id = id;
  a.parts = a.parts.map((p) => ({ ...p, time: 1300, distance: 1800 }));
  return a;
}
function bundleOf({ sessionId, hour = 10, ids, distances = {} }) {
  const athletes = ids.map((id, i) => {
    const a = athleteSpec(id);
    if (distances[id] !== undefined) a.parts = a.parts.map((p) => ({ ...p, distance: distances[id] }));
    a.tracks = [sessionId * 10 + i];
    for (const part of a.parts) delete part.track;
    return a;
  });
  return makeFixtureBundle({ detailsDrills: [0, 1], sessionId, gpexeTeamId: 77, start: `2026-09-14T${String(hour).padStart(2, "0")}:08:12`, updatedOn: "2026-09-14T20:18:09.337", athletes });
}

let nextGpexeTeamId = 8400;
// Ana (101), Bea (102), Cil (104) have device records; Eva and Fil are on the roster without one.
async function setupTeam() {
  const org = await createGpexePilotOrg(admin, { athleteNames: ["Ana", "Bea", "Cil", "Dan", "Eva", "Fil"] });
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
  const [a, b, c] = org.athleteIds;
  for (const [gpexeAthleteId, athleteId] of [["101", a], ["102", b], ["104", c]]) {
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

async function importSession(team, bundle) {
  await checkNow(team, [bundle]);
  const list = (await api(`/teams/${team.teamId}/candidates`, { cookie: team.padmin.cookie })).body.candidates;
  const cand = list.find((c) => c.gpexeTeamSessionId === String(bundle.teamSession.id) && c.status === "pending");
  assert.ok(cand, "a pending candidate");
  process.env.GPEXE_IMPORT_APPLY_ENABLED = "true";
  let r;
  try {
    r = await api(`/teams/${team.teamId}/imports`, { method: "POST", cookie: team.padmin.cookie, body: { candidateIds: [cand.id], previewHashes: { [cand.id]: cand.previewHash } } });
  } finally {
    delete process.env.GPEXE_IMPORT_APPLY_ENABLED;
  }
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.results[0].outcome, "imported", r.text);
  const approval = (await admin.query(`select metric_event_id, activity_id from training_load.gpexe_import_approvals where candidate_id = $1`, [cand.id])).rows[0];
  return { candidateId: cand.id, eventId: String(approval.metric_event_id), activityId: String(approval.activity_id) };
}

const key = () => crypto.randomUUID();
const [ANA, BEA, CIL, , EVA, FIL] = [0, 1, 2, 3, 4, 5];
const form = (s, athleteId, cookie) => tapi(`/${s.activityId}/manual-values?athleteId=${athleteId}`, { cookie });
const saveValues = (s, body, cookie) => tapi(`/${s.activityId}/manual-values`, { method: "POST", cookie, body: { requestKey: key(), ...body } });
const restore = (s, body, cookie) => tapi(`/${s.activityId}/manual-values/restore`, { method: "POST", cookie, body: { requestKey: key(), ...body } });
const roster = async (s, cookie) => (await tapi(`/${s.activityId}/roster`, { cookie })).body;
const rowOf = (r, athleteId) => r.athletes.find((a) => a.athleteId === String(athleteId));

const writes = async (teamId) => (await admin.query(
  `select (select count(*) from training_load.metric_manual_values)::int as provenance,
          (select count(*) from training_load.metric_measurement_occasions o join training_load.metric_event_participants p on p.id = o.event_participant_id
            join training_load.metric_events e on e.id = p.event_id where e.owner_team_id = $1)::int as occasions,
          (select count(*) from training_load.metric_event_participants p join training_load.metric_events e on e.id = p.event_id where e.owner_team_id = $1)::int as participants`,
  [teamId],
)).rows[0];

let world;
async function sessionWorld() {
  if (world) return world;
  const team = await setupTeam();
  const s = await importSession(team, bundleOf({ sessionId: 9701, ids: [101, 102, 104] }));
  const distance = String((await admin.query(`select id from training_load.metric_definitions where owner_scope = 'system' and label like 'GPEXE total distance %'`)).rows[0].id);
  const time = String((await admin.query(`select id from training_load.metric_definitions where owner_scope = 'system' and label like 'GPEXE time min %'`)).rows[0].id);
  world = { team, s, distance, time };
  return world;
}

async function needsState(activityId) {
  return (await admin.query(`select athlete_id from training.activity_roster_needs_state($1)`, [activityId])).rows.map((r) => String(r.athlete_id));
}



test('independent Undo policy composes closed and preserves exact existing Approve receipt',async()=>{
 const team=await setupTeam();
 await admin.query("insert into public.user_team_roles(user_id,team_id,role,is_active) values($1,$2,'team_coach',true)",[team.cadmin.id,team.teamId]);
 const sessions=[];for(const [sessionId,hour] of [[9690,7],[9691,9],[9692,11]])sessions.push(await importSession(team,bundleOf({sessionId,hour,ids:[101,102]})));
 await enableTeamImportSwitch(admin,team.teamId,team.padmin.id,{mode:'team',enabled:true});
 const prefix='/users/'+team.cadmin.id+'/clubs/'+team.clubId;const apiRoot='/api/organization/roles';
 const get=async()=>{const r=await call(apiRoot,prefix,{cookie:team.padmin.cookie});assert.equal(r.status,200,r.text);return r.body.holdings.find(h=>h.importsClubException)?.importsClubException;};
 const before=await get();assert.ok(before);assert.deepEqual(before.availableOperations,['approve']);
 const oldBody={requestKey:key(),expectedHoldingVersion:before.holdingVersion,expectedRevision:before.revision,operation:'approve',allowed:false,reason:'Preserved legacy approval receipt'};
 const path=prefix+'/native-holdings/'+before.holdingId+'/import-operations';
 const save=(body)=>call(apiRoot,path,{method:'POST',cookie:team.padmin.cookie,body});
 const old=await save(oldBody);assert.equal(old.status,200,old.text);assert.equal(old.body.approveAllowed,false);
 const receiptBefore=(await admin.query('select request_hash,result from training_load.imports_club_policy_requests where actor_id=$1 and request_key=$2',[team.padmin.id,oldBody.requestKey])).rows[0];
 const fullReceiptBefore=(await admin.query('select to_jsonb(r) value from training_load.imports_club_policy_requests r where actor_id=$1 and request_key=$2',[team.padmin.id,oldBody.requestKey])).rows[0].value;
 const auditBefore=(await admin.query('select to_jsonb(a) value from training_load.imports_club_exception_audit a where holding_id=$1 order by revision',[before.holdingId])).rows.map(r=>r.value);
 const functions=['imports_club_policy_proof','imports_club_policy_read','imports_club_policy_change','imports_club_policy_receipt','imports_club_exception_allowed'];
 const fingerprints=async()=> (await admin.query("select proname,md5(prosrc) body from pg_proc where pronamespace='training_load'::regnamespace and proname=any($1::text[]) order by proname",[functions])).rows;
 const originalFunctions=await fingerprints();
 const migrationName='migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql';
 const apply=fs.readFileSync(new URL('../../../'+migrationName,import.meta.url),'utf8');const checksum=crypto.createHash('sha256').update(apply).digest('hex');
 assert.equal(checksum,'7b4292fb8b2eb8e7ed0fa19e1a001e1e9d23ca56301e6bdf89bcd846cc8c8311');
 await admin.query('begin');try{await admin.query(apply);await admin.query('insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,$3)',[migrationName,checksum,'disposable-undo-policy']);await admin.query('commit');}catch(error){await admin.query('rollback');throw error;}
 assert.deepEqual(await fingerprints(),originalFunctions,'Approve function bodies remain exact');
 assert.deepEqual((await admin.query("select to_jsonb(r)-'operation' as value from training_load.imports_club_policy_requests r where actor_id=$1 and request_key=$2",[team.padmin.id,oldBody.requestKey])).rows[0].value,fullReceiptBefore);
 assert.deepEqual((await admin.query("select to_jsonb(a)-'operation' as value from training_load.imports_club_exception_audit a where holding_id=$1 order by revision",[before.holdingId])).rows.map(r=>r.value),auditBefore);
 assert.equal((await admin.query("select count(*)::int n from pg_constraint where conrelid='training_load.imports_club_exception'::regclass and conname='imports_club_exception_undo_closed'")).rows[0].n,1);
 await assert.rejects(admin.query('update training_load.imports_club_exception set undo_denied=true where holding_id=$1',[before.holdingId]),{code:'23514'});
 assert.deepEqual(await get(),Object.fromEntries(Object.entries(old.body).filter(([key])=>key!=='replayed')));
 const replay=await save(oldBody);assert.equal(replay.status,200,replay.text);assert.deepEqual(replay.body,{...old.body,replayed:true});
 const off=await save({...oldBody,requestKey:key(),operation:'undo'});assert.equal(off.status,400,off.text);
 await admin.query('begin');try{
  await admin.query('alter table training_load.imports_club_exception drop constraint imports_club_exception_undo_closed');
  await admin.query('create or replace function training_load.imports_club_policy_undo_stage() returns table(management_ready boolean,undo_active boolean,contract_version integer) language sql stable set search_path=pg_catalog as $$ select true,false,1 $$');
  await admin.query('commit');
 }catch(error){await admin.query('rollback');throw error;}
 let current=await get();assert.deepEqual(current.availableOperations,['approve','undo']);assert.equal(current.undoAllowed,true);assert.equal(current.undoEnforcementActive,false);
 const undoBody={requestKey:key(),expectedHoldingVersion:current.holdingVersion,expectedRevision:current.revision,operation:'undo',allowed:false,reason:'Disable Undo independently'};
 const changed=await save(undoBody);assert.equal(changed.status,200,changed.text);assert.equal(changed.body.undoAllowed,false);assert.equal(changed.body.approveAllowed,false);
 current=await get();const approve=await save({requestKey:key(),expectedHoldingVersion:current.holdingVersion,expectedRevision:current.revision,operation:'approve',allowed:true,reason:'Restore only Approve'});assert.equal(approve.status,200,approve.text);assert.equal(approve.body.approveAllowed,true);assert.deepEqual(approve.body.availableOperations,['approve']);
 current=await get();assert.equal(current.approveAllowed,true);assert.equal(current.undoAllowed,false);
 const wrongKey=await save({...undoBody,requestKey:oldBody.requestKey,expectedRevision:current.revision});assert.equal(wrongKey.status,409,wrongKey.text);assert.equal(wrongKey.body.error,'request_key_reused');
 const undoReplay=await save(undoBody);assert.equal(undoReplay.status,200,undoReplay.text);assert.deepEqual(undoReplay.body,{...changed.body,replayed:true});
 const receiptAfter=(await admin.query('select request_hash,result from training_load.imports_club_policy_requests where actor_id=$1 and request_key=$2',[team.padmin.id,oldBody.requestKey])).rows[0];assert.deepEqual(receiptAfter,receiptBefore);
 assert.deepEqual(await fingerprints(),originalFunctions);
 const again=await save(oldBody);assert.equal(again.status,200,again.text);assert.deepEqual(again.body,{...old.body,replayed:true});
 // Only this disposable fixture can open the physically closed contracts.
 await admin.query('begin');try{
  await admin.query('lock table training_load.import_deletion_log in access exclusive mode');
  await admin.query('alter table training_load.import_undo_cutover_state drop constraint import_undo_cutover_closed');
  await admin.query("update training_load.import_undo_cutover_state set phase='active',retired_legacy=true where singleton");
  await admin.query('commit');
 }catch(error){await admin.query('rollback');throw error;}
 await admin.query('create or replace function training_load.imports_club_policy_undo_stage() returns table(management_ready boolean,undo_active boolean,contract_version integer) language sql stable set search_path=pg_catalog as $$ select true,true,1 $$');
 await admin.query('create or replace function training_load.import_undo_scope_phase() returns table(contract_version integer,active boolean) language sql stable set search_path=pg_catalog as $$ select 1,true $$');
 const originalWord=(await admin.query("select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) ddl")).rows[0].ddl;const activeWord=originalWord.replace("'variables.view'","'variables.view','import.undo'");assert.notEqual(activeWord,originalWord);await admin.query(activeWord);
 await editVariablesManageTestRole(admin,'import.undo',true,ROLE_IDS.team_coach);
 const status=async()=>{const r=await api('/teams/'+team.teamId+'/status',{cookie:team.cadmin.cookie});assert.equal(r.status,200,r.text);return r.body.viewer;};
 const undo=(session)=>api('/teams/'+team.teamId+'/candidates/'+session.candidateId+'/undo-import',{method:'POST',cookie:team.cadmin.cookie,body:{requestKey:key(),reason:'independent checked Undo'}});
 const calls=src.calls.length;let viewer=await status();assert.equal(viewer.canApprove,true);assert.equal(viewer.undoImport,undefined);
 const denied=await undo(sessions[0]);assert.equal(denied.status,404,denied.text);assert.equal((await admin.query('select count(*)::int n from training_load.import_deletion_log where event_id=$1',[sessions[0].eventId])).rows[0].n,0);
 await enableTeamImportSwitch(admin,team.teamId,team.padmin.id,{mode:'team',enabled:false});
 await setWorkspace(team.cadmin.id,'team',team.teamId);viewer=await status();assert.equal(viewer.undoImport,true);const direct=await undo(sessions[1]);assert.equal(direct.status,200,direct.text);
 await setWorkspace(team.cadmin.id,'club',team.clubId);current=await get();const restored=await save({requestKey:key(),expectedHoldingVersion:current.holdingVersion,expectedRevision:current.revision,operation:'undo',allowed:true,reason:'Restore only Undo'});assert.equal(restored.status,200,restored.text);assert.equal(restored.body.undoEnforcementActive,true);
 viewer=await status();assert.equal(viewer.canApprove,false);assert.equal(viewer.undoImport,true);const club=await undo(sessions[0]);assert.equal(club.status,200,club.text);
 await enableTeamImportSwitch(admin,team.teamId,team.padmin.id,{mode:'team',enabled:true});viewer=await status();assert.equal(viewer.canApprove,true);assert.equal(viewer.undoImport,true);
 const ceiling=async closed=>{const r=await call(apiRoot,'/clubs/'+team.clubId+'/ceiling',{method:'POST',cookie:team.padmin.cookie,body:{requestKey:key(),close:closed?['training_load']:[],open:closed?[]:['training_load'],reason:'Undo effective parent closure'}});assert.equal(r.status,200,r.text);};
 await ceiling(true);viewer=await status();assert.equal(viewer.undoImport,undefined);await ceiling(false);viewer=await status();assert.equal(viewer.undoImport,true);
 current=await get();const independent=await save({requestKey:key(),expectedHoldingVersion:current.holdingVersion,expectedRevision:current.revision,operation:'approve',allowed:false,reason:'Approve off while Undo remains on'});assert.equal(independent.status,200,independent.text);viewer=await status();assert.equal(viewer.canApprove,false);assert.equal(viewer.undoImport,true);
 const approveStage=(await admin.query("select pg_get_functiondef('training_load.imports_club_policy_stage()'::regprocedure) ddl")).rows[0].ddl;
 await admin.query('create or replace function training_load.imports_club_policy_stage() returns table(management_ready boolean,approve_active boolean,contract_version integer) language sql stable security definer set search_path=pg_catalog as $$ select false,false,1 $$');
 current=await get();assert.deepEqual(current.availableOperations,['undo']);assert.equal(current.undoAllowed,true);viewer=await status();assert.equal(viewer.undoImport,true);assert.equal(viewer.canApprove,false);
 const finalUndo=await undo(sessions[2]);assert.equal(finalUndo.status,200,finalUndo.text);await admin.query(approveStage);
 // A real committed policy write with a lost acknowledgement must verify the
 // Undo-typed receipt under fresh authority, without dispatching another write.
 const {createImportsClubPolicy}=await import('../../src/importsClubPolicy.js');const {loadAuthorizationContext}=await import('../../src/authz.js');
 const ctx={userId:team.padmin.id,sessionToken:team.padmin.cookie.slice('optimove_session='.length),authz:await loadAuthorizationContext({id:team.padmin.id},appPool.query.bind(appPool))};
 let loseAck=true,commitCount=0;
 const faultPool={connect:async()=>{const c=await appPool.connect();return {on:c.on.bind(c),removeListener:c.removeListener.bind(c),release:c.release.bind(c),query:async(sql,values)=>{const r=await c.query(sql,values);if(sql==='commit'){commitCount++;if(loseAck){loseAck=false;throw Object.assign(new Error('lost policy commit acknowledgement'),{code:'ECONNRESET'});}}return r;}};}};
 current=await get();const faultBody={requestKey:key(),expectedHoldingVersion:current.holdingVersion,expectedRevision:current.revision,operation:'undo',allowed:false,reason:'Real Undo policy receipt recovery'};
 const target={userId:team.cadmin.id,clubId:team.clubId,holdingId:before.holdingId};
 const verified=await createImportsClubPolicy({pool:faultPool,enabled:true}).change(ctx,target,faultBody);assert.equal(verified.verified_after_commit_error,true);assert.equal(verified.undoAllowed,false);assert.equal(commitCount,1);
 const once=await save(faultBody);assert.equal(once.status,200,once.text);assert.equal(once.body.replayed,true);assert.equal(once.body.revision,verified.revision);
 assert.equal((await admin.query('select count(*)::int n from training_load.imports_club_policy_requests where actor_id=$1 and request_key=$2',[team.padmin.id,faultBody.requestKey])).rows[0].n,1);
 const opposite=await save({...faultBody,operation:'approve',allowed:true});assert.equal(opposite.status,409,opposite.text);assert.equal(opposite.body.error,'request_key_reused');
 const freshCookie='optimove_session='+await createSession(team.padmin.id),freshHash=crypto.createHash('sha256').update(freshCookie.slice('optimove_session='.length)).digest('base64url');
 const counts=async()=> (await admin.query('select (select count(*)::int from training_load.imports_club_exception_audit) audits,(select count(*)::int from training_load.imports_club_policy_requests) receipts')).rows[0];
 const previousCounts=await counts();await admin.query('begin');await admin.query("select public.lock_club_ceiling($1::uuid[],'exclusive')",[[team.clubId]]);
 const waiting=call(apiRoot,path,{method:'POST',cookie:freshCookie,body:faultBody});
 try{let blocked=false;for(let i=0;i<90;i++){const r=await appPool.query('select pid from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[admin.processID]);if(r.rowCount){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,10));}assert.equal(blocked,true);await appPool.query('delete from public.auth_sessions where token_hash=$1',[freshHash]);}finally{await admin.query('rollback');}
 const revoked=await waiting;assert.equal(revoked.status,404,revoked.text);assert.deepEqual(revoked.body,{error:'notFound'});assert.deepEqual(await counts(),previousCounts);
 assert.equal(src.calls.length,calls,'policy/status/licence/Undo do not contact provider');
 assert.equal((await admin.query('select count(*)::int n from training_load.import_undo_scope_witness')).rows[0].n,0);
 assert.deepEqual(await fingerprints(),originalFunctions);

});
