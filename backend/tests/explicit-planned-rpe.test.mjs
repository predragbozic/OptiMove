import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createPagesDatabase } from "./support/dashboard-pages-db.mjs";
import { fixtures, startServer } from "./support/permission-roles-world.mjs";
import { changeProgramRpeGrant } from "./support/program-rpe-grants.mjs";

let project, db, http, coachId, coach, player, other, otherId, athleteId, club, today, tomorrow, id, sessionId, logical;
const planPath = plan => "/api/builder/plans/" + plan;
const load = "/api/training-load";
const planned = sid => load + "/sessions/" + sid;
const send = async (who, path, method = "GET", body, status = 200) => {
  const res = await http.api(who, path, { method, body });
  assert.equal(res.status, status, path + " " + res.text.slice(0, 300));
  return res.body;
};
const edit = () => send(coach, planPath(id) + "/edit", "POST", {});
const submit = draft => send(coach, planPath(draft) + "/submit", "POST", {});
const request = (sid, on = true) => send(coach, "/api/builder/sessions/" + sid, "PATCH", { rpeEnabled: on });
const notices = async (who = player) => (await send(who, "/api/notifications")).notifications.filter(n => n.metadata?.explicitRequest);
const home = async () => (await send(player, load + "/athlete/today")).sessions;
const session = draft => draft.blocks.flatMap(b => b.sessions).find(s => s.name === "Field");
const readLive = async () => (await db.query("select ps.id from plans.plan_sessions ps join plans.plan_days d on d.id=ps.plan_day_id where d.plan_id=$1 and ps.logical_session_id=$2", [id, logical])).rows[0].id;

before(async () => {
  project = await createPagesDatabase({ through: "999999999999", label: "direct_rpe" });
  db = project.client;
  const f = fixtures(db);
  club = await f.club();
  coachId = await f.user("Test coach");
  await f.grantClub(coachId, club);
  await db.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)", [coachId, club]);
  const people = [];
  for (const name of ["One", "Two"]) {
    const uid = await f.user(name);
    await f.makeAthlete(uid);
    await db.query("insert into public.user_workspace_preferences(user_id,workspace_type) values($1,'athlete')",[uid]);
    const { rows: [a] } = await db.query("update public.athletes set device_timezone='UTC' where user_id=$1 returning id", [uid]);
    await db.query("insert into public.athlete_memberships(athlete_id,club_id,membership_type,status) values($1,$2,'club','active')", [a.id, club]);
    people.push({ uid, athlete: a.id });
  }
  athleteId = people[0].athlete;
  otherId = people[1].athlete;
  ({ today, tomorrow } = (await db.query("select (now() at time zone 'UTC')::date::text as today, ((now() at time zone 'UTC')::date+1)::text as tomorrow")).rows[0]);
  id = (await db.query("insert into plans.plans(plan_type,created_by_user_id,athlete_id,name,status,source_type,visibility,week_start) values ('weekly',$1,$2,'Field week','active','builder','private',date_trunc('week',$3::date)::date) returning id", [coachId, athleteId, today])).rows[0].id;
  await db.query("insert into training_load.plan_workspace_ownership(plan_id,owner_scope,owner_club_id) values($1,'club',$2)", [id, club]);
  const day = (await db.query("insert into plans.plan_days(plan_id,date,day_order,block_index) values($1,$2,extract(isodow from $2::date),extract(isodow from $2::date)) returning id", [id, today])).rows[0].id;
  const rows = (await db.query("insert into plans.plan_sessions(plan_day_id,name,bta,am_pm,session_order,rpe_enabled,training_load_enabled) values($1,'Field','T','AM',1,true,true),($1,'Recovery','T','PM',2,true,true) returning id,logical_session_id", [day])).rows;
  logical = rows[0].logical_session_id;
  sessionId = rows[0].id;
  http = await startServer(project.url);
  coach = await http.cookieFor(coachId);
  player = await http.cookieFor(people[0].uid);
  other = await http.cookieFor(people[1].uid);
});
after(async () => {
  await http?.stop();
  await project?.drop();
});

async function eventRequest(title, athletes = [athleteId]) {
  const f = fixtures(db);
  const admin = await f.user("Test calendar settings");
  await f.grantPlatform(admin);
  await f.grantClub(admin, club);
  await db.query("insert into public.user_workspace_preferences(user_id,workspace_type,scope_id) values($1,'club',$2)",[admin,club]);
  await send(await http.cookieFor(admin),"/api/calendar/settings/questions","PUT",{requestKey:crypto.randomUUID(),enabled:true,reason:"Testing event and plan requests"});
  await db.query("select calendar.seed_club_event_types($1)", [club]);
  const { rows:[type] } = await db.query("select id from calendar.event_types where owner_scope='club' and owner_club_id=$1 and kind='training' and archived_at is null order by sort_order limit 1", [club]);
  const { event } = await send(coach,"/api/calendar/events","POST",{
    requestKey:crypto.randomUUID(),eventTypeId:type.id,title,day:today,timezone:"UTC",
    targets: athletes.map(id => ({kind:"athlete", id})),
    questions:[{kind:"rpe",window:{kind:"custom",date:today,from:"00:00",to:"23:59"}}],
  },201);
  const question = (await send(player,"/api/calendar/questions/mine")).questions.find(q => q.eventId === event.id);
  assert.ok(question?.form?.externalAssignmentId);
  return { event, question, assignment:question.form.externalAssignmentId };
}

test("Explicit Builder request with automation off: live only after Apply, same Home, bell, Schedule and rating", async () => {
  assert.equal((await home()).length, 0);
  const draft = await edit();
  const row = session(draft);
  assert.equal(row.rpeEnabled, true);
  assert.equal(row.rpeRequested, false);
  const changed = await request(row.id);
  assert.equal(session(changed).rpeRequested, true);
  assert.equal((await home()).length, 0);
  assert.equal((await notices()).length, 0);
  await changeProgramRpeGrant(db, "team_coach", false);
  await changeProgramRpeGrant(db, "club_admin", false);
  try {
    const forbidden = await http.api(coach, planPath(draft.plan.id) + "/submit", {method:"POST",body:{}});
    assert.ok([403,404].includes(forbidden.status), forbidden.text.slice(0,200));
    assert.equal((await notices()).length, 0);
  } finally {
    await changeProgramRpeGrant(db, "club_admin", true);
    await changeProgramRpeGrant(db, "team_coach", true);
  }
  await submit(draft.plan.id);
  sessionId = await readLive();
  assert.deepEqual((await home()).map(s => [s.sessionId, s.rated]), [[sessionId,false]]);
  // An invitation published in advance must still surface in the first inbox page.
  await db.query(`insert into public.app_notifications(recipient_user_id, type, title, body, entity_type, entity_id)
    select a.user_id,'weekly_plan_assigned','Other notice','Older plan','plan',$2::uuid
      from public.athletes a cross join generate_series(1,31) where a.id=$1`,[athleteId,id]);
  const bell = await notices();
  await db.query("delete from public.app_notifications where type='weekly_plan_assigned' and entity_id=$1 and title='Other notice'",[id]);
  assert.equal(bell.length, 1);
  assert.equal(bell[0].entity_id, logical);
  assert.equal(bell[0].metadata.sessionDate, today);
  assert.equal((await notices(other)).length, 0);
  const weekly = async who => (await send(who, load + "/weekly?weekStart=" + today)).days.flatMap(day => day.sessions);
  const mine = await weekly(player);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].actionable, true);
  assert.equal(mine[0].rpeExplicit, true);
  assert.equal((await home())[0].logicalSessionId, logical);
  assert.equal(mine[0].workspacePlannedRpeEnabled, false);
  assert.deepEqual((await weekly(coach)).filter(s => s.actionable).map(s => s.sessionId), [sessionId]);
  const again = await edit();
  assert.equal(session(again).rpeRequested, true);
  await submit(again.plan.id);
  sessionId = await readLive();
  assert.deepEqual((await notices()).map(n => n.id), [bell[0].id]);
  const rating = {rpe:7,durationMinutes:45};
  await send(other, planned(sessionId) + "/rpe", "POST", rating, 404);
  await send(player, planned(sessionId) + "/rpe", "POST", rating, 201);
  assert.equal((await notices()).length, 0);
  assert.equal((await home())[0].rated, true);
  await send(coach, planned(sessionId) + "/rpe-enabled", "PATCH", {rpeEnabled:false,confirmDisableWithResults:true});
  assert.equal((await home())[0].rated, true);
  assert.equal((await db.query("select count(*)::int as n from training_load.planned_rpe_workspace_settings where enabled")).rows[0].n,0);
});

test("A future request cannot be read or answered early. Track off cancels it.", async () => {
  const future = (await db.query("select id from plans.plan_days where plan_id=$1 and date=$2", [id,tomorrow])).rows[0]?.id
    ?? (await db.query("insert into plans.plan_days(plan_id,date,day_order,block_index) values($1,$2,8,8) returning id",[id,tomorrow])).rows[0].id;
  const sid = (await db.query("insert into plans.plan_sessions(plan_day_id,name,bta,rpe_enabled,training_load_enabled) values($1,'Future','T',false,true) returning id",[future])).rows[0].id;
  await send(coach, planned(sid)+"/rpe-enabled", "PATCH", {rpeEnabled:true});
  assert.equal((await notices()).some(n => n.metadata.sessionDate === tomorrow),false);
  await send(player,"/api/notifications/read-all","POST",{});
  assert.equal((await db.query("select read_at from public.app_notifications where metadata->>'sessionDate'=$1",[tomorrow])).rows[0]?.read_at,null);
  await send(player,planned(sid)+"/rpe","POST",{rpe:4,durationMinutes:40},400);
  await send(coach,planned(sid)+"/training-load-enabled","PATCH",{trainingLoadEnabled:false});
  assert.equal((await db.query("select rpe_explicit from plans.plan_sessions where id=$1",[sid])).rows[0].rpe_explicit,false);
});

test("First publish, then withdraw an unrated request without turning on automation", async () => {
  const { rows: [athlete] } = await db.query(
    "select athlete_id, date_trunc('week',$2::date)::date::text as monday from public.athletes where id=$1", [otherId, today]);
  const { plan } = await send(coach, "/api/builder/plans", "POST",
    { planType:"weekly", weekStart:athlete.monday, athleteIds:[athlete.athlete_id], name:"New training week" }, 201);
  const { rows: [day] } = await db.query("select id from plans.plan_days where plan_id=$1 and date=$2", [plan.id, today]);
  await send(coach, "/api/builder/blocks/" + day.id + "/sessions", "POST", { name:"Field", bta:"T" }, 201);
  const { rows: [training] } = await db.query("select id from plans.plan_sessions where plan_day_id=$1", [day.id]);
  await send(coach, "/api/builder/sessions/" + training.id + "/nodes", "POST", { nodeType:"section", name:"Warm-up" }, 201);
  await send(coach, "/api/builder/sessions/" + training.id, "PATCH", { trackingEnabled:true });
  const changed = await request(training.id);
  assert.equal(session(changed).rpeRequested, true);
  assert.deepEqual(await notices(other), []);
  await submit(plan.id);
  assert.equal((await notices(other)).length,1);
  assert.equal((await send(other, load + "/athlete/today")).sessions[0].sessionId, training.id);
  await send(coach, planned(training.id)+"/rpe-enabled", "PATCH", { rpeEnabled:false });
  assert.deepEqual(await notices(other), []);
  assert.deepEqual((await send(other,load+"/athlete/today")).sessions, []);
});

test("An event and a weekly session with identical names and dates have separate RPE targets", async () => {
  const draft = await edit();
  const recovery = draft.blocks.flatMap(b=>b.sessions).find(s=>s.name==="Recovery");
  await request(recovery.id);
  await submit(draft.plan.id);
  const weekly = (await home()).find(s=>s.sessionName==="Recovery" && !s.rated);
  assert.ok(weekly?.logicalSessionId);
  const {event,question,assignment} = await eventRequest("Recovery");
  const external = "/api/training-load/external-assignments/" + assignment + "/rpe";
  const pending = (await home()).filter(s=>!s.rated);
  assert.ok(pending.some(s=>s.source==="scheduled_external" && s.externalAssignmentId===assignment && !s.sessionId));
  assert.ok(pending.some(s=>s.source==="planned" && s.sessionId===weekly.sessionId && !s.externalAssignmentId));
  await send(player, planned(assignment)+"/rpe","POST",{rpe:8,durationMinutes:38},404);
  const bell = async () => send(player, "/api/notifications");
  const before = await bell();
  assert.ok(before.notifications.some(n => n.metadata?.questionId === question.questionId));
  await send(player, external,"POST",{rpe:3,durationMinutes:15},201);
  const after = await bell();
  assert.equal(after.unreadCount, before.unreadCount - 1);
  assert.ok(!after.notifications.some(n => n.metadata?.questionId === question.questionId));
  assert.deepEqual((await home()).filter(s=>!s.rated).map(s=>s.sessionId),[weekly.sessionId]);
  assert.ok((await notices()).some(n=>n.entity_id===weekly.logicalSessionId));
  const refused=await send(coach,"/api/calendar/events/"+event.id+"/sessions","POST",{
    requestKey:crypto.randomUUID(),expectedRevision:1,logicalSessionIds:[weekly.logicalSessionId],
  },409);
  assert.equal(refused.error,"rpe_already_answered");
  await send(player,planned(weekly.sessionId)+"/rpe","POST",{rpe:8,durationMinutes:38},201);
  const {rows} = await db.query("select logical_session_id,external_assignment_id,rpe from training_load.session_feedback where athlete_id=$1 and (external_assignment_id=$2 or logical_session_id=$3) order by rpe",[athleteId,assignment,weekly.logicalSessionId]);
  assert.deepEqual(rows,[
    {logical_session_id:null,external_assignment_id:assignment,rpe:3},
    {logical_session_id:weekly.logicalSessionId,external_assignment_id:null,rpe:8},
  ]);
  assert.ok(!(await send(player,"/api/calendar/questions/mine")).questions.some(q=>q.questionId===question.questionId));
});

test("Linking an unanswered event leaves just its weekly RPE request and bell entry", async () => {
  const {rows:[extra]}=await db.query(
    "insert into plans.plan_sessions(plan_day_id,name,bta,session_order,training_load_enabled,rpe_enabled) select id,'Gym','T',3,true,true from plans.plan_days where plan_id=$1 and date=$2 returning id, logical_session_id",[id,today]);
  await send(coach,planned(extra.id)+"/rpe-enabled","PATCH",{rpeEnabled:true});
  const {event,question,assignment} = await eventRequest("Gym");
  const both = async () => (await send(player, "/api/notifications")).notifications.filter(n=>
    n.metadata?.questionId===question.questionId || n.entity_id===extra.logical_session_id);
  assert.equal((await both()).length,2);
  await send(coach,"/api/calendar/events/"+event.id+"/sessions","POST",{
    requestKey:crypto.randomUUID(),expectedRevision:1,logicalSessionIds:[extra.logical_session_id],alignSessions:false,
  });
  assert.deepEqual((await both()).map(n=>n.entity_id),[extra.logical_session_id]);
  const sessions = await home();
  assert.ok(sessions.some(s=>s.sessionId===extra.id && !s.rated));
  assert.ok(!sessions.some(s=>s.externalAssignmentId===assignment));
  assert.ok(!(await send(player,"/api/calendar/questions/mine")).questions.some(q=>q.questionId===question.questionId));
  const closed=await http.api(player,"/api/training-load/external-assignments/"+assignment+"/rpe",{method:"POST",body:{rpe:1,durationMinutes:15}});
  assert.ok([400,404,409].includes(closed.status),closed.text);
  await send(player,planned(extra.id)+"/rpe","POST",{rpe:7,durationMinutes:63},201);
  assert.deepEqual(await both(),[]);
});

test("A group event keeps the other athlete's prompt until that athlete answers or leaves", async () => {
  const { question, assignment } = await eventRequest("Group run", [athleteId, otherId]);
  const invited = async who => (await send(who, "/api/notifications")).notifications
    .some(n => n.metadata?.questionId === question.questionId);
  assert.ok(await invited(player));
  assert.ok(await invited(other));
  await send(player, load + "/external-assignments/" + assignment + "/rpe", "POST", { rpe: 6, durationMinutes: 25 }, 201);
  assert.equal(await invited(player), false);
  assert.ok(await invited(other));
  await db.query("update public.athlete_memberships set status='archived', archived_at=now() where athlete_id=$1 and club_id=$2", [otherId, club]);
  assert.equal(await invited(other), false);
});
