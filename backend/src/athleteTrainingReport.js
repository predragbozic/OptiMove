import { athleteOwnParticipationSql } from './trainingActivityAccess.js';
import { qualifyingHistorySessions } from './dashboardReferences/distanceHistory.js';
import { namedReferenceRules } from '../../frontend/fixed-reference-zones.js';

export const athleteTrainingReport = Object.freeze({ key: 'my_training_load', name: 'My Training Load' });
const outfieldMatchMinutes = 97;
const readableMetrics = Object.freeze({
  duration: { label:'Duration', unit:'min' },
  total_distance: { label:'Total distance', unit:'m' },
  sprint_distance: { label:'Sprint distance', unit:'m' },
  maximal_running_speed: { label:'Top speed', unit:'km/h' },
});

export function selectAthleteAssignments(assignments) {
  const excluded = new Set(assignments.filter(item => item.excluded).map(item => item.teamId));
  return assignments.filter(item => !item.excluded && !excluded.has(item.teamId))
    .filter((item,index,rows) => rows.findIndex(other => other.teamId===item.teamId
      && other.systemReferenceId===item.systemReferenceId && other.clubReferenceVersionId===item.clubReferenceVersionId)===index);
}

export async function readAthleteReportAssignments(query, athleteId) {
  const {rows} = await query(`
    select x.id,x.team_id as "teamId",t.name as "teamName",x.athlete_id is not null as "direct",x.excluded,
      x.system_reference_id as "systemReferenceId",x.club_reference_version_id as "clubReferenceVersionId"
    from training_load.athlete_report_assignments x
    join public.teams t on t.id=x.team_id and coalesce(t.is_active,true)
    join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true)
    where (x.athlete_id is null or x.athlete_id=$1)
      and exists (select 1 from public.athlete_memberships m where m.team_id=t.id
        and m.athlete_id=$1 and m.membership_type='team' and m.status='active'
        and m.starts_at<=now() and (m.ends_at is null or m.ends_at>now()))
    order by x.athlete_id is null,x.updated_at desc,x.id`,[athleteId]);
  return selectAthleteAssignments(rows);
}

export async function athleteReferenceChoices(query, teamId, allowClubReference) {
  const {rows} = await query(`
    select 'system' as kind,s.id,c.name
    from training_load.system_reference_catalog c
    join training_load.dashboard_reference_system_templates s on s.id=c.published_template_id
    where not c.archived and s.withdrawn_at is null
      and exists (select 1 from jsonb_object_keys(coalesce(s.structure->'fixedThresholds','{}')) k(id)
        join training_load.metric_definitions d on d.id::text=k.id
        where d.owner_scope='system' and d.key=any($2::text[]))
    union all
    select 'club',v.id,r.name
    from public.teams t join training_load.dashboard_reference_tables r on r.club_id=t.club_id
    join training_load.dashboard_reference_versions v on v.id=r.published_version_id and v.published
    where t.id=$1 and $3::boolean and not r.archived and not coalesce((to_jsonb(r)->>'dashboard_template_reference')::boolean,false)
      and (to_jsonb(r)->>'owner_team_id' is null or to_jsonb(r)->>'owner_team_id'=t.id::text)
      and exists (select 1 from jsonb_object_keys(coalesce(v.fixed_thresholds,'{}')) k(id)
        join training_load.metric_definitions d on d.id::text=k.id
        where d.owner_scope='system' and d.key=any($2::text[]))
    order by kind desc,name,id`,[teamId,Object.keys(readableMetrics),allowClubReference]);
  return rows;
}

async function readReference(query, assignment) {
  if (assignment.systemReferenceId) {
    return (await query(`select s.name,s.structure->'fixedThresholds' as policies,s.structure->'columns' as columns
      from training_load.dashboard_reference_system_templates s
      where s.id=$1 and s.withdrawn_at is null`,[assignment.systemReferenceId])).rows[0];
  }
  return (await query(`select r.name,v.fixed_thresholds as policies,
      (select jsonb_agg(jsonb_build_object('definitionId',column_ref.definition_id,'unit',column_ref.unit))
       from training_load.dashboard_reference_columns column_ref where column_ref.version_id=v.id) as columns
    from training_load.dashboard_reference_versions v
    join training_load.dashboard_reference_tables r on r.id=v.table_id and not r.archived
    join public.teams t on t.id=$2 and t.club_id=r.club_id
    where v.id=$1 and v.published and (to_jsonb(r)->>'owner_team_id' is null or to_jsonb(r)->>'owner_team_id'=t.id::text)`,
    [assignment.clubReferenceVersionId,assignment.teamId])).rows[0];
}

function safeRules(policy, name) {
  return namedReferenceRules(policy,name).filter(rule => Object.keys(rule.when??{}).length===0);
}

export function athleteComparison({ policy, key, value, minutes, matches, date, rate = false, referenceMinutes=outfieldMatchMinutes }) {
  if (!policy || !Number.isFinite(value)) return null;
  const history = safeRules(policy,'athlete_history').find(rule => rule.history)?.history;
  const fallback = safeRules(policy,history?.fallbackTargetName??'game_reference').find(rule => !rule.history)
    ?? (!history ? safeRules(policy,'normal').find(rule=>!rule.history) : null);
  const volume = readableMetrics[key]?.unit==='m';
  let baseline = fallback?.baseline;
  let source = 'fixed';
  if (rate && volume) baseline /= referenceMinutes;
  if (history && athleteHistorySupported(history) && matches.length) {
    const current={activityId:null,date,athleteId:'self'};
    const sessions=matches.map(match=>({activityId:match.id,athleteId:'self',date:match.date,
      activityType:'match',confirmed:true,duration:match.duration,minutes:match.metrics.duration?.value,distance:match.metrics[key]?.value}));
    const {used:sample}=qualifyingHistorySessions(history,current,sessions);
    if (sample.length>=history.minimumSessions) {
      const total=sample.reduce((sum,match)=>sum+match.distance,0);
      const totalMinutes=sample.reduce((sum,match)=>sum+match.minutes,0);
      const historical = volume ? total/totalMinutes*(rate ? 1 : minutes) : total/sample.length;
      if (historical>0 && Number.isFinite(historical)) { baseline=historical; source='history'; }
    }
  }
  return baseline>0&&Number.isFinite(baseline) ? {baseline,source,percent:value/baseline*100} : null;
}

function athleteHistorySupported(history) {
  return history.window?.kind==='count' && history.minimum?.kind==='percent'
    && history.activityTypes?.length===1 && history.activityTypes[0]==='match' && !history.matchCycle;
}

const dateBefore=(day,days)=>new Date(Date.parse(day)-days*86400000).toISOString().slice(0,10);

export async function loadAthleteReport(query, assignment, athleteId, day, today, activityId) {
  const reference = await readReference(query,assignment);
  const {rows: activities} = await query(`
    with eligible as (
      select distinct a.id,a.name,p.local_date::text as date,a.started_at,
        (extract(epoch from a.ended_at-a.started_at)/60)::float8 as duration,training.effective_activity_type(p.id) as type
      from training.activities a join training.activity_participants p on p.activity_id=a.id and p.athlete_id=$1 and p.merge_status='canonical'
      where a.owner_scope='team' and a.owner_team_id=$2 and a.lifecycle_state='confirmed'
        and p.local_date between $3::date and $4::date and ${athleteOwnParticipationSql('p.id')}
    )
    select * from eligible where date >= $5 or type='match' or date=$6
    order by date desc, started_at desc nulls last, id limit 140`,
    [athleteId,assignment.teamId,dateBefore(today,180),today,dateBefore(today,6),day]);
  if (activityId && !activities.some(activity=>activity.id===activityId&&activity.date===day)) return null;
  const selected = activities.find(activity=>activity.id===activityId)??activities.find(activity=>activity.date===day);
  const {rows: facts} = await query(`
    select chosen.id as "activityId",d.id as "metricId",d.key,v.value_numeric::float8 as value,v.unit_at_capture as unit,
      f.detail->>'segmentId' as segment,part.name_snapshot as "componentName"
    from unnest($1::uuid[]) chosen(id)
    cross join lateral training.canonical_activity_results(chosen.id) f
    join training_load.metric_values v on v.occasion_id=(f.detail->>'occasionId')::uuid and v.metric_definition_id=(f.detail->>'metricDefinitionId')::uuid
    join training_load.metric_definitions d on d.id=v.metric_definition_id and d.current_version_id=v.metric_definition_version_id
    join training_load.metric_definition_versions ver on ver.id=v.metric_definition_version_id and ver.calculation is null
    join training_load.metric_measurement_occasions o on o.id=v.occasion_id and o.entry_method in ('manual','api_import','csv_import')
    join public.teams t on t.id=$4
    left join training_load.metric_event_segments segment on segment.id=(f.detail->>'segmentId')::uuid
    left join training.activity_component_metric_segment_links link on link.metric_event_segment_id=segment.id and link.link_status='confirmed'
    left join training.activity_components part on part.id=link.activity_component_id and part.activity_id=chosen.id
    where f.athlete_id=$2 and f.fact_kind='metric_value' and d.owner_scope='system' and d.state='active'
      and d.key=any($3::text[]) and v.value_numeric is not null
      and (v.aggregation_role='standalone' and v.coverage='not_applicable' or v.aggregation_role='source_rollup' and v.coverage='complete')
      and (segment.id is null or chosen.id=$5)
      and not exists (select 1 from training_load.metric_definition_club_hides h where h.club_id=t.club_id and h.metric_definition_id=d.id and h.shown_at is null)
    order by chosen.id,segment.segment_order,segment.id,d.key`,
    [activities.map(activity=>activity.id),athleteId,Object.keys(readableMetrics),assignment.teamId,selected?.id??null]);
  const grouped = new Map();
  for (const fact of facts) {
    const value=fact.key==='duration'&&fact.unit==='s'?fact.value/60:fact.unit===readableMetrics[fact.key].unit?fact.value:null;
    if (!Number.isFinite(value)||value<0) continue;
    const id = fact.segment??fact.activityId;
    if (!grouped.has(id)) grouped.set(id,{name:fact.componentName,metrics:{}});
    const metrics=grouped.get(id).metrics;
    metrics[fact.key] = Object.hasOwn(metrics,fact.key) ? null : { value,metricId:fact.metricId };
  }
  const rows=activities.map(({id,name,date,type,duration})=>({id,name,date,type,duration,metrics:grouped.get(id)?.metrics??{}}));
  const referenceUnits=new Map((reference?.columns??[]).map(column=>[column.definitionId,column.unit]));
  const durationId=facts.find(fact=>fact.key==='duration')?.metricId;
  const durationPolicy=referenceUnits.get(durationId)==='min'?reference?.policies?.[durationId]:null;
  const matchDuration=safeRules(durationPolicy,'game_reference').find(rule=>!rule.history)?.baseline;
  const referenceMinutes=Number.isFinite(matchDuration)&&matchDuration>0?matchDuration:outfieldMatchMinutes;
  const comparisons=(metrics,prior,date,drill=false)=>Object.fromEntries(Object.entries(metrics).flatMap(([key,cell])=>{
    if (!cell) return [];
    const spec=readableMetrics[key], minutes=metrics.duration?.value;
    const rate=drill&&spec.unit==='m';
    const value=rate ? cell.value/minutes : cell.value;
    if (!Number.isFinite(value)) return [];
    const policy=referenceUnits.get(cell.metricId)===spec.unit?reference?.policies?.[cell.metricId]:null;
    const comparison=athleteComparison({policy,key,value,minutes,matches:prior,date,rate,referenceMinutes});
    return [[key,{value,unit:rate?'m/min':spec.unit,label:spec.label,comparison}]];
  }));
  const withMetrics = ({metrics,id,name,date,type})=>({id,name,date,type,metrics:comparisons(metrics,rows.filter(match=>match.type==='match'&&match.date<date),date)});
  const parts = [...new Set(facts.map(fact=>fact.segment).filter(Boolean))].flatMap((id,index)=>{
    const part=grouped.get(id);
    if (!part) return [];
    const metrics=comparisons(part.metrics,rows.filter(row=>row.type==='match'&&row.date<day),day,true);
    return [{name:part.name??`Drill ${index+1}`,metrics}];
  });
  const daily=Array.from({length:7},(_,index)=>{
    const date=dateBefore(today,index);
    const sessions=rows.filter(row=>row.date===date);
    if(sessions.length===1)return withMetrics(sessions[0]);
    const metrics=Object.fromEntries(Object.entries(readableMetrics).flatMap(([key,spec])=>{
      const values=sessions.map(row=>row.metrics[key]?.value).filter(Number.isFinite);
      if(!values.length)return [];
      const value=key==='maximal_running_speed'?Math.max(...values):values.reduce((sum,item)=>sum+item,0);
      return [[key,{...spec,value}]];
    }));
    return {date,metrics};
  });
  return {name:athleteTrainingReport.name,reference:reference?.name??null,day,selectedActivityId:selected?.id??null,
    sessions:rows.filter(row=>row.date===day).map(({id,name,type})=>({id,name,type})),
    daily,matches:rows.filter(row=>row.type==='match').map(withMetrics),parts};
}
