import { createHash } from 'node:crypto';
import { athleteTrainingReport } from './athleteTrainingReport.js';
import { isUuid } from './dashboardSimple/schema.js';

export const primaryKey=athleteTrainingReport.key;
export const validKey=key=>key===primaryKey||isUuid(key)&&key===key.toLowerCase();
const conflict=()=>Object.assign(new Error('Assignments changed. Reload and try again.'),{status:409});

// A published layout contains no account, roster, draft or staff query information.
export async function publishedLayout(run,teamId,key,systemTemplate){
  if(key===primaryKey)return systemTemplate(run);
  if(!validKey(key))return null;
  const {rows:[row]}=await run(`select l.published_name as name,l.published_widgets as "publishedWidgets",
      l.published_reference_id as "publishedReferenceId"
    from training_load.athlete_report_layouts l join public.teams t on t.id=$1
    where l.id=$2 and (l.club_id is null or l.club_id=t.club_id) and l.published_widgets is not null`,[teamId,key]);
  return row;
}

export async function reportLibrary(run,team,settings,editClub){
  const {rows}=await run(`select id as key, published_name as name,
      case when club_id is null then 'system' else 'club' end as kind,
      published_reference_id as "referenceId",published_revision as revision,
      case when $2 and club_id=$1 then name end as "draftName",
      case when $2 and club_id=$1 then revision end as "draftRevision"
    from training_load.athlete_report_layouts
    where (club_id is null or club_id=$1)
      and (published_widgets is not null or ($2 and club_id=$1))
    order by club_id nulls first,lower(published_name),id`,[team.club_id,editClub]);
  if(settings.publishedReferenceId)rows.unshift({...athleteTrainingReport,kind:'system',
    referenceId:settings.publishedReferenceId,revision:settings.revision});
  return rows;
}

export async function assignmentSnapshot(run,teamId,library,userId,workspace){
  const {rows}=await run(`select athlete_id as "athleteId",report_key as "reportKey",
    system_reference_id as "systemReferenceId",club_reference_version_id as "clubReferenceVersionId",
    include_team_average as "includeTeamAverage", excluded,updated_at::text as stamp
    from training_load.athlete_dashboard_access where team_id=$1 order by report_key,athlete_id`,[teamId]);
  const version=createHash('sha256').update(JSON.stringify([
    userId,workspace.type,workspace.scopeId,!!workspace.view,teamId,library,rows,
  ])).digest('hex');
  return {version,rows:rows.map(({stamp,...row})=>row)};
}

// The original table is reserved for My Training Load. Keep other layouts
// separate so old app versions cannot reinterpret their grants on rollback.
async function putAccess(run,teamId,key,ids,actorId,reference,average,remove=false){
  if(!ids.length)return;
  const legacy=key===primaryKey;
  const table=legacy?'training_load.athlete_report_assignments':'training_load.athlete_layout_assignments';
  const column=legacy?'report_key':'dashboard_id';
  const targets=[teamId,key,ids.filter(Boolean),ids.includes(null)];
  if(remove){
    await run(`delete from ${table} where team_id=$1 and ${column}=$2
      and (athlete_id=any($3::uuid[]) or ($4 and athlete_id is null))`,targets);
    return;
  }
  await run(`insert into ${table}
      (team_id,${column},athlete_id,system_reference_id,club_reference_version_id,excluded,updated_by,include_team_average)
    select $1,$2,i,$4,$5,$6,$7,$8 from unnest($3::uuid[]) i
    on conflict (team_id,athlete_id,${column}) do update set
      system_reference_id=excluded.system_reference_id,club_reference_version_id=excluded.club_reference_version_id,
      excluded=excluded.excluded,include_team_average=excluded.include_team_average,
      updated_by=excluded.updated_by,updated_at=clock_timestamp()`,
    [teamId,key,ids,reference?.kind==='system'?reference.id:null,reference?.kind==='club'?reference.id:null,
      !reference,actorId,!!reference&&average]);
}

export async function changeAccess(run,{teamId,actorId,rows,ids,key,action,reference,average,replaceKey}){
  const rules=dashboard=>new Map(rows.filter(row=>row.reportKey===dashboard).map(row=>[row.athleteId,row]));
  const dest=rules(key);
  const effective=(map,id)=>map.get(id)??map.get(null);
  const granted=(map,id)=>effective(map,id)?.excluded===false;
  const write=(report,people,ref,remove)=>putAccess(run,teamId,report,people,actorId,ref,average,remove);
  if(action==='restore'||action==='remove'){
    const targets=action==='restore'?ids.filter(id=>dest.get(id)?.excluded):ids;
    return write(key,targets,null,true);
  }
  if(action==='exclude')return write(key,ids,null);
  if(action==='add'&&ids.some(id=>dest.has(id)))throw conflict();
  if(action==='replace'){
    const source=rules(replaceKey);
    // Never replace an unavailable source or overwrite another existing grant.
    if(ids.some(id=>!granted(source,id)||dest.has(id)))throw conflict();
    if(ids.includes(null)){
      // An explicit opt-out survives a change of team dashboard. Preserve
      // unrelated direct grants and exceptions for both layouts.
      const excluded=[...source].filter(([id,row])=>id&&row.excluded&&!dest.has(id)).map(([id])=>id);
      await write(key,excluded,null);
      await write(replaceKey,[null],null,true);
    }else{
      // Removing a direct assignment alone would expose the inherited one.
      await write(replaceKey,ids,null,!source.has(null));
    }
  }
  return write(key,ids,reference);
}
