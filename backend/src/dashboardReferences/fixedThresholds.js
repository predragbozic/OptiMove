import { isReferenceRadar } from './radarReferenceComparison.js';
import { referenceTableVisible } from './distribution.js';
import {calculateDistanceHistory,readDistanceHistory,readHistoryMatchDays,validDistanceHistory} from './distanceHistory.js';
import { evaluateAthleteMetricSample, prepareAthleteMetricHistory } from './metricHistory.js';
import { referenceUuid } from './contract.js';
import { FIXED_ZONE_TONES, fixedZoneBands, fixedZoneForValue, fixedZoneIssues, namedReferenceRules } from '../../../frontend/fixed-reference-zones.js';

const selectors = ['sportId', 'positionId', 'birthYear', 'sex', 'age'];
const tones = new Set(FIXED_ZONE_TONES);
const number = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e15;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const equal = (left, right) => typeof left === 'string' && typeof right === 'string'
  ? left.toLowerCase() === right.toLowerCase() : left === right;

function validSelector(key, value) {
  if (key === 'age') return object(value) && Object.keys(value).every(field=>['min','max'].includes(field))
    && (value.min !== undefined || value.max !== undefined)
    && [value.min,value.max].every(bound=>bound===undefined||Number.isInteger(bound)&&bound>=0&&bound<=120)
    && (value.min??0)<=(value.max??120);
  if (key === 'sportId' || key === 'positionId') return referenceUuid(value);
  if (key === 'birthYear') return Number.isInteger(value) && value >= 1900 && value <= 2200;
  return typeof value === 'string' && /^[a-z][a-z_-]{0,29}$/.test(value);
}

export function ageOnActivityDate(birth, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || date < birth) return undefined;
  return Number(date.slice(0,4))-Number(birth.slice(0,4))-(date.slice(5)<birth.slice(5)?1:0);
}

const matchesProfile = (rule, profile) => Object.entries(rule.when).every(([key, expected]) => key==='age'
  ? Number.isInteger(profile?.age)&&profile.age>=(expected.min??0)&&profile.age<=(expected.max??120)
  : equal(profile?.[key],expected));

const selectorsOverlap = (key, left, right) => key==='age'
  ? (left.min??0)<=(right.max??120)&&(right.min??0)<=(left.max??120)
  : equal(left,right);

// A boundary belongs to the zone that starts at that value. An open end is null.
export function validFixedReferenceRules(rules) {
  if (!Array.isArray(rules) || rules.length > 100) return false;
  return rules.every(rule => {
    if (!object(rule) || !Object.keys(rule).every(key => ['when', 'baseline', 'zones'].includes(key))
      || !object(rule.when) || !number(rule.baseline) || rule.baseline <= 0
      || !Array.isArray(rule.zones) || !rule.zones.length || rule.zones.length > 20) return false;
    if (!Object.entries(rule.when).every(([key, value]) => selectors.includes(key) && validSelector(key, value))) return false;
    for (const zone of rule.zones) {
      if (!object(zone) || !Object.keys(zone).every(key => ['lower', 'upper', 'lowerInclusive', 'upperInclusive', 'exact', 'label', 'tone'].includes(key))
        || typeof zone.label !== 'string' || !zone.label.trim() || zone.label.length > 80 || !tones.has(zone.tone)) return false;
    }
    return !fixedZoneIssues(rule.zones).length;
  }) && rules.every((rule, index) => !rules.slice(index + 1).some(other => {
    const keys = Object.keys(rule.when);
    // Equal-specificity rules overlap whenever all shared selectors agree.
    return keys.length === Object.keys(other.when).length
      && keys.every(key => !Object.hasOwn(other.when, key) || selectorsOverlap(key,other.when[key],rule.when[key]));
  }));
}

export function validFixedReferencePolicy(policy) {
  if (Array.isArray(policy)) return policy.length > 0 && validFixedReferenceRules(policy);
  if (!object(policy) || Object.keys(policy).length !== 2 || !Array.isArray(policy.sharedZones)
    || !Array.isArray(policy.targets) || policy.targets.length > 100
    || !policy.targets.every(target=>object(target)&&/^[a-z][a-z0-9_]{0,29}$/.test(target.name ?? ''))
    || policy.sharedZones.length && !validFixedReferenceRules([{when:{},baseline:100,zones:policy.sharedZones}])) return false;
  const names = new Set(policy.targets.map(target=>target.name));
  return [...names].every(name=>{
    const rules=namedReferenceRules(policy,name);
    if (!rules.some(rule=>rule.history)) return validFixedReferenceRules(rules);
    const [rule]=rules;
    return rules.length===1 && object(rule.when) && !Object.keys(rule.when).length &&
      rule.baseline===null && validDistanceHistory(rule.history) &&
      (!rule.history.fallbackTargetName || (name!==rule.history.fallbackTargetName &&
        namedReferenceRules(policy,rule.history.fallbackTargetName).length>0 &&
        validFixedReferenceRules(namedReferenceRules(policy,rule.history.fallbackTargetName)))) &&
      validFixedReferenceRules([{when:{},baseline:100,zones:rule.zones}]);
  });
}

export function resolveFixedTarget(rules, profile) {
  const matching = rules.filter(rule => matchesProfile(rule,profile));
  matching.sort((a,b)=>Object.keys(b.when).length-Object.keys(a.when).length);
  if (matching[1] && Object.keys(matching[1].when).length === Object.keys(matching[0].when).length) return null;
  return matching[0] ?? null;
}

export function evaluateFixedReference({ rules, profile, value, unit, referenceUnit }) {
  if (!number(value) || !referenceUnit || unit !== referenceUnit) return { status: 'incompatibleMeasurement' };
  const matching = rules.filter(rule => matchesProfile(rule,profile));
  matching.sort((a, b) => Object.keys(b.when).length - Object.keys(a.when).length);
  const rule = matching[0];
  if (!rule) return { status: 'noMatchingProfile' };
  if (matching[1] && Object.keys(matching[1].when).length === Object.keys(rule.when).length) return { status: 'ambiguousReference' };
  const bands = fixedZoneBands(rule.zones, rule.baseline);
  const zone = fixedZoneForValue(bands, value);
  return { status: zone ? 'matched' : 'outsideZones', baseline: rule.baseline, percent: value / rule.baseline * 100, unit, zone, bands };
}

export function applyAthleteMetricHistory({rows,historyRule,policy,metricId,context,profile,referenceUnit,table,version}) {
  return rows.map(row=>{
    if(!row.athleteId||row.conflict||row.unitConflict||row.typeConflict||row.semanticConflict||row.error||row.unit!==referenceUnit)return row;
    const sample=evaluateAthleteMetricSample(historyRule.history,context,metricId,row);
    const fromHistory=sample.status==='available';
    const rules=fromHistory ? [{when:{},baseline:sample.target,zones:historyRule.zones}]
      : namedReferenceRules(policy,historyRule.history.fallbackTargetName);
    const evaluation=evaluateFixedReference({rules,profile:profile(row),value:row.value,unit:row.unit,referenceUnit});
    return {...row,fixedReference:{...evaluation,table,version,history:{...sample,
      source:fromHistory?'athleteHistory':Number.isFinite(evaluation.baseline)?'fixedFallback':'unavailable',
      ...(fromHistory?{}:{fallbackReason:sample.status}),
    }}};
  });
}

export async function attachFixedReferenceResults(query, widget, result, clubId, workspace, calendarAllowed, selectedTeamId = null, historyContext = null) {
  const bindings = widget.widget_type === 'table' && widget.display_config?.tableCriteria;
  if (!clubId || !bindings || !result) return result;
  const profiles = new Map();
  const athleteIds = [...new Set(result.series.flatMap(series => (series.data?.current ?? []).map(row => row.athleteId).filter(Boolean)))];
  if (athleteIds.length) {
    const people = await query(`select a.id, lower(a.gender) as sex, extract(year from a.birth_date)::integer as "birthYear",a.birth_date::text as "birthDate",
        position.id as "positionId", position.sport_id as "sportId"
      from public.athletes a
      left join public.sport_positions position on position.id=public.athlete_position_in_force(a.id,$2)
      where a.id=any($1::uuid[])`, [athleteIds, clubId]);
    for (const person of people.rows) profiles.set(person.id, person);
  }
  const {rows:references}=await query(`select binding.metric_id,t.id,t.club_id,to_jsonb(t)->>'owner_team_id' as owner_team_id,
      t.name,v.version,c.unit,c.aggregation,c.data_level,d.key,v.fixed_thresholds->binding.metric_id::text as rules
    from jsonb_to_recordset($2::jsonb) as binding(metric_id uuid,table_id uuid,version_id uuid)
    join training_load.dashboard_reference_tables t on t.id=binding.table_id and t.club_id=$1
    join training_load.dashboard_reference_versions v on v.table_id=t.id and v.id=binding.version_id and v.published
    join training_load.dashboard_reference_columns c on c.version_id=v.id and c.definition_id=binding.metric_id
    join training_load.metric_definitions d on d.id=c.definition_id and d.state='active'
    where (d.owner_scope='system' or d.owner_scope='club' and d.owner_club_id=t.club_id)
      and not exists(select 1 from training_load.metric_definition_club_hides h
        where h.club_id=t.club_id and h.metric_definition_id=d.id and h.shown_at is null)`,[clubId,JSON.stringify(Object.entries(bindings)
      .map(([metric_id,binding])=>({metric_id,table_id:binding.tableId,version_id:binding.versionId})))]);
  const byMetric=new Map(references.filter(reference=>validFixedReferencePolicy(reference.rules)&&referenceTableVisible(reference,
    selectedTeamId??(workspace.dataWorkspaceType==='team'?workspace.dataWorkspaceScopeId:null)))
    .map(reference=>[reference.metric_id,reference]));
  const historyEntries=!isReferenceRadar(widget)&&!widget.display_config?.tablePresentation?.boracGameRadar?result.series.flatMap(answer=>{
    const definition=widget.series.find(item=>item.id===answer.seriesId);
    const metricId=definition?.metric_definition_id,reference=byMetric.get(metricId);
    const history=namedReferenceRules(reference?.rules,bindings[metricId]?.targetName)[0]?.history;
    return history?.fallbackTargetName&&definition.data_scope_level==='session'
      && ['athlete','session'].includes(widget.group_by)&&answer.data?.current?.length?
        [{metricId,key:reference.key,unit:reference.unit,aggregation:reference.aggregation,history,rows:answer.data.current}]:[];
  }):[];
  const context=await prepareAthleteMetricHistory(query,workspace,historyContext,historyEntries);
  const series = await Promise.all(result.series.map(async answer => {
    const definition=widget.series.find(item=>item.id===answer.seriesId);
    const metricId=definition?.metric_definition_id,reference=byMetric.get(metricId);
    if(!reference||!answer.data?.current?.length)return answer;
    const rules=namedReferenceRules(reference.rules,bindings[metricId].targetName);
    if(!rules.length)return answer;
    const overallRules = (widget.display_config.tablePresentation?.boracGameRadar || widget.display_config.tablePresentation?.gameRadarOnly || widget.display_config.tablePresentation?.componentRadar)
      ? rules.filter(rule => !rule.history && Object.keys(rule.when).length === 0)
      : [];
    const overallBaseline = overallRules.length === 1 ? overallRules[0].baseline : null;
    if (rules[0].history?.fallbackTargetName) {
      if(!historyEntries.some(entry=>entry.metricId===metricId))return answer;
      const current=applyAthleteMetricHistory({
        rows:answer.data.current,historyRule:rules[0],policy:reference.rules,metricId,context,
        profile:row=>{const person=profiles.get(row.athleteId);return {...person,
          age:ageOnActivityDate(person?.birthDate,context?.selected?.date??row.activity?.date??row.tableLabels?.date)};},
        referenceUnit:reference.unit,table:reference.name,version:reference.version,
      });
      return {...answer,data:{...answer.data,current}};
    }
    if (rules[0].history) {
      const history=rules[0].history;
      const current=answer.data.current.filter(row=>row.athleteId&&row.activity?.date&&
        !row.conflict&&!row.unitConflict&&!row.typeConflict&&!row.semanticConflict&&!row.error);
      if (widget.group_by!=='session'||definition.data_scope_level!=='session'||reference.unit!=='m'||!current.length) return answer;
      const dates=current.map(row=>row.activity.date).sort();
      const from=new Date(Date.parse(dates[0])-(history.window.kind==='days'?history.window.value:365)*86_400_000).toISOString().slice(0,10);
      const observations=await readDistanceHistory(query,workspace,metricId,{
        athletes:[...new Set(current.map(row=>row.athleteId))],
        activities:[...new Set(current.map(row=>row.bucketKey))],
        type:history.activityTypes[0],
      },from,dates.at(-1));
      const matchDays=history.matchCycle&&observations.length?await readHistoryMatchDays(query,workspace,from,dates.at(-1),calendarAllowed,history.matchCycle.daysBefore??3):[];
      const usable=new Set(current);
      return {...answer,data:{...answer.data,current:answer.data.current.map(row=>{
        if(!usable.has(row))return row;
        const facts=observations.filter(item=>item.activityId===row.bucketKey&&item.athleteId===row.athleteId);
        const fact=row.rawCount===1&&facts.length===1&&facts[0].distance===row.value?facts[0]:null;
        const sample=calculateDistanceHistory(history,{activityId:row.bucketKey,athleteId:row.athleteId,
          date:row.activity.date,startedAt:fact?.startedAt,minutes:fact?.minutes},observations,matchDays);
        const evaluated=sample.status==='available'?evaluateFixedReference({
          rules:[{when:{},baseline:sample.target,zones:rules[0].zones}],
          value:row.value,unit:row.unit,referenceUnit:reference.unit
        }):{};
        return {...row,fixedReference:{...evaluated,status:evaluated.status??sample.status,history:sample,table:reference.name,version:reference.version}};
      })}};
    }
    if (Array.isArray(reference.rules)&&(reference.aggregation!==definition.analytical_aggregation||
      reference.data_level!==definition.data_scope_level)) return answer;
    return { ...answer, data: { ...answer.data, current: answer.data.current.map(row => {
      if (!row.athleteId || row.conflict || row.unitConflict || row.typeConflict || row.semanticConflict || row.error) return row;
      const profile=profiles.get(row.athleteId);
      const date=row.activity?.date??row.tableLabels?.date??(widget.group_by==='day'?row.bucketKey:undefined);
      const evaluated = evaluateFixedReference({ rules, profile:{...profile,age:ageOnActivityDate(profile?.birthDate,date)}, value:row.value, unit:row.unit, referenceUnit:reference.unit });
      const gameBaseline = Number.isFinite(overallBaseline) && overallBaseline > 0 && row.unit === reference.unit
        ? {value:overallBaseline, unit:reference.unit, tableId:reference.id, table:reference.name, version:reference.version}
        : undefined;
      return { ...row, fixedReference:{ ...evaluated, table:reference.name, version:reference.version, gameBaseline } };
    }) } };
  }));
  return { ...result, series };
}
