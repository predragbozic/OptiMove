import { qualifyingHistorySessions, readHistoryMatchDays } from './distanceHistory.js';
import { resolveDistanceHistoryContext } from './historyAccess.js';

const metrics = {
  duration: ['duration','min','sum'],
  total_distance: ['volume','m','sum'],
  sprint_distance: ['volume','m','sum'],
  hmld_sum: ['volume','m','sum'],
  exp_distance: ['volume','m','sum'],
  total_accelerations_decelerations: ['volume','count','sum'],
  total_burst_brakes: ['volume','count','sum'],
  maximal_running_speed: ['peak','km/h','max'],
  distance_per_minute: ['rate','m/min','ratio','total_distance'],
  hmld_per_minute: ['rate','m/min','ratio','hmld_sum'],
  explosive_distance_per_minute: ['rate','m/min','ratio','exp_distance'],
  sprint_distance_per_minute: ['rate','m/min','ratio','sprint_distance'],
  total_acc_dec_per_minute: ['rate','count/min','ratio','total_accelerations_decelerations'],
  total_burst_brake_per_minute: ['rate','count/min','ratio','total_burst_brakes'],
};

export function athleteHistoryMetric(key, unit, aggregation) {
  const spec = Object.hasOwn(metrics,key) ? metrics[key] : null;
  if (!spec || spec[1]!==unit || spec[2]!==aggregation) return null;
  return {mode:spec[0],unit,aggregation,input:spec[3]??key};
}

const readDaysBefore=(day,n)=>new Date(Date.parse(day)-n*86_400_000).toISOString().slice(0,10);

async function loadFacts(query,scope,selected,athletes,fieldIds,from,types,activityIds=null) {
  const team=scope.dataWorkspaceType==='team';
  const owner=team?'owner_team_id':'owner_club_id';
  const {rows}=await query(`
    with sessions as materialized (
      select a.id,a.occurred_local_date,a.started_at,a.name,extract(epoch from a.ended_at-a.started_at)/60 duration
      from training.activities a
      where a.owner_scope=$1 and a.${owner}=$2 and a.lifecycle_state='confirmed'
        and a.occurred_local_date between $3 and $4
        and ($9::uuid[] is null or a.id=any($9))
        and exists(select 1 from training.activity_participants p where p.activity_id=a.id
          and p.merge_status='canonical' and p.athlete_id=any($5::uuid[])
          and (a.id=$6 or training.effective_activity_type(p.id)=any($7::text[])))
    )
    select a.id as "activityId",a.occurred_local_date::text as date,a.started_at as "startedAt",a.name,
      a.duration::float8 as duration,r.athlete_id as "athleteId",v.occasion_id as "occasionId",
      training.effective_activity_type(r.canonical_participant_id) as "activityType",
      v.metric_definition_id as "fieldId",v.unit_at_capture as unit,v.value_numeric::float8 as value
    from sessions a
    cross join lateral training.canonical_activity_results(a.id) r
    join training_load.metric_values v on v.occasion_id=(r.detail->>'occasionId')::uuid
      and v.metric_definition_id=(r.detail->>'metricDefinitionId')::uuid
    join training_load.metric_definitions d on d.id=v.metric_definition_id and d.current_version_id=v.metric_definition_version_id
    join training_load.metric_measurement_occasions o on o.id=v.occasion_id
    join training_load.metric_event_participants p on p.id=o.event_participant_id and p.athlete_id=r.athlete_id
    join training_load.metric_events e on e.id=p.event_id and e.scope_level='session' and e.owner_scope=$1 and e.${owner}=$2
    where r.canonical_activity_id=a.id and r.athlete_id=any($5::uuid[]) and v.metric_definition_id=any($8::uuid[])
      and r.fact_kind='metric_value' and r.detail->>'segmentId' is null and v.value_numeric is not null
      and (a.id=$6 or training.effective_activity_type(r.canonical_participant_id)=any($7::text[]))
      and o.entry_method in ('manual','api_import','csv_import')
      and (v.aggregation_role='standalone' and v.coverage='not_applicable'
        or v.aggregation_role in ('source_rollup','derived_rollup') and v.coverage='complete')`,
  [scope.dataWorkspaceType,scope.dataWorkspaceScopeId,from,selected.date,athletes,selected.id,types,fieldIds,activityIds]);
  return rows;
}

export function fillHistoricSums(fields, sums) {
  for (const [fieldId, { unit, inputs }] of sums) {
    if (fields.has(fieldId)) continue;
    const values = inputs.map(inputId => fields.get(inputId));
    if (values.every(value => value?.unit === unit && Number.isFinite(value.value))) {
      const value = values.reduce((total, input) => total + input.value, 0);
      if (Number.isFinite(value)) fields.set(fieldId, { value, unit });
    }
  }
}

function indexFacts(facts,durationId,sums,selectedId) {
  const groups=new Map();
  for(const fact of facts){
    const key=JSON.stringify([fact.activityId,fact.athleteId,fact.occasionId]);
    if(!groups.has(key))groups.set(key,{...fact,fields:new Map(),confirmed:true,startedAt:fact.startedAt?.toISOString()??null});
    const {fields}=groups.get(key);
    const value=Number.isFinite(fact.value)&&fact.value>=0?fact.value:null;
    fields.set(fact.fieldId,fields.has(fact.fieldId)?null:{value,unit:fact.unit});
  }
  const athletes=new Map();
  for(const item of groups.values()){
    if (item.activityId !== selectedId) fillHistoricSums(item.fields, sums);
    const minutes=item.fields.get(durationId);
    item.minutes=minutes?.unit==='s'&&minutes.value!==null?minutes.value/60:minutes?.unit==='min'?minutes.value:null;
    if(!athletes.has(item.athleteId))athletes.set(item.athleteId,[]);
    athletes.get(item.athleteId).push(item);
  }
  return athletes;
}

export async function prepareAthleteMetricHistory(query,workspace,request,entries,teamMatches) {
  if(!entries.length)return null;
  const current=await resolveDistanceHistoryContext(query,workspace,request??undefined);
  if(!current?.scope||current.selected.componentId)return current;
  const wanted=entries.map(entry=>athleteHistoryMetric(entry.key,entry.unit,entry.aggregation)).filter(Boolean);
  const keys=[...new Set(['duration',...wanted.map(spec=>spec.input),...entries.map(entry=>entry.key)])];
  const {rows:definitions}=await query(`select d.id,d.key,v.unit,v.calculation from training_load.metric_definitions d
    join training_load.metric_definition_versions v on v.id=d.current_version_id
    where d.owner_scope='system' and d.state='active' and d.key=any($1::text[])`,[keys]);
  const byKey=new Map(definitions.map(definition=>[definition.key,definition]));
  const duration=byKey.get('duration');
  if(!duration||duration.unit!=='min')return current;
  const specs=new Map();
  for(const entry of entries){
    const spec=athleteHistoryMetric(entry.key,entry.unit,entry.aggregation);
    if(!spec)continue;
    const def=byKey.get(entry.key), input=byKey.get(spec.input);
    if(def?.id!==entry.metricId||def.unit!==spec.unit||!input)continue;
    if(spec.mode==='rate'&&(def.calculation?.kind!=='ratio'||def.calculation.scale!==1
      || def.calculation.inputs?.length!==2||def.calculation.inputs[0]!==input.id||def.calculation.inputs[1]!==duration.id
      || input.unit!==spec.unit.split('/')[0]))continue;
    specs.set(entry.metricId,{...spec,inputId:input.id,inputUnit:input.unit});
  }
  const athletes=teamMatches?.athleteIds ?? [...new Set(entries.flatMap(entry=>entry.rows.map(row=>row.athleteId).filter(Boolean)))];
  if(!specs.size||!athletes.length)return current;
  const rules=entries.map(entry=>entry.history);
  const start=readDaysBefore(current.selected.date,Math.max(...rules.map(rule=>rule.window.kind==='days'?rule.window.value:365)));
  const types=[...new Set(rules.flatMap(rule=>rule.activityTypes))];
  const sums = new Map();
  const sumKeys = new Set(['hmld_sum', 'exp_distance', 'total_accelerations_decelerations', 'total_burst_brakes']);
  const fieldIds = new Set([duration.id, ...[...specs.values()].map(spec => spec.inputId)]);
  for (const definition of definitions) {
    if (!fieldIds.has(definition.id) || !sumKeys.has(definition.key) || definition.calculation?.kind !== 'sum') continue;
    const inputs = definition.calculation.inputs;
    if (!Array.isArray(inputs) || inputs.length < 2 || new Set(inputs).size !== inputs.length
      || inputs.some(input => !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input))) continue;
    sums.set(definition.id, { unit: definition.unit, inputs });
    for (const input of inputs) fieldIds.add(input);
  }
  const facts = await loadFacts(query, current.scope, current.selected, athletes, [...fieldIds], start, types,teamMatches?.activityIds);
  const days=new Map();
  if(facts.length)for(const before of new Set(rules.flatMap(rule=>rule.matchCycle?[rule.matchCycle.daysBefore??3]:[]))){
    days.set(before,await readHistoryMatchDays(query,current.scope,start,current.selected.date,current.calendarAllowed,before));
  }
  return {...current,specs,byAthlete:indexFacts(facts,duration.id,sums,current.selected.id),days};
}

export function evaluateAthleteMetricSample(history,context,metricId,row) {
  const spec=context?.specs?.get(metricId);
  const unavailable={included:[],required:history.minimumSessions};
  if(!context?.scope||!context.selected||context.selected.componentId)return {status:'historyScopeUnavailable',...unavailable};
  if(!spec)return {status:'noComparableMetric',...unavailable};
  const participation=(context.byAthlete.get(row.athleteId)??[]).filter(item=>Number.isFinite(item.minutes)&&item.minutes>0)
    .map(item=>({...item,distance:item.minutes}));
  const current=participation.filter(item=>item.activityId===context.selected.id);
  const observed=current[0]?.fields.get(spec.inputId);
  const verified=current.length===1&&row.rawCount===1&&observed?.unit===spec.inputUnit&&observed.value===row.value?current[0]:null;
  const {used:recent,cycles}=qualifyingHistorySessions(history,{
    activityId:context.selected.id,date:context.selected.date,athleteId:row.athleteId,startedAt:context.selected.startedAt,
  },participation,context.days.get(history.matchCycle?.daysBefore??3)??[]);
  const used=recent.flatMap(item=>{
    if(spec.mode==='duration')return [item];
    const measured=item.fields.get(spec.inputId);
    return measured?.unit===spec.inputUnit&&Number.isFinite(measured.value)?[{...item,distance:measured.value}]:[];
  });
  const included=used.map(({activityId,date,name,activityType,minutes,distance})=>({
    activityId,date,...(context.includeDescriptions?{name}:{}),activityType,minutes,value:distance,unit:spec.mode==='rate'?spec.inputUnit:spec.unit,
    ...(history.matchCycle?{matchCycle:cycles.get(date)}:{}),
  }));
  const sample={included,required:history.minimumSessions,unit:spec.unit};
  if(used.length<history.minimumSessions)return {status:'insufficientHistory',...sample};
  const value=used.reduce((sum,item)=>sum+item.distance,0);
  const minutes=used.reduce((sum,item)=>sum+item.minutes,0);
  const average=value/used.length;
  if(spec.mode==='volume'&&(!verified||!(verified.minutes>0)))return {status:'missingCurrentMinutes',...sample};
  const rate=value/minutes;
  const target=spec.mode==='volume'?rate*verified.minutes:spec.mode==='rate'?rate:average;
  return Number.isFinite(target)&&target>0?{status:'available',target,...sample}
    :{status:'noPositiveReference',...sample};
}
