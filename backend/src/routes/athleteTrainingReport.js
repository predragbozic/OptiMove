import { Router } from 'express';
import { pool,query } from '../db.js';
import { pickFallbackWorkspace,resolveActiveWorkspaceReadOnly } from '../workspace.js';
import { athleteTrainingLoadAllowed } from '../athleteTrainingLoadLicence.js';
import { isUuid } from '../dashboardSimple/schema.js';
import { can } from '../permissions.js';
import { dashboardManageOffered, dashboardManageRightsStillHold, lockDashboardActor, lockDashboardManageCeilings, loadDashboardWriteActor } from '../dashboardManageAccess.js';
import { athleteReferenceChoices, athleteTrainingReport, loadAthleteReport, readAthleteReportAssignments } from '../athleteTrainingReport.js';

const router = Router();
const failure = (status,message) => Object.assign(new Error(message),{status});
const notFound = () => failure(404,'Report not found.');
const badRequest = () => failure(400,'Invalid report request.');
const wrap = handler => async (req,res,next) => {
  res.set('Cache-Control','no-store');
  try { await handler(req,res); }
  catch (error) {
    if (error.status===400||error.status===404) res.status(error.status).json({error:error.message});
    else next(error);
  }
};

async function transaction(work) {
  const client=await pool.connect();
  try {
    await client.query('begin');
    const result=await work(client.query.bind(client));
    await client.query('commit');
    return result;
  } catch(error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

async function staffTeams(run, actor, workspace) {
  if (!['club','team'].includes(workspace?.type) || !dashboardManageOffered(actor,workspace)) throw notFound();
  const {rows}=await run(`select t.id,t.name,t.club_id from public.teams t join public.clubs c on c.id=t.club_id
    where coalesce(t.is_active,true) and coalesce(c.is_active,true)
      and not public.permission_club_module_closed(c.id,'training_load')
      and case when $1='team' then t.id=$2 else c.id=$2 end order by t.name,t.id`,[workspace.type,workspace.scopeId]);
  return rows.filter(team=>dashboardManageOffered(actor,{type:'team',scopeId:team.id})
    && can(actor.authz,'athletes.view',{type:'team',id:team.id}));
}

function mayUseClubReferences(actor,team) {
  return can(actor.authz,'variables.view',{type:'club',id:team.club_id})
    && can(actor.authz,'variables.view',{type:'team',id:team.id});
}

async function roster(run, teamId) {
  const {rows}=await run(`select a.id,coalesce(nullif(a.display_name,''),a.full_name) as name from public.athletes a
    where coalesce(a.is_active,true) and exists (select 1 from public.athlete_memberships m
      where m.athlete_id=a.id and m.team_id=$1 and m.membership_type='team' and m.status='active'
        and m.starts_at<=now() and (m.ends_at is null or m.ends_at>now()))
    order by name,a.id`,[teamId]);
  return rows;
}

async function ownId(req,run) {
  const {workspace,availableWorkspaces}=await resolveActiveWorkspaceReadOnly(req.user.id,req.authz,run);
  const athleteId=(workspace??pickFallbackWorkspace(availableWorkspaces))?.type==='athlete'?req.authz.athleteId:null;
  return athleteId&&await athleteTrainingLoadAllowed(athleteId,run)?athleteId:null;
}

router.get('/self',wrap(async (req,res)=>{
  const athleteId=await ownId(req,query);
  const assigned=athleteId?await readAthleteReportAssignments(query,athleteId):[];
  res.json({reports:assigned.map(({id,teamName,direct})=>({id,teamName,direct,name:athleteTrainingReport.name}))});
}));

function safeDay(value) {
  return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))
    &&new Date(value).toISOString().slice(0,10)===value;
}

router.get('/self/:id',wrap(async (req,res)=>{
  const {day,today,activityId}=req.query;
  if(!isUuid(req.params.id)||!safeDay(day)||!safeDay(today)||day>today
    || Math.abs(Date.parse(today)-Date.now())>2*86400000
    || Date.parse(today)-Date.parse(day)>180*86400000 || (activityId!==undefined&&!isUuid(activityId))) throw badRequest();
  const report=await transaction(async run=>{
    await run('set transaction isolation level repeatable read read only');
    const athleteId=await ownId(req,run);
    if(!athleteId)throw notFound();
    const assigned=(await readAthleteReportAssignments(run,athleteId)).find(item=>item.id===req.params.id);
    if(!assigned)throw notFound();
    return loadAthleteReport(run,assigned,athleteId,day,today,activityId);
  });
  if(!report)throw notFound();
  res.json(report);
}));

router.get('/assignments',wrap(async(req,res)=>{
  const {workspace}=await resolveActiveWorkspaceReadOnly(req.user.id,req.authz);
  const teams=await staffTeams(query,req,workspace);
  const teamId=req.query.teamId??teams[0]?.id;
  if(!teamId){res.json({template:athleteTrainingReport,teams});return;}
  const team=teams.find(item=>item.id===teamId);
  if(!team)throw notFound();
  const showClubReferences=mayUseClubReferences(req,team);
  const [athletes,references,assignments]=await Promise.all([
    roster(query,teamId),
    athleteReferenceChoices(query,teamId,showClubReferences),
    query(`select athlete_id as "athleteId",system_reference_id as "systemReferenceId",
      club_reference_version_id as "clubReferenceVersionId",include_team_average as "includeTeamAverage",excluded
      from training_load.athlete_report_assignments where team_id=$1`,[teamId]),
  ]);
  const ids=new Set(athletes.map(athlete=>athlete.id));
  res.json({template:athleteTrainingReport,teams,teamId,athletes,references,
    assignments:assignments.rows.filter(item=>item.athleteId===null||ids.has(item.athleteId))
      .map(item=>showClubReferences?item:{...item,clubReferenceVersionId:null})});
}));

router.put('/assignments',wrap(async(req,res)=>{
  const {teamId,athleteIds,action,reference,includeTeamAverage=false}=req.body??{};
  if(!isUuid(teamId)||!['assign','remove','exclude','restore'].includes(action)
    || (athleteIds!==undefined&&(!Array.isArray(athleteIds)||!athleteIds.length||athleteIds.length>200
      || !athleteIds.every(isUuid)||new Set(athleteIds).size!==athleteIds.length))
    || (['exclude','restore'].includes(action)&&!athleteIds)
    || typeof includeTeamAverage!=='boolean' || (includeTeamAverage&&action!=='assign')
    || (action==='assign'&&(!isUuid(reference?.id)||!['club','system'].includes(reference.kind))))throw badRequest();
  const {workspace}=await resolveActiveWorkspaceReadOnly(req.user.id,req.authz);
  if(!(await staffTeams(query,req,workspace)).some(team=>team.id===teamId))throw notFound();
  await transaction(async run=>{
    const scopes=await lockDashboardManageCeilings(run,[{type:workspace.type,id:workspace.scopeId},{type:'team',id:teamId}]);
    await lockDashboardActor(run,req);
    const actor=await loadDashboardWriteActor(run,req);
    const current=actor&&await resolveActiveWorkspaceReadOnly(actor.user.id,actor.authz,run);
    if(!current?.workspace||current.workspace.type!==workspace.type||current.workspace.scopeId!==workspace.scopeId
      || !(await dashboardManageRightsStillHold(run,actor,scopes)))throw notFound();
    const team=(await staffTeams(run,actor,current.workspace)).find(item=>item.id===teamId);
    if(!team)throw notFound();
    if(includeTeamAverage&&!['load.view.team','load.view.athlete'].every(word=>can(actor.authz,word,{type:'team',id:teamId})))throw notFound();
    if(athleteIds) {
      const valid=new Set((await roster(run,teamId)).map(athlete=>athlete.id));
      if(athleteIds.some(id=>!valid.has(id)))throw notFound();
    }
    if(action==='assign'&&!(await athleteReferenceChoices(run,teamId,mayUseClubReferences(actor,team))).some(option=>option.id===reference.id&&option.kind===reference.kind))throw notFound();
    const ids=athleteIds??[null];
    if(action==='remove'||action==='restore'){
      for(const id of ids)await run(`delete from training_load.athlete_report_assignments
        where team_id=$1 and athlete_id is not distinct from $2::uuid and ($3='remove' or excluded)`,[teamId,id,action]);
      return;
    }
    await run(`insert into training_load.athlete_report_assignments
      (team_id,athlete_id,system_reference_id,club_reference_version_id,excluded,updated_by,include_team_average)
      select $1,athlete_id,$3,$4,$5,$6,$7 from unnest($2::uuid[]) athlete_id
      on conflict (team_id,athlete_id,report_key) do update set
      system_reference_id=excluded.system_reference_id,club_reference_version_id=excluded.club_reference_version_id,
      excluded=excluded.excluded,include_team_average=excluded.include_team_average,updated_by=excluded.updated_by,updated_at=clock_timestamp()`,
    [teamId,ids,action==='assign'&&reference.kind==='system'?reference.id:null,
      action==='assign'&&reference.kind==='club'?reference.id:null,action==='exclude',actor.user.id,includeTeamAverage]);
  });
  res.json({ok:true});
}));

export default router;
