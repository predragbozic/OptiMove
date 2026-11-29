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
    db = await createPagesDatabase({ through: "202701031000", label: "undo_check" });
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

test('Undo v133 closed mounted parity and private staged candidate-bound v88 command',async()=>{
 const team=await setupTeam();
 const original=await importSession(team,bundleOf({sessionId:9790,hour:7,ids:[101,102]}));
 const staged=await importSession(team,bundleOf({sessionId:9791,hour:9,ids:[101,102]}));
 const manualSession=await importSession(team,bundleOf({sessionId:9792,hour:11,ids:[101,102]}));
 const distance=(await admin.query("select id from training_load.metric_definitions where owner_scope='system' and label like 'GPEXE total distance %'")).rows[0].id;
 const saved=await saveValues(manualSession,{athleteId:team.athleteIds[EVA],values:[{metricDefinitionId:distance,value:601}]},team.coach.cookie);assert.equal(saved.status,201,saved.text);
 const expiring=await importSession(team,bundleOf({sessionId:9793,hour:13,ids:[101,102]}));
 const committedThenRevoked=await importSession(team,bundleOf({sessionId:9794,hour:15,ids:[101,102]}));
 const readFailure=await importSession(team,bundleOf({sessionId:9795,hour:17,ids:[101,102]}));
 const unknownAck=await importSession(team,bundleOf({sessionId:9796,hour:19,ids:[101,102]}));
 const root='/teams/'+team.teamId;
 const preview=(s,who)=>api(root+'/candidates/'+s.candidateId+'/undo-preview',{cookie:who.cookie});
 const undo=(s,who,body)=>api(root+'/candidates/'+s.candidateId+'/undo-import',{method:'POST',cookie:who.cookie,body});
 await enableTeamImportSwitch(admin,team.teamId,team.padmin.id,{mode:'team',enabled:false});
 const before=await preview(original,team.coach);assert.equal(before.status,200,before.text);
 const file=new URL('../../../migrations_v2/202701041000_training_load_v133_import_undo_closed.sql',import.meta.url);
 const sql=fs.readFileSync(file,'utf8');await admin.query('begin');try{await admin.query(sql);await admin.query('insert into public.schema_migrations(migration_name,checksum,runner_version) values($1,$2,$3)',['migrations_v2/202701041000_training_load_v133_import_undo_closed.sql',crypto.createHash('sha256').update(sql).digest('hex'),'fixture']);await admin.query('commit');}catch(error){await admin.query('rollback');throw error;}
 assert.deepEqual((await admin.query('select * from training_load.import_undo_scope_phase()')).rows[0],{contract_version:1,active:false});
 const after=await preview(original,team.coach);assert.equal(after.status,200,after.text);assert.deepEqual(after.body.undoPreview.removedCounts,before.body.undoPreview.removedCounts);
 const nativeBody={requestKey:key(),reason:'closed native parity',expected:{eventId:original.eventId}};
 const native=await undo(original,team.cadmin,nativeBody);assert.equal(native.status,200,native.text);
 assert.equal((await admin.query('select first_scoped_write_at from training_load.import_undo_scope_use')).rows[0].first_scoped_write_at,null);
 const definition=(await admin.query("select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) ddl")).rows[0].ddl;
 const amended=definition.replace("'variables.view'","'variables.view','import.undo'");assert.notEqual(amended,definition);await admin.query(amended);
 const closed=await preview(staged,team.coach);assert.equal(closed.status,404,closed.text);
 await editVariablesManageTestRole(admin,'import.undo',true,ROLE_IDS.team_coach);
 await admin.query('create or replace function training_load.import_undo_scope_phase() returns table(contract_version integer,active boolean) language sql stable set search_path=pg_catalog as $$ select 1,true $$');
 const calls=src.calls.length;
 const shown=await preview(staged,team.coach);assert.equal(shown.status,200,shown.text);
 assert.equal((await admin.query('select first_scoped_write_at from training_load.import_undo_scope_use')).rows[0].first_scoped_write_at,null,'preview must roll back stamp');
 assert.equal((await admin.query('select count(*)::int n from training_load.import_undo_scope_witness')).rows[0].n,0);
 const linked=await api(root+'/activities/'+staged.activityId+'/import-undo',{cookie:team.coach.cookie});assert.equal(linked.status,200,linked.text);assert.equal(linked.body.importUndo.candidateId,staged.candidateId);
 const body={requestKey:key(),reason:'private checked Undo with switch off'};
 const applied=await undo(staged,team.coach,body);assert.equal(applied.status,200,applied.text);assert.equal(applied.body.undo.eventId,staged.eventId);assert.equal(applied.body.undo.previewReady,true);
 const replay=await undo(staged,team.coach,body);assert.equal(replay.status,200,replay.text);assert.equal(replay.body.undo.replayed,true);assert.equal(replay.body.undo.deletionLogId,applied.body.undo.deletionLogId);
 const close=async closed=>{const response=await call('/api/organization/roles','/clubs/'+team.clubId+'/ceiling',{method:'POST',cookie:team.padmin.cookie,body:{requestKey:key(),close:closed?['training_load']:[],open:closed?[]:['training_load'],reason:'effective parent Undo proof'}});assert.equal(response.status,200,response.text);};
 await close(true);const denied=await preview(manualSession,team.coach);assert.equal(denied.status,404,denied.text);await close(false);
 const manualPreview=await preview(manualSession,team.cadmin);assert.equal(manualPreview.status,200,manualPreview.text);assert.equal(manualPreview.body.undoPreview.needsManualConfirmation,true);
 const manualBody={requestKey:key(),reason:'exact manual confirmation with omitted expected event'};
 const need=await undo(manualSession,team.cadmin,manualBody);assert.equal(need.status,409,need.text);assert.equal(need.body.error,'manual_values_need_confirmation');
 const removed=await undo(manualSession,team.cadmin,{...manualBody,manualValuesFingerprint:manualPreview.body.undoPreview.manualValues.fingerprint});assert.equal(removed.status,200,removed.text);assert.equal(removed.body.undo.manualValues.count,1);assert.equal(removed.body.undo.eventId,manualSession.eventId);
 const undoService=await import('../../src/gpexeSessionUndoService.js');
 const expiringHash=crypto.createHash('sha256').update(team.coach.cookie.slice('optimove_session='.length)).digest('base64url');
 undoService.setUndoBeforeCommitForTests(client=>client.query("update public.auth_sessions set expires_at=clock_timestamp()-interval '1 second' where user_id=$1 and token_hash=$2",[team.coach.id,expiringHash]));
 try{
   const refused=await undo(expiring,team.coach,{requestKey:key(),reason:'expiry immediately before commit'});assert.equal(refused.status,404,refused.text);
 }finally{undoService.setUndoBeforeCommitForTests(null);}
 assert.equal((await admin.query('select count(*)::int n from training_load.metric_events where id=$1',[expiring.eventId])).rows[0].n,1);
 assert.equal((await admin.query('select count(*)::int n from training_load.import_deletion_log where event_id=$1',[expiring.eventId])).rows[0].n,0);
 assert.equal((await admin.query('select count(*)::int n from training_load.gpexe_session_undo_requests where candidate_id=$1',[expiring.candidateId])).rows[0].n,0);
 const committedBody={requestKey:key(),reason:'confirmed commit then native holding revoked'};
 undoService.setUndoCommitBoundForTests(15000,async client=>{
   await client.query('commit');
   await admin.query("update public.user_team_roles set is_active=false where user_id=$1 and team_id=$2 and role='team_coach'",[team.coach.id,team.teamId]);
 });
 let confirmed;
 try{confirmed=await undo(committedThenRevoked,team.coach,committedBody);}finally{undoService.setUndoCommitBoundForTests(null);}
 assert.equal(confirmed.status,200,confirmed.text);assert.deepEqual(confirmed.body,{undo:{committed:true,detailsAvailable:false}});
 assert.equal((await admin.query('select count(*)::int n from training_load.metric_events where id=$1',[committedThenRevoked.eventId])).rows[0].n,0);
 assert.equal((await admin.query('select count(*)::int n from training_load.import_deletion_log where event_id=$1',[committedThenRevoked.eventId])).rows[0].n,1);
 const durable=(await admin.query('select new_candidate_id,deletion_log_id from training_load.gpexe_session_undo_requests where candidate_id=$1 and request_key=$2',[committedThenRevoked.candidateId,committedBody.requestKey])).rows;assert.equal(durable.length,1);
 assert.equal((await admin.query('select preview_hash from training_load.gpexe_import_candidates where id=$1',[durable[0].new_candidate_id])).rows[0].preview_hash,null,'lost scope cannot update offered preview after commit');
 await admin.query("update public.user_team_roles set is_active=true where user_id=$1 and team_id=$2 and role='team_coach'",[team.coach.id,team.teamId]);
 const restored=await undo(committedThenRevoked,team.coach,committedBody);assert.equal(restored.status,200,restored.text);assert.equal(restored.body.undo.replayed,true);assert.equal(restored.body.undo.deletionLogId,durable[0].deletion_log_id);
 assert.equal((await admin.query('select count(*)::int n from training_load.import_deletion_log where event_id=$1',[committedThenRevoked.eventId])).rows[0].n,1);
 const unavailableBody={requestKey:key(),reason:'confirmed commit then checkout failure'};
 const originalConnect=appPool.connect;let failedCheckouts=0;
 undoService.setUndoCommitBoundForTests(15000,async client=>{
   await client.query('commit');
   appPool.connect=async()=>{appPool.connect=originalConnect;failedCheckouts++;throw Object.assign(new Error('forced postcommit checkout failure'),{code:'ETIMEDOUT'});};
 });
 let unavailable;
 try{unavailable=await undo(readFailure,team.coach,unavailableBody);}finally{appPool.connect=originalConnect;undoService.setUndoCommitBoundForTests(null);}
 assert.equal(failedCheckouts,1);assert.equal(unavailable.status,200,unavailable.text);assert.deepEqual(unavailable.body,{undo:{committed:true,detailsAvailable:false}});
 assert.equal((await admin.query('select count(*)::int n from training_load.metric_events where id=$1',[readFailure.eventId])).rows[0].n,0);
 assert.equal((await admin.query('select count(*)::int n from training_load.import_deletion_log where event_id=$1',[readFailure.eventId])).rows[0].n,1);
 const recovered=await undo(readFailure,team.coach,unavailableBody);assert.equal(recovered.status,200,recovered.text);assert.equal(recovered.body.undo.replayed,true);
 assert.equal((await admin.query('select count(*)::int n from training_load.gpexe_session_undo_requests where candidate_id=$1 and request_key=$2',[readFailure.candidateId,unavailableBody.requestKey])).rows[0].n,1);
 const unknownBody={requestKey:key(),reason:'lost acknowledgement retains uncertain result'};
 undoService.setUndoCommitBoundForTests(15000,async client=>{await client.query('commit');throw new Error('Connection terminated after commit acknowledgement was lost');});
 let unknown;
 try{unknown=await undo(unknownAck,team.coach,unknownBody);}finally{undoService.setUndoCommitBoundForTests(null);}
 assert.equal(unknown.status,503,unknown.text);assert.equal(unknown.body.error,'outcome_unknown');assert.equal(unknown.body.undo,undefined);
 const known=await undo(unknownAck,team.coach,unknownBody);assert.equal(known.status,200,known.text);assert.equal(known.body.undo.replayed,true);
 assert.equal((await admin.query('select count(*)::int n from training_load.import_deletion_log where event_id=$1',[unknownAck.eventId])).rows[0].n,1);
 const sessionHash=crypto.createHash('sha256').update(team.coach.cookie.slice('optimove_session='.length)).digest('base64url');
 await admin.query("update public.auth_sessions set expires_at=clock_timestamp()-interval '1 second' where user_id=$1 and token_hash=$2",[team.coach.id,sessionHash]);
 const lost=await undo(staged,team.coach,body);assert.ok([401,403,404].includes(lost.status),lost.text);assert.ok(!lost.body.undo);
 assert.equal(src.calls.length,calls,'Undo, preview, licence and result do not contact provider');
 assert.ok((await admin.query('select first_scoped_write_at from training_load.import_undo_scope_use')).rows[0].first_scoped_write_at);
 assert.equal((await admin.query('select count(*)::int n from training_load.import_undo_scope_witness')).rows[0].n,0);
});
