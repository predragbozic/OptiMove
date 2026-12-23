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

test("ending access blocks retries", async () => {
  const command=batch([row(a,20,1)]);
  assert.equal((await call("coach",team,command)).status,200);
  await env.db.query("update public.user_team_roles set is_active=false where user_id=$1",[env.coach]);
  assert.equal((await call("coach",team,command)).status,404);
});
