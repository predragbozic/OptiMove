import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { makeBundle, standardAthletes } from "../_gpexe-fixtures.mjs";
import { bindThroughRoutes } from "./gpexe-fake-source.mjs";
import { activateBinding } from "./mapped-world.mjs";
import { fixtures } from "./permission-roles-world.mjs";
import { enableTeamImportSwitch } from "./team-import-switch.mjs";

const day = "2026-09-14";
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

export async function seedTeam(client, app, source) {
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

export async function seedCandidates(app, source, org, block) {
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

export async function archivedOperations(client, archived, org, [single,batch,track]) {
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
