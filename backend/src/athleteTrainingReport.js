import { confirmedDrillLabelJoin } from './confirmedDrillLabel.js';
import { radarMetric } from './athleteReportWidgets.js';
import { athleteOwnParticipationSql } from './trainingActivityAccess.js';
import { qualifyingHistorySessions } from './dashboardReferences/distanceHistory.js';
import { athleteHistoryMetric } from './dashboardReferences/metricHistory.js';
import { resolveFixedTarget } from './dashboardReferences/fixedThresholds.js';
import { fixedZoneBands, fixedZoneForValue, namedReferenceRules } from '../../frontend/fixed-reference-zones.js';

export const athleteTrainingReport = Object.freeze({ key: 'my_training_load', name: 'My Training Load' });
const outfieldMatchMinutes = 97;
const readableMetrics = Object.freeze({
  duration: { label:'Duration', unit:'min' },
  total_distance: { label:'Total distance', unit:'m' },
  sprint_distance: { label:'Sprint distance', unit:'m' },
  maximal_running_speed: { label:'Top speed', unit:'km/h' },
});
const radarMetrics = Object.keys(readableMetrics);

export async function athleteReportSystemMetricColumns(query) {
  const {rows}=await query(`
    select d.id as "metricId",d.key,coalesce(nullif(d.short_label,''),d.label) as label,v.unit,d.label as "fullLabel",d.icon_url as "iconUrl",v.daily_aggregation_method as aggregation
      from training_load.metric_definitions d
      join training_load.metric_definition_versions v on v.id=d.current_version_id
     where d.owner_scope='system' and d.state='active' and v.value_type='numeric'
       and (v.calculation is null or v.calculation->>'kind' in ('sum','ratio','difference'))
     order by d.label,d.id`);
  return rows.map(column=>({...column,radar:radarMetric(column)}));
}

export async function systemPreviewTargets(run,references,columns) {
  const {rows}=await run(`select id,structure->'fixedThresholds' as policies,structure->'columns' as columns
    from training_load.dashboard_reference_system_templates where id=any($1::uuid[]) and withdrawn_at is null`,
  [references.filter(item=>item.kind==='system').map(item=>item.id)]);
  const catalog=new Map(columns.map(item=>[item.metricId,item]));
  const durationId=columns.find(item=>item.key==='duration'&&item.unit==='min')?.metricId;
  const rateIds=[...new Set(rows.flatMap(row=>(row.columns??[]).map(c=>c.definitionId)))];
  const rates=durationId&&rateIds.length?await rateDefinitions(run,rateIds,null):[];
  return Object.fromEntries(rows.map(row=>{
    const units=new Map((row.columns??[]).map(column=>[column.definitionId,column.unit]));
    const aliases=referenceRates(rates,units,durationId,row.policies);
    const targets={};
    for(const [definitionId,unit] of units) {
      const column=catalog.get(definitionId);
      if(!column||column.unit!==unit)continue;
      const fixed=athleteComparison({policy:row.policies?.[definitionId],key:column.key,value:1,matches:[],useHistory:false});
      const radar=explicitRate(aliases.get(definitionId),column.key,unit,1);
      if(fixed||radar)targets[definitionId]={
        ...(fixed?{baseline:fixed.baseline,bands:fixed.bands??[]}:{}),
        ...(radar?{radarBaseline:radar.baseline,radarBands:radar.bands??[]}:{}),
      };
    }
    return [row.id,targets];
  }));
}

async function rateDefinitions(run,ids,teamId) {
  const {rows}=await run(`select d.id,d.key,v.unit,v.calculation
    from training_load.metric_definitions d
    join training_load.metric_definition_versions v on v.id=d.current_version_id
    where d.id=any($1::uuid[]) and d.owner_scope='system' and d.state='active'
      and v.calculation->>'kind'='ratio'
      and ($2::uuid is null or not exists (
        select 1 from training_load.metric_definition_club_hides h
        join public.teams t on t.club_id=h.club_id
        where t.id=$2 and h.metric_definition_id=d.id and h.shown_at is null))`,[ids,teamId]);
  return rows;
}

function referenceRates(rates,units,durationId,policies) {
  const result=new Map();
  for(const {id,key,unit,calculation} of rates) {
    const spec=athleteHistoryMetric(key,unit,'ratio');
    if(spec?.mode!=='rate'||units.get(id)!==unit||calculation?.scale!==1
      ||calculation.inputs?.length!==2||calculation.inputs[1]!==durationId)continue;
    const inputId=calculation.inputs[0];
    result.set(inputId,result.has(inputId)?null:{unit,inputKey:spec.input,policy:policies?.[id]});
  }
  return result;
}

function explicitRate(rate,key,unit,value) {
  return rate?.inputKey===key&&rate.unit===unit+'/min'
    ? athleteComparison({key,value,policy:rate.policy,useHistory:false,matches:[]}):null;
}

export function selectAthleteAssignments(assignments) {
  const scope = item=>JSON.stringify([item.teamId,item.reportKey??athleteTrainingReport.key]);
  const excluded = new Set(assignments.filter(item=>item.excluded).map(scope));
  // Existing My Training Load links may use two distinct comparisons. Only
  // additional dashboards replace their team default with a direct grant.
  const overrides=new Set(assignments.filter(item=>item.direct&&item.reportKey&&item.reportKey!==athleteTrainingReport.key).map(scope));
  const allowed=assignments.filter(item=>!item.excluded&&!excluded.has(scope(item))
    && (item.direct||!overrides.has(scope(item))));
  return allowed.filter((item,index,rows)=>rows.findIndex(other=>scope(other)===scope(item)
    && other.systemReferenceId===item.systemReferenceId && other.clubReferenceVersionId===item.clubReferenceVersionId
    && Boolean(other.includeTeamAverage)===Boolean(item.includeTeamAverage))===index);
}

export async function readAthleteReportAssignments(query, athleteId) {
  const {rows} = await query(`
    select x.id,x.report_key as "reportKey",x.name,x.kind,x.team_id as "teamId",t.name as "teamName",x.athlete_id is not null as "direct",x.excluded,
      x.system_reference_id as "systemReferenceId",x.club_reference_version_id as "clubReferenceVersionId",
      x.include_team_average as "includeTeamAverage"
    from training_load.athlete_dashboard_access x
    join public.teams t on t.id=x.team_id and coalesce(t.is_active,true)
    join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true)
    where (x.athlete_id is null or x.athlete_id=$1)
      and exists (select 1 from public.athlete_memberships m where m.team_id=t.id
        and m.athlete_id=$1 and m.membership_type='team' and m.status='active'
        and m.starts_at<=now() and (m.ends_at is null or m.ends_at>now()))
    order by x.athlete_id is null,x.report_key='my_training_load' desc,x.updated_at desc,x.id`,[athleteId]);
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
        join training_load.metric_definition_versions dv on dv.id=d.current_version_id
        where d.owner_scope='system' and d.state='active' and dv.value_type='numeric' and dv.calculation is null)
    union all
    select 'club',v.id,r.name
    from public.teams t join training_load.dashboard_reference_tables r on r.club_id=t.club_id
    join training_load.dashboard_reference_versions v on v.id=r.published_version_id and v.published
    where t.id=$1 and $2::boolean and not r.archived and not coalesce((to_jsonb(r)->>'dashboard_template_reference')::boolean,false)
      and (to_jsonb(r)->>'owner_team_id' is null or to_jsonb(r)->>'owner_team_id'=t.id::text)
      and exists (select 1 from jsonb_object_keys(coalesce(v.fixed_thresholds,'{}')) k(id)
        join training_load.metric_definitions d on d.id::text=k.id
        join training_load.metric_definition_versions dv on dv.id=d.current_version_id
        where d.state='active' and dv.value_type='numeric' and dv.calculation is null
          and (d.owner_scope='system' or (d.owner_scope='club' and d.owner_club_id=t.club_id)
            or (d.owner_scope='team' and d.owner_team_id=t.id)))
    order by kind desc,name,id`,[teamId,allowClubReference]);
  return rows;
}

// Read only the current position in the assignment's club, in the same
// snapshot as the pinned reference. The position ID stays on the server.
async function readReference(query, assignment, athleteId) {
  const positionSql=`(select p.id from public.sport_positions p
    where p.id=public.athlete_position_in_force($3,t.club_id)
      and p.archived_at is null
      and (p.owner_scope='system' or ($4::boolean and p.owner_scope='club' and p.owner_club_id=t.club_id))
      and exists (select 1 from public.athlete_memberships m
        where m.athlete_id=$3 and m.team_id=t.id and m.club_id=t.club_id and m.membership_type='team'
          and m.status='active' and m.starts_at<=now() and (m.ends_at is null or m.ends_at>now()))
      and not exists (select 1 from public.club_position_overrides o
        where o.position_id=p.id and o.club_id=t.club_id and o.hidden)) as "positionId"`;
  if (assignment.systemReferenceId) {
    return (await query(`select s.name,s.structure->'fixedThresholds' as policies,s.structure->'columns' as columns,${positionSql}
      from training_load.dashboard_reference_system_templates s
      join public.teams t on t.id=$2
      where s.id=$1 and s.withdrawn_at is null`,[assignment.systemReferenceId,assignment.teamId,athleteId,false])).rows[0];
  }
  return (await query(`select r.name,v.fixed_thresholds as policies,${positionSql},
      (select jsonb_agg(jsonb_build_object('definitionId',column_ref.definition_id,'unit',column_ref.unit))
       from training_load.dashboard_reference_columns column_ref where column_ref.version_id=v.id) as columns
    from training_load.dashboard_reference_versions v
    join training_load.dashboard_reference_tables r on r.id=v.table_id and not r.archived
    join public.teams t on t.id=$2 and t.club_id=r.club_id
    where v.id=$1 and v.published and (to_jsonb(r)->>'owner_team_id' is null or to_jsonb(r)->>'owner_team_id'=t.id::text)`,
    [assignment.clubReferenceVersionId,assignment.teamId,athleteId,true])).rows[0];
}

function safeRules(policy, name) {
  return namedReferenceRules(policy,name).filter(rule => Object.keys(rule.when??{}).length===0);
}

export function athleteComparison({ policy, key, value, minutes, matches, date, unit, aggregation, positionId, rate = false, referenceMinutes=outfieldMatchMinutes, useHistory=true }) {
  if (!policy || !Number.isFinite(value)) return null;
  const historyRule = useHistory?safeRules(policy,'athlete_history').find(rule => rule.history):null;
  const history = historyRule?.history;
  const fixedTarget=name=>resolveFixedTarget(namedReferenceRules(policy,name)
    .filter(rule=>!rule.history&&Object.keys(rule.when??{}).every(field=>field==='positionId'&&positionId))
    .map(rule=>rule.when?rule:{...rule,when:{}}),{positionId});
  const fallback = fixedTarget(history?.fallbackTargetName??'game_reference') ?? (!history ? fixedTarget('normal') : null);
  const metric=athleteHistoryMetric(key,unit,aggregation);
  const perMinute=rate||metric?.mode==='rate';
  const volume=perMinute||metric?.mode==='volume'||readableMetrics[key]?.unit==='m';
  let baseline = fallback?.baseline;
  let source = 'fixed';
  if (rate) baseline /= referenceMinutes;
  if (history && athleteHistorySupported(history) && matches.length) {
    const current={activityId:null,date,athleteId:'self'};
    const sessions=matches.map(match=>({activityId:match.id,athleteId:'self',date:match.date,
      activityType:'match',confirmed:true,duration:match.duration,minutes:match.metrics.duration?.value,distance:pairedAmount(match.metrics,metric?.input??key)}));
    const {used:sample}=qualifyingHistorySessions(history,current,sessions);
    if (sample.length>=history.minimumSessions) {
      const total=sample.reduce((sum,match)=>sum+match.distance,0);
      const totalMinutes=sample.reduce((sum,match)=>sum+match.minutes,0);
      const historical = volume ? total/totalMinutes*(perMinute ? 1 : minutes) : total/sample.length;
      if (historical>0 && Number.isFinite(historical)) { baseline=historical; source='history'; }
    }
  }
  const percent=value/baseline*100;
  if (!(baseline>0) || !Number.isFinite(percent)) return null;
  const zones=(source==='history'?historyRule:fallback)?.zones;
  const bands=Array.isArray(zones)?fixedZoneBands(zones,baseline):[];
  const zone=fixedZoneForValue(bands,value);
  return {baseline,source,percent,...(source==='fixed'&&fallback?.when.positionId?{byPosition:true}:{}),
    ...(bands.length?{bands,zone}: {})};
}

function pairedAmount(metrics,key) {
  const measurement=metrics[key];
  return measurement&&measurement.occasionId===metrics.duration?.occasionId?measurement.value:undefined;
}

export function dailyRate(sessions,key,unit,formula) {
  const source=formula===undefined?athleteHistoryMetric(key,unit,'ratio')?.input:formula?.input;
  const scale=formula?.scale??1;
  if(!source||!['m/min','count/min'].includes(unit)||!Number.isFinite(scale)||scale<=0)return null;
  let total=0,minutes=0;
  for(const {metrics} of sessions) {
    const amount=pairedAmount(metrics,source);
    const duration=metrics.duration?.value;
    if(!metrics.duration?.occasionId||!Number.isFinite(amount)||amount<0||!(duration>0)||!Number.isFinite(duration)
      ||metrics[key]?.occasionId!==metrics.duration.occasionId||!Number.isFinite(metrics[key]?.value))continue;
    total+=amount*scale;
    minutes+=duration;
  }
  return minutes>0&&Number.isFinite(minutes)&&Number.isFinite(total/minutes)?total/minutes:null;
}

function aggregateMetric(measurements, method) {
  const values=measurements.map(item=>item.value);
  if (!values.length) return null;
  if (method==='sum') return values.reduce((sum,value)=>sum+value,0);
  if (method==='avg' || method==='average') return values.reduce((sum,value)=>sum+value,0)/values.length;
  if (method==='max') return Math.max(...values);
  if (method==='min') return Math.min(...values);
  if (method==='last') {
    const times=measurements.map(item=>item.startedAt==null?NaN:Date.parse(item.startedAt));
    if (times.every(Number.isFinite)&&new Set(times).size===times.length) return values[times.indexOf(Math.max(...times))];
  }
  return null;
}

function athleteHistorySupported(history) {
  return history.window?.kind==='count' && history.minimum?.kind==='percent'
    && history.activityTypes?.length===1 && history.activityTypes[0]==='match' && !history.matchCycle;
}

const dateBefore=(day,days)=>new Date(Date.parse(day)-days*86400000).toISOString().slice(0,10);

// The athlete calendar already exposes personal participations. Mark a day
// only for a measured GPEXE value as in the club calendar. An assignment
// is needed for the link, not for the athlete's own calendar entry.
export async function athleteGpsWeek(run, athleteId, {from,to,today}) {
  const lower=dateBefore(today,180);
  if (to<lower || from>today) return [];
  const {rows}=await run(`
    with own_sessions as materialized (
      select distinct a.id, a.owner_team_id, p.local_date, training.effective_activity_type(p.id) as activity_type
      from training.activity_participants p
      join training.activities a on a.id=p.activity_id
      where p.athlete_id=$1 and p.merge_status='canonical'
        and a.owner_scope='team' and a.lifecycle_state='confirmed'
        and p.local_date between $2::date and $3::date
        and ${athleteOwnParticipationSql('p.id')}
    )
    select s.id as "activityId", s.local_date::text as day, s.owner_team_id as "teamId", s.activity_type as "activityTypeKey"
    from own_sessions s
    where exists (
      select 1 from training.canonical_activity_results(s.id) f
      join training_load.metric_measurement_occasions o on o.id=(f.detail->>'occasionId')::uuid
      left join training_load.metric_source_identities si on si.id=o.source_identity_id
      left join training_load.metric_source_connections source on source.id=si.source_connection_id
      left join training_load.metric_event_participants ep on ep.id=o.event_participant_id
      left join training_load.metric_events ev on ev.id=ep.event_id
      left join training_load.metric_source_connections event_source on event_source.id=ev.source_connection_id
      where f.athlete_id=$1 and f.fact_kind='metric_value'
        and o.entry_method='api_import' and f.detail->>'isDerived'='false'
        and coalesce(source.source_system,event_source.source_system)='gpexe'
    )
    order by s.local_date,s.id`,[athleteId,from<lower?lower:from,to>today?today:to]);
  if (!rows.length) return [];
  const assignments=await readAthleteReportAssignments(run,athleteId);
  return rows.map(({day,activityId,teamId,activityTypeKey})=>({
    day,activityId,reportId:assignments.find(report=>report.teamId===teamId)?.id??null,
    ...(['match','training_session'].includes(activityTypeKey)?{activityTypeKey}:{}),
  }));
}

// Use the same dimension and aggregation gate for the athlete and cohort.
// Built-in duration is the denominator and never a plotted intensity axis.
// Admit stored system rollups only for the published widget format. Both the athlete and
// the team average require active, visible inputs, including any nested sums.
const reportValueSql=`d.owner_scope='system' and ($5::boolean or d.key=any($6::text[])) and (
  ver.calculation is null and (v.aggregation_role='standalone' and v.coverage='not_applicable'
    or v.aggregation_role='source_rollup' and v.coverage='complete')
  or $5::boolean and d.owner_scope='system' and v.is_derived and v.aggregation_role='derived_rollup'
    and v.coverage='complete' and ver.calculation->>'kind' in ('sum','ratio','difference')
    and v.computed_by_ref->>'formulaVersionId'=ver.id::text
    and not exists (
      with recursive dependencies(id) as (
        select jsonb_array_elements_text(ver.calculation->'inputs')::uuid
        union
        select jsonb_array_elements_text(child_version.calculation->'inputs')::uuid
          from dependencies dep join training_load.metric_definitions child on child.id=dep.id
          join training_load.metric_definition_versions child_version on child_version.id=child.current_version_id
      )
      select 1 from dependencies dep left join training_load.metric_definitions inp on inp.id=dep.id
      where inp.id is null or inp.state<>'active' or inp.owner_scope<>'system'
        or exists(select 1 from training_load.metric_definition_club_hides hide
          where hide.club_id=t.club_id and hide.metric_definition_id=dep.id and hide.shown_at is null)
    )
)`;
const componentMetricSql=`(d.key='duration' and d.owner_scope='system' and ver.unit='min' and v.unit_at_capture in ('s','min')
  or v.unit_at_capture=ver.unit and
    (ver.unit in ('m','count') and ver.daily_aggregation_method='sum'
      or ver.unit='km/h' and ver.daily_aggregation_method='max'
      or ver.unit in ('m/min','count/min') and ver.daily_aggregation_method in ('avg','max','last','min')))`;

async function componentTeamAverages(query, activityId, teamId, athleteId, components, withWidgets) {
  const {rows}=await query(`
    with recorded as (
      select part.id as component,f.athlete_id as athlete,
        case when d.owner_scope='system' then d.key else d.id::text end as key,o.id::text as occasion,
        ver.unit in ('m','count') and ver.daily_aggregation_method='sum' as rate,
        case when d.key='duration' and v.unit_at_capture='s' then v.value_numeric/60 else v.value_numeric end as amount
      from training.activities a
      cross join lateral training.canonical_activity_results(a.id) f
      join training_load.metric_values v on v.occasion_id=(f.detail->>'occasionId')::uuid
        and v.metric_definition_id=(f.detail->>'metricDefinitionId')::uuid
      join training_load.metric_measurement_occasions o on o.id=v.occasion_id
        and o.entry_method in ('manual','api_import','csv_import')
      join training_load.metric_definitions d on d.id=v.metric_definition_id
        and d.current_version_id=v.metric_definition_version_id and d.state='active'
      join training_load.metric_definition_versions ver on ver.id=v.metric_definition_version_id
        and ver.value_type='numeric'
      join training.activity_component_metric_segment_links link
        on link.metric_event_segment_id=o.segment_id and link.link_status='confirmed'
      join training.activity_components part on part.id=link.activity_component_id and part.activity_id=a.id
      join public.teams t on t.id=a.owner_team_id
      where a.id=$1 and a.owner_scope='team' and t.id=$2 and a.lifecycle_state='confirmed'
        and part.id=any($4::uuid[]) and f.fact_kind='metric_value' and v.value_numeric>=0
        and exists (select 1 from public.athlete_memberships m where m.team_id=t.id and m.athlete_id=f.athlete_id
          and m.membership_type='team' and m.starts_at<=a.started_at and (m.ends_at is null or m.ends_at>a.started_at))
        and ${componentMetricSql}
        and ${reportValueSql}
        and not exists (select 1 from training_load.metric_definition_club_hides h
          where h.club_id=t.club_id and h.metric_definition_id=d.id and h.shown_at is null)
    ), unambiguous as (
      select component,athlete,key,rate,min(amount) as amount,min(occasion) as occasion
      from recorded group by component,athlete,key,rate having count(*)=1
    ), intensities as (
      select v.component,v.athlete,v.key,
        case when v.rate then v.amount/nullif(minutes.amount,0) else v.amount end as intensity
      from unambiguous v left join unambiguous minutes
        on minutes.component=v.component and minutes.athlete=v.athlete and minutes.occasion=v.occasion and minutes.key='duration'
      where v.key<>'duration'
    )
    select component,key,round(avg(intensity)::numeric,1)::float8 as average
    from intensities where intensity is not null
    group by component,key having count(*) filter (where athlete<>$3)>=3 and bool_or(athlete=$3)`,
  [activityId,teamId,athleteId,components,withWidgets,radarMetrics]);
  return new Map(rows.map(item=>[`${item.component}:${item.key}`,item.average]));
}

export async function loadAthleteReport(query, assignment, athleteId, day, today, activityId, {followDay=false}={}) {
  const reference = await readReference(query,assignment,athleteId);
  // Only the personal report follows a date selection. Keep the access
  // boundary anchored to the real current day even at the oldest selection.
  const earliest=dateBefore(today,180);
  const lastDay=followDay?day:today;
  const firstDay=dateBefore(lastDay,6);
  const {rows: activities} = await query(`
    with eligible as (
      select distinct a.id,a.name,p.local_date::text as date,a.started_at,
        (extract(epoch from a.ended_at-a.started_at)/60)::float8 as duration,training.effective_activity_type(p.id) as type
      from training.activities a join training.activity_participants p on p.activity_id=a.id and p.athlete_id=$1 and p.merge_status='canonical'
      where a.owner_scope='team' and a.owner_team_id=$2 and a.lifecycle_state='confirmed'
        and p.local_date between $3::date and $4::date and ${athleteOwnParticipationSql('p.id')}
    )
    select * from (
      select * from eligible where date between $5 and $8 or type='match' or date=$6
      order by (date=$6 and id is not distinct from $7::uuid) desc,
        (date between $5 and $8) desc,
        date desc, started_at desc nulls last, id limit 140
    ) recent order by date desc, started_at desc nulls last, id`,
    [athleteId,assignment.teamId,earliest,today,firstDay,day,activityId??null,lastDay]);
  if (activityId && !activities.some(activity=>activity.id===activityId&&activity.date===day)) return null;
  const selected = activities.find(activity=>activity.id===activityId)??activities.find(activity=>activity.date===day);
  const {rows: facts} = await query(`
    -- Resolve canonical results once per authorized session, before joining the
    -- metric catalog and drill labels. Keep duplicates for ambiguity checks.
    with own_facts as materialized (
      select chosen.id, (f.detail->>'occasionId')::uuid as occasion_id,
        (f.detail->>'metricDefinitionId')::uuid as metric_id,
        (f.detail->>'segmentId')::uuid as segment_id
      from unnest($1::uuid[]) chosen(id)
      cross join lateral training.canonical_activity_results(chosen.id) f
      where f.athlete_id=$2 and f.fact_kind='metric_value'
        and (chosen.id=$4 or f.detail->>'segmentId' is null)
    )
    select chosen.id as "activityId",d.id as "metricId",
      case when d.owner_scope='system' then d.key else d.id::text end as key,
      coalesce(nullif(d.short_label,''),d.label) as label,d.label as "fullLabel",d.icon_url as "iconUrl",ver.unit as "definitionUnit",ver.daily_aggregation_method as aggregation,
      v.value_numeric::float8 as value,v.unit_at_capture as unit,ver.calculation as formula,
      chosen.segment_id::text as segment,o.id as "occasionId",c.id as "componentId",coalesce(source_drill.label,c.name_snapshot) as "componentName"
    from own_facts chosen
    join training_load.metric_values v on v.occasion_id=chosen.occasion_id and v.metric_definition_id=chosen.metric_id
    join training_load.metric_definitions d on d.id=v.metric_definition_id and d.current_version_id=v.metric_definition_version_id
    join training_load.metric_definition_versions ver on ver.id=v.metric_definition_version_id
    join training_load.metric_measurement_occasions o on o.id=v.occasion_id and o.entry_method in ('manual','api_import','csv_import')
    join public.teams t on t.id=$3
    left join training_load.metric_event_segments segment on segment.id=chosen.segment_id
    left join training.activity_component_metric_segment_links link on link.metric_event_segment_id=segment.id and link.link_status='confirmed'
    left join training.activity_components c on c.id=link.activity_component_id and c.activity_id=chosen.id
    ${confirmedDrillLabelJoin}
    where d.state='active' and ver.value_type='numeric'
      and v.value_numeric is not null
      and ${reportValueSql}
      and (segment.id is null or (chosen.id=$4 and ${componentMetricSql}))
      and not exists (select 1 from training_load.metric_definition_club_hides h where h.club_id=t.club_id and h.metric_definition_id=d.id and h.shown_at is null)
    order by chosen.id,segment.segment_order,segment.id,d.key`,
    [activities.map(activity=>activity.id),athleteId,assignment.teamId,selected?.id??null,assignment.withWidgets===true,radarMetrics]);
  const grouped = new Map();
  const columns = new Map();
  const hidden = new Set(assignment.hiddenMetricIds??[]);
  const byId = new Map(facts.filter(item=>!item.segment).map(item=>[item.metricId,item]));
  const formulas = new Map();
  for (const fact of facts) {
    if(!fact.segment&&fact.aggregation==='ratio'){
      const {inputs=[],scale,kind}=fact.formula??{};
      const numerator=byId.get(inputs[0]),denominator=byId.get(inputs[1]);
      const valid=kind==='ratio'&&inputs.length===2&&denominator?.key==='duration'&&denominator.definitionUnit==='min'
        &&numerator&&numerator.definitionUnit+'/min'===fact.definitionUnit;
      formulas.set(fact.key,valid?{input:numerator.key,scale}:null);
    }
    const value=fact.key==='duration'&&fact.definitionUnit==='min'&&fact.unit==='s'?fact.value/60:fact.unit===fact.definitionUnit?fact.value:null;
    if (!Number.isFinite(value)||(value<0&&(fact.segment||radarMetrics.includes(fact.key)))) continue;
    if (!fact.segment && !hidden.has(fact.metricId)) columns.set(fact.key,{
      metricId:fact.metricId,key:fact.key,label:fact.label,fullLabel:fact.fullLabel,iconUrl:fact.iconUrl,unit:fact.definitionUnit,aggregation:fact.aggregation,
    });
    const id = fact.componentId??fact.segment??fact.activityId;
    if (!grouped.has(id)) grouped.set(id,{name:fact.componentName,componentId:fact.componentId,metrics:Object.create(null)});
    const metrics=grouped.get(id).metrics;
    metrics[fact.key] = Object.hasOwn(metrics,fact.key) ? null : {value,metricId:fact.metricId,occasionId:fact.occasionId,
      label:fact.label,iconUrl:fact.iconUrl,unit:fact.definitionUnit,aggregation:fact.aggregation};
  }
  const rows=activities.map(({id,name,date,type,duration,started_at:startedAt})=>({id,name,date,type,duration,startedAt,metrics:grouped.get(id)?.metrics??{}}));
  const referenceUnits=new Map((reference?.columns??[]).map(column=>[column.definitionId,column.unit]));
  const durationId=facts.find(fact=>fact.key==='duration')?.metricId;
  const durationPolicy=referenceUnits.get(durationId)==='min'?reference?.policies?.[durationId]:null;
  const matchDuration=safeRules(durationPolicy,'game_reference').find(rule=>!rule.history)?.baseline;
  const referenceMinutes=Number.isFinite(matchDuration)&&matchDuration>0?matchDuration:outfieldMatchMinutes;
  const rateReferences=durationId&&facts.some(fact=>fact.segment)&&referenceUnits.size
    ? referenceRates(await rateDefinitions(query,[...referenceUnits.keys()],assignment.teamId),referenceUnits,durationId,reference.policies)
    : new Map();
  const comparisons=(metrics,prior,date,drill=false)=>Object.fromEntries(Object.entries(metrics).flatMap(([key,cell])=>{
    const spec=drill?cell:columns.get(key);
    if (!cell||!spec||hidden.has(cell.metricId)) return [];
    const minutes=metrics.duration?.value;
    const rate=drill&&['m','count'].includes(spec.unit)&&spec.aggregation==='sum';
    const value=rate ? cell.value/(metrics.duration?.occasionId===cell.occasionId?minutes:NaN) : cell.value;
    if (!Number.isFinite(value)) return [];
    const policy=referenceUnits.get(cell.metricId)===spec.unit?reference?.policies?.[cell.metricId]:null;
    // The radar keeps the overall match target, even for non-rate axes like top speed.
    const input={policy,key,value,minutes,matches:prior,date,rate,referenceMinutes,unit:spec.unit,aggregation:spec.aggregation,
      positionId:drill?undefined:reference?.positionId};
    const preferred=athleteComparison(input);
    const exactRate=rate?explicitRate(rateReferences.get(cell.metricId),key,spec.unit,value):null;
    const gameComparison=exactRate??(preferred?.source==='history'?athleteComparison({...input,useHistory:false}):preferred);
    const comparison=preferred?.source==='history'?preferred:gameComparison;
    return [[key,{value,metricId:cell.metricId,iconUrl:cell.iconUrl,unit:rate?`${spec.unit}/min`:spec.unit,label:spec.label,comparison,...(drill?{gameComparison}:{})}]];
  }));
  const withMetrics = ({metrics,id,name,date,type})=>({id,name,date,type,metrics:comparisons(metrics,rows.filter(match=>match.type==='match'&&match.date<date),date)});
  const linkedComponents=[...new Set(facts.map(fact=>fact.componentId).filter(Boolean))];
  const averages=assignment.includeTeamAverage&&selected&&linkedComponents.length
    ? await componentTeamAverages(query,selected.id,assignment.teamId,athleteId,linkedComponents,assignment.withWidgets===true) : new Map();
  const parts = [...new Set(facts.filter(fact=>fact.segment).map(fact=>fact.componentId??fact.segment))].flatMap((id,index)=>{
    const part=grouped.get(id);
    if (!part) return [];
    const metrics=comparisons(part.metrics,rows.filter(row=>row.type==='match'&&row.date<day),day,true);
    for(const [key,metric] of Object.entries(metrics)){
      const average=averages.get(`${part.componentId}:${key}`);
      if(average>0&&Number.isFinite(metric.value/average)){
        metric.teamAverage={baseline:average,percent:metric.value/average*100};
      }
    }
    for(const [key,metric] of Object.entries(metrics)){
      const alias=athleteHistoryMetric(key,metric.unit,'ratio');
      const normalized=alias?.mode==='rate'?metrics[alias.input]:null;
      if(normalized?.unit!==metric.unit)continue;
      const other=metric.comparison||metric.teamAverage||(!normalized.comparison&&!normalized.teamAverage)?alias.input:key;
      // An explicitly selected ID survives even if the default view prefers its alias.
      if(assignment.widgets?.some(w=>w.kind==='radar'&&!w.tablePresentation.widgetHidden&&w.metricIds?.includes(metrics[other].metricId)))
        metrics[other].duplicateAxis=true;
      else delete metrics[other];
    }
    return [{name:part.name??`Drill ${index+1}`,metrics}];
  });
  const daily=Array.from({length:7},(_,index)=>dateBefore(lastDay,index)).filter(date=>date>=earliest).map(date=>{
    const sessions=rows.filter(row=>row.date===date);
    if(sessions.length===1)return withMetrics(sessions[0]);
    const metrics=Object.fromEntries([...columns].flatMap(([key,spec])=>{
      const values=sessions.map(row=>({value:row.metrics[key]?.value,startedAt:row.startedAt})).filter(item=>Number.isFinite(item.value));
      const value=spec.aggregation==='ratio'?dailyRate(sessions,key,spec.unit,formulas.get(key)):aggregateMetric(values,spec.aggregation);
      return Number.isFinite(value)?[[key,{metricId:spec.metricId,label:spec.label,unit:spec.unit,value}]]:[];
    }));
    return {date,metrics:comparisons(metrics,rows.filter(row=>row.type==='match'&&row.date<date),date)};
  });
  const savedColumns=[...columns.values()].sort((a,b)=>{
    const rank=key=>radarMetrics.includes(key)?radarMetrics.indexOf(key):radarMetrics.length;
    return rank(a.key)-rank(b.key)||a.label.localeCompare(b.label);
  }).map(({aggregation,...column})=>{
    // Only return the resulting average. The minutes and input quantities can be hidden.
    if(!assignment.withWidgets||aggregation!=='ratio')return column;
    return {...column,aggregation,rateMeans:{
      daily:dailyRate(rows.filter(row=>row.date>=firstDay&&row.date<=lastDay),column.key,column.unit,formulas.get(column.key)),
      matches:dailyRate(rows.filter(row=>row.type==='match'),column.key,column.unit,formulas.get(column.key)),
    }};
  });
  return {name:assignment.name??athleteTrainingReport.name,reference:reference?.name??null,day,columns:savedColumns,
    teamAverageEnabled:assignment.includeTeamAverage,selectedActivityId:selected?.id??null,
    sessions:rows.filter(row=>row.date===day).map(({id,name,type})=>({id,name,type})),
    daily,matches:rows.filter(row=>row.type==='match').map(withMetrics),parts};
}
