import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fitnessWorld } from "./support/fitness-world.mjs";

let env, call, team, youth, away, a, b, c, d, foreign, context;
const row = (id, value, revision=0) => ({ id, value, revision });
const batch = (rows, kind="manual") => ({ rows, context, kind, requestId:randomUUID(), date:"2026-12-21" });
async function roster() {
  const response = await call("coach");
  assert.equal(response.status,200,response.text);
  return response.body.rows;
}
before(async () => {
  env = await fitnessWorld();
  ({ call, team, youth, away } = env);
  [a,b,c,d,foreign] = env.ids;
  context = [env.coach,"team",team].join(":");
});
after(async () => { await env?.close(); });

test("coach sees only active team members, admin only the open club, platform selects a team", async () => {
  assert.deepEqual((await roster()).map(p=>p.id).sort(),[a,b,c,d].sort());
  for (const [user,id] of [["coach",youth],["admin",away],["athleteUser",team],["coach",randomUUID()]]) {
    const r = await call(user,id);
    assert.equal(r.status,404,r.text);
    assert.deepEqual(r.body,{error:"notFound"});
  }
  for (const [user,id] of [["admin",youth],["platform",away]]) {
    const r = await call(user,id);
    assert.equal(r.status,200,r.text);
    assert.equal(r.body.rows.length,1);
  }
});

test("batch is atomic, distinguishes zero, and retries do not create another rating", async () => {
  for (const id of [foreign,randomUUID()]) assert.equal((await call("coach",team,batch([row(a,10),row(id,45)]))).status,404);
  for (const v of [101,-1,1.23,null,"80"]) assert.equal((await call("coach",team,batch([row(a,10),row(b,v)]))).status,400);
  assert.equal((await call("coach",team,batch([row(a,10),row(a,20)]))).status,400);
  assert.equal((await call("admin",team,batch([row(a,10)]))).status,404);
  const body = batch([row(a,0),row(b,73.2)]);
  const r = await call("coach",team,body);
  assert.equal(r.status,200,r.text);
  assert.equal((await call("coach",team,body)).body.replayed,true);
  const p = (await roster()).find(p=>p.id===a);
  assert.equal(p.history.length,1);
  assert.equal(p.history[0].level,0);
  assert.equal((await call("admin",youth)).body.rows[0].history.length,0);
  assert.equal((await call("coach",team,batch([row(c,30),row(b,60)]))).status,409);
  assert.equal((await roster()).find(p=>p.id===c).revision,0);
});

test("estimate verified on server, possible minutes never replace an assessment, backdating keeps newest",async () => {
  const value={usual:10,total:10,recent:90,recentMax:90,oldMax:0,seasons:4};
  const body={...batch([row(c,value)],"estimate"),purpose:"general",date:new Date().toISOString().slice(0,10)};
  for (const purpose of ["press","control"]) assert.equal((await call("coach",team,{...body,purpose})).status,400);
  assert.equal((await call("coach",team,{...batch([row(c,30)]),date:"1999-12-21"})).status,400);
  const r=await call("coach",team,body);
  assert.equal(r.status,200,r.text);
  const setMinutes=n=>call("coach",team,{...batch([row(c,n,1)],"recentMax"),date:undefined});
  assert.equal((await setMinutes(50)).status,400);
  assert.equal((await setMinutes(180)).status,200);
  const old = await call("coach",team,{...batch([row(c,5,2)]),date:"2025-03-01"});
  assert.equal(old.status,200,old.text);
  const athlete=(await roster()).find(p=>p.id===c);
  assert.equal(athlete.inputs.recentMax,180);
  assert.deepEqual(athlete.history.map(r=>r.level),[100,5]);
  const older = await call("coach",team,{...body,date:"2025-03-01",requestId:randomUUID(),rows:[row(c,value,3)]});
  assert.equal(older.status,400);
  const unchanged=(await roster()).find(p=>p.id===c);
  assert.equal(unchanged.inputs.recentMax,180);
  assert.equal(unchanged.revision,3);
  assert.deepEqual(unchanged.history,athlete.history);
  assert.equal((await call("coach",team,{...body,requestId:randomUUID(),rows:[row(d,{usual:10})]})).status,400);
});

test("two simultaneous writers cannot overwrite one another",async () => {
  const hits=await Promise.all([71,81].map(n=>call("coach",team,batch([row(d,n)]))));
  assert.deepEqual(hits.map(r=>r.status).sort(),[200,409]);
  assert.equal((await roster()).find(p=>p.id===d).history.length,1);
});

test("club and platform writes stay in the selected team, partial inputs can be saved separately",async()=>{
  const club = (await call("admin",youth)).body;
  const saved = await call("admin",youth,{...batch([row(a,{group:4})],"inputs"),date:undefined,context:club.context});
  assert.equal(saved.status,200,saved.text);
  const person = (await call("admin",youth)).body.rows[0];
  assert.deepEqual(person.inputs,{group:4});
  assert.equal(person.history.length,0);
  const platform = (await call("platform",youth)).body;
  const changed = await call("platform",youth,{...batch([row(a,56,1)]),context:platform.context});
  assert.equal(changed.status,200,changed.text);
  assert.equal((await roster()).find(p=>p.id===a).history[0].level,0);
});

test("mixed group writes are atomic, revision checked and replayable", async () => {
  const matches = { recentGames:10, recentLength:97, recentMax:970 };
  const rows = [row(b,{changes:{...matches,recent:630},manual:0},1), row(d,{changes:matches},1)];
  const body = batch(rows,"entry");
  for (const v of [{changes:{recentGames:10}}, {changes:{recent:971,...matches}}, {changes:{...matches,recentMax:900}},
    {changes:{role:"admin"}}, {changes:{},manual:101}, {changes:{}}, {changes:null}, {changes:matches,level:32}]) {
    assert.equal((await call("coach",team,batch([rows[0],row(d,v,1)],"entry"))).status,400);
  }
  assert.equal((await call("coach",team,batch([rows[0],row(foreign,rows[1].value)],"entry"))).status,404);
  assert.equal((await roster()).find(x=>x.id===b).revision,1);
  assert.equal((await call("coach",team,body)).status,200);
  assert.equal((await call("coach",team,body)).body.replayed,true);
  assert.equal((await call("coach",team,{...body,requestId:randomUUID()})).status,409);
  const after = await roster();
  assert.equal(after.find(x=>x.id===b).history[0].level,0);
  assert.equal(after.find(x=>x.id===d).history.length,1);
  assert.deepEqual(after.find(x=>x.id===d).inputs,matches);
  const patch = {...batch([row(b,{changes:{recentMax:850}},2)],"entry"),date:undefined};
  assert.equal((await call("coach",team,patch)).status,200);
  assert.deepEqual((await roster()).find(x=>x.id===b).inputs,{recentMax:850,recent:630});
});

test("manual rating can include the reviewed partial snapshot",async()=>{
  const old=(await roster()).find(x=>x.id===b);
  const payload=value=>batch([row(b,value,old.revision)],"manualInputs");
  for(const v of [{manual:null,inputs:{}},{manual:80,inputs:{recent:45,recentMax:3}},{manual:45,inputs:{birthDate:"2001-01-01"}}]) {
    assert.equal((await call("coach",team,payload(v))).status,400);
  }
  const body=payload({manual:72.5,inputs:{recent:630}});
  assert.equal((await call("coach",team,body)).status,200);
  assert.equal((await call("coach",team,body)).body.replayed,true);
  const saved=(await roster()).find(x=>x.id===b);
  assert.equal(saved.history[0].level,72.5);
  assert.deepEqual(saved.inputs,{recent:630});
});

test("club and team roster changes update the shared athlete without leaking into fitness inputs",async()=>{
  const [first,second]=[b,c].map(id=>id);
  const players=await roster();
  const p=players.find(x=>x.id===first);
  const q=players.find(x=>x.id===second);
  assert.equal(p.birthDate,"2003-10-19");
  const change=(p,after,extra={})=>({...row(p.id,{changes:{}},p.revision),profile:{birthDate:{before:p.birthDate,after},...extra}});
  const post=rows=>({...batch(rows,"entry"),date:undefined});
  for(const date of ["2023-02-29","9999-12-31","2021-11-31",null,""]) {
    assert.equal((await call("coach",team,post([change(p,date)]))).status,400);
  }
  const stale=change(q,"2000-03-11");stale.profile.birthDate.before=null;
  assert.equal((await call("coach",team,post([change(p,"2000-03-02"),stale]))).status,409);
  assert.equal((await roster()).find(x=>x.id===first).birthDate,p.birthDate);
  const body=post([change(p,"2000-03-02",{fullName:{before:p.fullName,after:"Test Player"}})]);
  assert.equal((await call("coach",team,body)).status,200);
  assert.equal((await call("coach",team,body)).body.replayed,true);
  const read=await call("admin",team);
  const fresh=read.body.rows.find(x=>x.id===first);
  assert.equal(fresh.birthDate,"2000-03-02");assert.equal(fresh.fullName,"Test Player");
  assert.deepEqual(fresh.inputs,p.inputs);assert.deepEqual(fresh.history,p.history);
  const own=post([change(fresh,"2000-04-02")]);own.context=read.body.context;
  assert.equal((await call("admin",team,own)).status,200);
  const outsider=change({...q,id:foreign},"2000-03-01");
  assert.equal((await call("coach",team,post([outsider]))).status,404);
  assert.equal((await call("coach",team,post([change({...q,id:randomUUID()},"2000-03-01")]))).status,404);
  const original=post([change(q,"1999-03-11")]);
  await env.db.query("update public.athletes set birth_date='2001-02-02' where id=$1",[q.id]);
  assert.equal((await call("coach",team,original)).status,409);
});

test("positions follow club and team rights and are atomic with training",async()=>{
  const p=(await roster()).find(x=>x.id===d);
  const {rows:[pos]}=await env.db.query("select id from public.sport_positions where owner_scope='system' and archived_at is null limit 1");
  const body={...batch([{...row(d,{changes:{week:1}},p.revision),profile:{positionId:{before:null,after:pos.id}}}],"entry"),date:undefined};
  const platform=(await call("platform",team)).body.context;
  assert.equal((await call("platform",team,{...body,context:platform})).status,404);
  const written=await call("coach",team,body);
  assert.equal(written.status,200,written.text);
  assert.equal((await call("coach",team,body)).body.replayed,true);
  const fresh=(await roster()).find(x=>x.id===d);
  assert.equal(fresh.positionId,pos.id);assert.equal(fresh.inputs.week,1);
  assert.equal((await call("coach",team,{...body,requestId:randomUUID(),rows:[{...body.rows[0],revision:fresh.revision}]})).status,409);
});

test("preserve a distinct internal ID and reject stale, duplicate or invalid profile data",async()=>{
  const players=await roster();
  const p=players.find(x=>x.id===c), q=players.find(x=>x.id===b);
  const post=(player,profile)=>call("coach",team,{...batch([{...row(player.id,{changes:{}},player.revision),profile}],"entry"),date:undefined});
  const editId=(player,after)=>post(player,{externalId:{before:player.externalId,after}});
  const read=async()=>(await roster()).find(a=>a.id===p.id);
  const before=(await env.db.query("update public.athletes set source_external_id='LINK-001' where id=$1 returning athlete_id",[p.id])).rows[0].athlete_id;
  assert.equal((await editId(p,"BAD-STALE")).status,409);
  const current=await read();
  assert.equal(current.externalId,"LINK-001");
  for (const after of ["a".repeat(101),"A "+"b".repeat(101)])
    assert.equal((await post(current,{fullName:{before:current.fullName,after}})).status,400);
  await env.db.query("update public.athletes set source_external_id='LINK-TAKEN' where id=$1",[q.id]);
  const internal=(await env.db.query("select athlete_id from public.athletes where id=$1",[foreign])).rows[0].athlete_id;
  for (const unavailable of [foreign,internal]){
    const rows=[{...row(q.id,{changes:{week:1}},q.revision)},
      {...row(current.id,{changes:{}},current.revision),profile:{externalId:{before:current.externalId,after:unavailable}}}];
    const denied=await call("coach",team,{...batch(rows,"entry"),date:undefined});
    assert.equal(denied.status,409);assert.equal(denied.body.error,"identifierUnavailable");
    assert.equal((await roster()).find(x=>x.id===q.id).revision,q.revision);
    assert.equal((await read()).externalId,"LINK-001");
  }
  const clash=await editId(current,"LINK-TAKEN");
  assert.equal(clash.status,409);assert.equal(clash.body.error,"identifierUnavailable");
  assert.equal((await editId(current,"LINK-002")).status,200);
  assert.equal((await read()).externalId,"LINK-002");
  const legacy = (athleteId,next=athleteId) => {
    const expectedProfile={fullName:current.fullName,athleteId,imageUrl:current.imageUrl||""};
    return env.http.api(env.cookies.admin,"/api/organization/athletes/"+p.id,{method:"PUT",
      body:{...expectedProfile,athleteId:next,expectedProfile,clubId:env.club,teamId:team}});
  };
  const stale=await legacy("LINK-001");
  assert.equal(stale.status,409);assert.equal(stale.body.error,"PROFILE_CHANGED");
  assert.equal((await read()).externalId,"LINK-002");
  for (const next of [foreign,internal]){
    const denied=await legacy("LINK-002",next);
    assert.equal(denied.status,409);assert.equal(denied.body.error,"identifierUnavailable");
  }
  assert.equal((await legacy("LINK-002")).status,200);
  assert.equal((await env.db.query("select athlete_id from public.athletes where id=$1",[p.id])).rows[0].athlete_id,before);
});

test("old Account tabs, simultaneous changes, deliberate clearing and a second club",async()=>{
  const mine=body=>env.http.api(env.cookies.athleteUser,"/api/athlete-profile",body?{method:"PATCH",body}:{});
  const person=async()=>(await roster()).find(x=>x.id===a);
  const coach=(player,after)=>call("coach",team,{...batch([{...row(a,{changes:{}},player.revision),
    profile:{birthDate:{before:player.birthDate,after}}}],"entry"),date:undefined});
  const before=await person();
  assert.equal((await mine()).body.birthDate,before.birthDate);
  const clear=await mine({expectedBirthDate:before.birthDate,birthDate:""});
  assert.equal(clear.status,200);
  const empty=await person();assert.equal(empty.birthDate,null);
  assert.equal((await coach(empty,"2001-03-11")).status,200);
  for(const body of [{birthDate:"",phone:"991"},{birthDate:"2003-10-19",phone:"991"},
      {expectedBirthDate:"",birthDate:"2003-10-19"},{expectedBirthDate:"2003-10-19",birthDate:""}]){
    const stale=await mine(body);
    assert.equal(stale.status,409);
    assert.equal(stale.body.currentBirthDate,"2001-03-11");
  }
  assert.notEqual((await mine()).body.phone,"991");
  assert.equal((await mine({phone:"999"})).body.birthDate,"2001-03-11");
  const snapshot=await person();
  assert.equal((await mine({expectedBirthDate:snapshot.birthDate,birthDate:"2000-01-03"})).status,200);
  assert.equal((await coach(snapshot,"1999-01-01")).status,409);
  const current=await person();
  assert.equal(current.birthDate,"2000-01-03");
  const race=await Promise.all([coach(current,"1999-01-01"),mine({expectedBirthDate:current.birthDate,birthDate:"2000-06-05"})]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const winner=await person();
  assert.equal(winner.birthDate,race[0].status===200?"1999-01-01":"2000-06-05");
  const {rows:[other]}=await env.db.query("select club_id from public.teams where id=$1",[away]);
  await env.db.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status)
    values ($1,$2,null,'club','active'),($1,$2,$3,'team','active')`,[a,other.club_id,away]);
  const otherRow=(await call("platform",away)).body.rows.find(x=>x.id===a);
  assert.equal(otherRow.birthDate,winner.birthDate);
  assert.deepEqual(otherRow.inputs,{});assert.deepEqual(otherRow.history,[]);
  assert.deepEqual(winner.history,before.history);
  for(const role of ["coach","admin"]) assert.equal((await call(role,away)).status,404);
  assert.equal((await mine({expectedBirthDate:winner.birthDate,birthDate:null})).status,200);
  assert.equal((await mine({birthDate:winner.birthDate})).status,409);
  assert.equal((await person()).birthDate,null);
});

test("ending access blocks retries", async () => {
  const command=batch([row(a,20,(await roster()).find(x=>x.id===a).revision)]);
  assert.equal((await call("coach",team,command)).status,200);
  await env.db.query("update public.user_team_roles set is_active=false where user_id=$1",[env.coach]);
  assert.equal((await call("coach",team,command)).status,404);
});
