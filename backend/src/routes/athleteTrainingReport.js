import { Router } from 'express';
import { pool,query } from '../db.js';
import { pickFallbackWorkspace,resolveActiveWorkspaceReadOnly } from '../workspace.js';
import { athleteTrainingLoadAllowed } from '../athleteTrainingLoadLicence.js';
import { isUuid } from '../dashboardSimple/schema.js';
import { can } from '../permissions.js';
import { isPlatformAdministrator } from '../authz.js';
import { dashboardManageOffered, dashboardManageRightsStillHold, lockDashboardActor, lockDashboardManageCeilings, loadDashboardWriteActor } from '../dashboardManageAccess.js';
import { validAthleteWidgets,applyAthleteWidgets } from '../athleteReportWidgets.js';
import { systemPreviewTargets,athleteReferenceChoices, athleteTrainingReport, athleteReportSystemMetricColumns, loadAthleteReport, readAthleteReportAssignments, athleteGpsWeek } from '../athleteTrainingReport.js';

const router = Router();
const failure = (status,message) => Object.assign(new Error(message),{status});
const notFound = () => failure(404,'Report not found.');
const badRequest = () => failure(400,'Invalid report request.');
const wrap = handler => async (req,res,next) => {
  res.set('Cache-Control','no-store');
  try { await handler(req,res); }
  catch (error) {
    if ([400,404,409].includes(error.status)) res.status(error.status).json({error:error.message});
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

async function systemTemplate(run) {
  const {rows:[template]}=await run(`select draft_reference_id as "draftReferenceId",
    published_reference_id as "publishedReferenceId",draft_hidden_metric_ids as "draftHiddenMetricIds",
    published_hidden_metric_ids as "publishedHiddenMetricIds",draft_widgets as "draftWidgets",published_widgets as "publishedWidgets",revision
    from training_load.athlete_report_system_template where singleton`);
  return template??{draftReferenceId:null,publishedReferenceId:null,draftHiddenMetricIds:[],publishedHiddenMetricIds:[],revision:0};
}

async function requirePlatformWorkspace(actor,run) {
  if(!actor||!isPlatformAdministrator(actor.authz))throw notFound();
  const {workspace}=await resolveActiveWorkspaceReadOnly(actor.user.id,actor.authz,run);
  if(workspace?.type!=='platform'||workspace.view)throw notFound();
}

router.get('/system-template',wrap(async(req,res)=>{
  await requirePlatformWorkspace(req,query);
  const [settings,references,metricColumns]=await Promise.all([systemTemplate(query),athleteReferenceChoices(query,null,false),
    athleteReportSystemMetricColumns(query)]);
  const targets=await systemPreviewTargets(query,references,metricColumns);
  res.json({template:athleteTrainingReport,settings,references,metricColumns,targets});
}));

router.put('/system-template',wrap(async(req,res)=>{
  const {referenceId,revision,action,hiddenMetricIds,widgets}=req.body??{};
  if(!isUuid(referenceId)||!Number.isInteger(revision)||revision<0||!['save','publish'].includes(action)
    ||(hiddenMetricIds!==undefined&&(!Array.isArray(hiddenMetricIds)||hiddenMetricIds.length>512
      ||!hiddenMetricIds.every(isUuid)||new Set(hiddenMetricIds.map(id=>id.toLowerCase())).size!==hiddenMetricIds.length)))throw badRequest();
  const normalizedHidden=hiddenMetricIds?.map(id=>id.toLowerCase())??null;
  await requirePlatformWorkspace(req,query);
  const settings=await transaction(async run=>{
    await lockDashboardActor(run,req);
    const actor=await loadDashboardWriteActor(run,req);
    await requirePlatformWorkspace(actor,run);
    if(!(await athleteReferenceChoices(run,null,false)).some(item=>item.id===referenceId&&item.kind==='system'))throw notFound();
    const existing=await systemTemplate(run);
    const publish=action==='publish';
    if(existing.revision!==revision)throw failure(409,'Template changed. Refresh and try again.');
    const catalog=await athleteReportSystemMetricColumns(run);
    if(widgets!==undefined&&!validAthleteWidgets(widgets,catalog,{publish}))throw badRequest();
    if(existing.draftWidgets!=null&&widgets===undefined)throw failure(409,'Reload the widget editor.');
    if(normalizedHidden){
      const allowed=new Set([...existing.draftHiddenMetricIds,...existing.publishedHiddenMetricIds,
        ...catalog.map(column=>column.metricId)]);
      if(normalizedHidden.some(id=>!allowed.has(id)))throw badRequest();
    }
    const layout=widgets===undefined?null:JSON.stringify(widgets);
    const saved=revision===0
      ? await run(`insert into training_load.athlete_report_system_template
          (draft_reference_id,published_reference_id,updated_by,draft_hidden_metric_ids,published_hidden_metric_ids,draft_widgets,published_widgets)
          values($1::uuid,case when $2::boolean then $1::uuid else null end,$3,coalesce($4::uuid[],'{}'),
           case when $2::boolean then coalesce($4::uuid[],'{}') else '{}' end,$5::jsonb,case when $2::boolean then $5::jsonb end)
          on conflict (singleton) do nothing`,[referenceId,publish,actor.user.id,normalizedHidden,layout])
      : await run(`update training_load.athlete_report_system_template set draft_reference_id=$1,
          published_reference_id=case when $2::boolean then $1::uuid else published_reference_id end,
          draft_hidden_metric_ids=coalesce($5::uuid[],draft_hidden_metric_ids),
          published_hidden_metric_ids=case when $2::boolean then coalesce($5::uuid[],draft_hidden_metric_ids) else published_hidden_metric_ids end,
          draft_widgets=$6::jsonb,published_widgets=case when $2::boolean then $6::jsonb else published_widgets end,
          revision=revision+1,updated_by=$3,updated_at=clock_timestamp() where singleton and revision=$4`,
        [referenceId,publish,actor.user.id,revision,normalizedHidden,layout]);
    if(!saved.rowCount)throw failure(409,'Template changed. Refresh and try again.');
    return systemTemplate(run);
  });
  res.json({settings});
}));

// Personal drafts share the system editor's safe catalog. Draft IDs never resolve
// as staff dashboards or as the singleton read by club / athlete assignments.
router.get('/system-drafts',wrap(async(req,res)=>{
  await requirePlatformWorkspace(req,query);
  const {rows}=await query('select id,name,description,updated_at from training_load.athlete_dashboard_drafts where owner_id=$1 order by updated_at desc,id',[req.user.id]);
  res.json({drafts:rows});
}));

const draftColumns='id,name,description,reference_id as "draftReferenceId",widgets as "draftWidgets",revision';
router.get('/system-drafts/:id',wrap(async(req,res)=>{
  await requirePlatformWorkspace(req,query);
  if(!isUuid(req.params.id))throw notFound();
  const {rows:[settings]}=await query('select '+draftColumns+' from training_load.athlete_dashboard_drafts where id=$1 and owner_id=$2',
    [req.params.id,req.user.id]);
  if(!settings)throw notFound();
  const [references,metricColumns]=await Promise.all([athleteReferenceChoices(query,null,false),athleteReportSystemMetricColumns(query)]);
  const targets=await systemPreviewTargets(query,references,metricColumns);
  res.json({settings,references,metricColumns,targets});
}));

function savePersonalDraft(create) {
  return wrap(async(req,res)=>{
    await requirePlatformWorkspace(req,query);
    const id=create?null:req.params.id;
    if(!create&&!isUuid(id))throw notFound();
    const body=req.body??{};
    const {name,description,referenceId,revision,widgets}=body;
    const validText=(s,max)=>typeof s==='string'&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s);
    if(Object.keys(body).some(key=>!['name','description','referenceId','revision','widgets'].includes(key))
      ||!validText(name,200)||!name.trim()||!validText(description,2000)||!isUuid(referenceId)
      ||!Number.isInteger(revision)||(create?revision!==0:revision<1))throw badRequest();
    try {
      const settings=await transaction(async run=>{
        await lockDashboardActor(run,req);
        const actor=await loadDashboardWriteActor(run,req);
        await requirePlatformWorkspace(actor,run);
        const owner=actor.user.id;
        if(!create){
          const {rows:[existing]}=await run('select revision from training_load.athlete_dashboard_drafts where id=$1 and owner_id=$2 for update',[id,owner]);
          if(!existing)throw notFound();
          if(existing.revision!==revision)throw failure(409,'draft_changed');
        }
        if(!(await athleteReferenceChoices(run,null,false)).some(item=>item.kind==='system'&&item.id===referenceId))throw notFound();
        if(!validAthleteWidgets(widgets,await athleteReportSystemMetricColumns(run)))throw badRequest();
        const args=[owner,name.trim(),description.trim(),referenceId,JSON.stringify(widgets)];
        const {rows:[saved]}=create
          ?await run('insert into training_load.athlete_dashboard_drafts (owner_id,name,description,reference_id,widgets) values($1,$2,$3,$4,$5::jsonb) returning '+draftColumns,args)
          :await run('update training_load.athlete_dashboard_drafts set name=$2,description=$3,reference_id=$4,widgets=$5::jsonb,revision=revision+1,updated_at=clock_timestamp() where owner_id=$1 and id=$6 and revision=$7 returning '+draftColumns,[...args,id,revision]);
        if(!saved)throw failure(409,'draft_changed');
        return saved;
      });
      res.status(create?201:200).json({settings});
    } catch(error) {
      if(error.code==='23505'&&error.constraint==='athlete_dashboard_draft_owner_name')throw failure(409,'draft_name_taken');
      throw error;
    }
  });
}
router.post('/system-drafts',savePersonalDraft(true));
router.put('/system-drafts/:id',savePersonalDraft(false));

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

function reportPeriod({day,today,activityId}) {
  if(!safeDay(day)||!safeDay(today)||day>today
    || Math.abs(Date.parse(today)-Date.now())>2*86400000
    || Date.parse(today)-Date.parse(day)>180*86400000 || (activityId!==undefined&&!isUuid(activityId))) throw badRequest();
  return {day,today,activityId};
}

router.get('/self/gps',wrap(async (req,res)=>{
  const {from,to,today}=req.query;
  reportPeriod({day:today,today});
  if(!safeDay(from)||!safeDay(to)||from>to||Date.parse(to)-Date.parse(from)>6*86400000)throw badRequest();
  const activities=await transaction(async run=>{
    await run('set transaction isolation level repeatable read read only');
    const athleteId=await ownId(req,run);
    return athleteId?athleteGpsWeek(run,athleteId,{from,to,today}):[];
  });
  res.json({activities});
}));

router.get('/self/:id',wrap(async (req,res)=>{
  const {day,today,activityId}=reportPeriod(req.query);
  if(!isUuid(req.params.id))throw badRequest();
  const report=await transaction(async run=>{
    await run('set transaction isolation level repeatable read read only');
    const athleteId=await ownId(req,run);
    if(!athleteId)throw notFound();
    const assigned=(await readAthleteReportAssignments(run,athleteId)).find(item=>item.id===req.params.id);
    if(!assigned)throw notFound();
    const {publishedWidgets,publishedHiddenMetricIds}=await systemTemplate(run);
    return applyAthleteWidgets(await loadAthleteReport(run,{...assigned,widgets:publishedWidgets,withWidgets:!!publishedWidgets,hiddenMetricIds:publishedHiddenMetricIds},
      athleteId,day,today,activityId,{followDay:true}),publishedWidgets);
  });
  if(!report)throw notFound();
  res.json(report);
}));

router.get('/club-preview',wrap(async(req,res)=>{
  const {day,today,activityId}=reportPeriod(req.query);
  const {teamId,athleteId,referenceId,referenceKind}=req.query;
  if(![teamId,athleteId,referenceId].every(isUuid)||!['system','club'].includes(referenceKind))throw badRequest();
  const report=await transaction(async run=>{
    await run('set transaction isolation level repeatable read read only');
    const {workspace}=await resolveActiveWorkspaceReadOnly(req.user.id,req.authz,run);
    const team=(await staffTeams(run,req,workspace)).find(item=>item.id===teamId);
    if(!team||!can(req.authz,'load.view.athlete',{type:'team',id:teamId}))throw notFound();
    if(!(await roster(run,teamId)).some(item=>item.id===athleteId))throw notFound();
    const {publishedReferenceId,publishedWidgets,publishedHiddenMetricIds}=await systemTemplate(run);
    if(!publishedReferenceId||!(await athleteReferenceChoices(run,teamId,mayUseClubReferences(req,team))
      ).some(item=>item.id===referenceId&&item.kind===referenceKind))throw notFound();
    return applyAthleteWidgets(await loadAthleteReport(run,{teamId,systemReferenceId:referenceKind==='system'?referenceId:null,
      clubReferenceVersionId:referenceKind==='club'?referenceId:null,
      widgets:publishedWidgets,withWidgets:!!publishedWidgets,hiddenMetricIds:publishedHiddenMetricIds,
      includeTeamAverage:req.query.teamAverage==='true'&&can(req.authz,'load.view.team',{type:'team',id:teamId})},
    athleteId,day,today,activityId),publishedWidgets);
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
  const [athletes,references,assignments,settings]=await Promise.all([
    roster(query,teamId),
    athleteReferenceChoices(query,teamId,showClubReferences),
    query(`select athlete_id as "athleteId",system_reference_id as "systemReferenceId",
      club_reference_version_id as "clubReferenceVersionId",include_team_average as "includeTeamAverage",excluded
      from training_load.athlete_report_assignments where team_id=$1`,[teamId]),
    systemTemplate(query),
  ]);
  const ids=new Set(athletes.map(athlete=>athlete.id));
  const canPreview=can(req.authz,'load.view.athlete',{type:'team',id:teamId});
  const canIncludeTeamAverage=canPreview&&can(req.authz,'load.view.team',{type:'team',id:teamId});
  res.json({template:athleteTrainingReport,teams,teamId,athletes,references,publishedReferenceId:settings.publishedReferenceId,
    canPreview,canIncludeTeamAverage,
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
    if(action==='assign'&&(!(await systemTemplate(run)).publishedReferenceId
      ||!(await athleteReferenceChoices(run,teamId,mayUseClubReferences(actor,team))).some(option=>option.id===reference.id&&option.kind===reference.kind)))throw notFound();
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
