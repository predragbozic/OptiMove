import { isReferenceRadar, radarReferenceComparable } from './radarReferenceComparison.js';
import { isPlatformAdministrator } from '../authz.js';
import { dashboardNamedAthletesAllowed } from '../trainingLoadDashboardAccess.js';
import { namedReferenceRules } from '../../../frontend/fixed-reference-zones.js';
import { ageOnActivityDate, applyAthleteMetricHistory, evaluateFixedReference, validFixedReferencePolicy } from './fixedThresholds.js';
import { prepareAthleteMetricHistory } from './metricHistory.js';
import { mergeFilters } from '../trainingLoadDashboardQuery.js';
import { nativeSystemReferenceInstalled } from './systemCatalog.js';

export function systemCriteriaActivityId(defaultFilter, requestFilter, widget) {
  return mergeFilters(defaultFilter, requestFilter, widget?.local_filter_override).activityId;
}

export async function attachSystemTableCriteria(query, { req, workspace, widget, result, activityId, shellFilter, useSystemOffer = false, allowResolvedClubOffer = false, componentId }) {
  const offer = useSystemOffer && widget?.display_config?.systemReferenceOffer;
  const bindings = widget?.widget_type === 'table' && (offer
    ? Object.fromEntries(Object.entries(offer.targets).map(([id,targetName]) =>
      [id,{tableId:null,versionId:offer.id,targetName}]))
    : widget.display_config?.tableCriteria);
  const platform = workspace.dataWorkspaceType === 'platform' && isPlatformAdministrator(req.authz);
  const clubPreview = allowResolvedClubOffer && Boolean(offer) && workspace.dataWorkspaceType === 'club';
  if (!bindings || !Object.keys(bindings).length || !(platform || clubPreview)
    || !dashboardNamedAthletesAllowed(req, workspace)) return result;
  const athletes = [...new Set((result?.series ?? []).flatMap(series =>
    (series.data?.current ?? []).map(row => row.athleteId).filter(Boolean)))];
  if (!athletes.length || !await nativeSystemReferenceInstalled(query)) return result;
  const { rows: references } = await query(`select binding.metric_id, coalesce(catalog.name,snapshot.name) as name, snapshot.catalog_version as version,
      snapshot.id as version_id, coalesce(catalog.id,snapshot.id) as table_id, metric.key as metric_key,
      column_info->>'unit' as unit, column_info->>'aggregation' as aggregation, column_info->>'dataLevel' as data_level,
      snapshot.structure->'fixedThresholds'->binding.metric_id::text as policy
    from jsonb_to_recordset($1::jsonb) as binding(metric_id uuid, table_id uuid, version_id uuid)
    join training_load.dashboard_reference_system_templates snapshot
      on snapshot.id=binding.version_id and snapshot.withdrawn_at is null
    left join training_load.system_reference_catalog catalog
      on catalog.id=binding.table_id and not catalog.archived
      and snapshot.id=catalog.published_template_id and snapshot.source_version_id is null
    join training_load.metric_definitions metric on metric.id=binding.metric_id
      and metric.owner_scope='system' and metric.state='active'
    cross join lateral jsonb_array_elements(snapshot.structure->'columns') column_info
    where column_info->>'definitionId'=binding.metric_id::text
      and (catalog.id is not null or ($2 and binding.table_id is null))`,
  [JSON.stringify(Object.entries(bindings).map(([metric_id, binding]) =>
    ({ metric_id, table_id:binding.tableId, version_id:binding.versionId }))),Boolean(offer)]);
  if (!references.length) return result;

  let clubId = shellFilter?.organizationOnly && shellFilter.clubIds?.length === 1 ? shellFilter.clubIds[0] : null;
  if (activityId) {
    const { rows:[activity] } = await query(`select coalesce(a.owner_club_id,t.club_id) as club_id
      from training.activities a left join public.teams t on a.owner_scope='team' and t.id=a.owner_team_id
      where a.id=$1 and a.lifecycle_state<>'superseded' and a.owner_scope in ('club','team')`, [activityId]);
    clubId = activity?.club_id ?? null;
    if (shellFilter?.clubIds?.length && !shellFilter.clubIds.includes(clubId)) clubId = null;
  }
  const {rows: people} = await query(`select a.id, lower(a.gender) as sex, a.birth_date::text as "birthDate",
      extract(year from a.birth_date)::integer as "birthYear", position.id as "positionId", position.sport_id as "sportId"
    from public.athletes a left join public.sport_positions position
      on $2::uuid is not null and position.id=public.athlete_position_in_force(a.id,$2)
      and position.owner_scope='system' and position.archived_at is null
      and exists (select 1 from public.athlete_memberships membership
        where membership.athlete_id=a.id and membership.club_id=$2 and membership.status='active')
      and not exists (select 1 from public.club_position_overrides override
        where override.position_id=position.id and override.club_id=$2 and override.hidden)
    where a.id=any($1::uuid[])`, [athletes, clubId]);
  const profiles = new Map(people.map(person => [person.id, person]));
  const byMetric = new Map(references.map(ref => [ref.metric_id, ref]));
  const historyEntries=!isReferenceRadar(widget)&&!widget.display_config?.tablePresentation?.boracGameRadar
    && ['session','athlete'].includes(widget.group_by)?result.series.flatMap(answer=>{
    const definition=widget.series.find(item=>item.id===answer.seriesId);
    const metricId=definition?.metric_definition_id,reference=byMetric.get(metricId);
    const history=namedReferenceRules(reference?.policy,bindings[metricId]?.targetName)[0]?.history;
    return history?.fallbackTargetName&&definition.data_scope_level==='session'&&answer.data?.current?.length
      ? [{metricId,key:reference.metric_key,unit:reference.unit,aggregation:reference.aggregation,history,rows:answer.data.current}]:[];
  }):[];
  const history=await prepareAthleteMetricHistory(query,workspace,{req,activityId,componentId,shellFilter},historyEntries);
  const series = result.series.map(answer => {
    const definition = widget.series.find(series => series.id === answer.seriesId);
    const metricId = definition?.metric_definition_id;
    const reference = byMetric.get(metricId);
    if (!reference || !answer.data?.current?.length || !validFixedReferencePolicy(reference.policy)
      || !(activityId && (offer || isReferenceRadar(widget)) ? radarReferenceComparable(widget,definition,
        {aggregation:reference.aggregation,dataLevel:reference.data_level},reference.metric_key,bindings[metricId].targetName)
        : reference.aggregation === definition.analytical_aggregation && reference.data_level === definition.data_scope_level)) return answer;
    const rules = namedReferenceRules(reference.policy, bindings[metricId].targetName);
    if (!rules.length) return answer;
    if (rules[0].history?.fallbackTargetName) {
      if(!historyEntries.some(entry=>entry.metricId===metricId))return answer;
      const current=applyAthleteMetricHistory({
        rows:answer.data.current,historyRule:rules[0],policy:reference.policy,metricId,context:history,
        referenceUnit:reference.unit,table:reference.name,version:reference.version,
        profile:row=>{const person=profiles.get(row.athleteId);return {...person,
          age:ageOnActivityDate(person?.birthDate,history?.selected?.date??row.activity?.date??row.tableLabels?.date)};},
      });
      return {...answer,data:{...answer.data,current}};
    }
    if (rules.some(rule => rule.history)) return answer;
    const current = answer.data.current.map(row => {
      if (!row.athleteId || row.conflict || row.unitConflict || row.typeConflict || row.semanticConflict || row.error) return row;
      const person = profiles.get(row.athleteId);
      const date = row.activity?.date ?? row.tableLabels?.date ?? (widget.group_by === 'day' ? row.bucketKey : undefined);
      const evaluated = evaluateFixedReference({ rules, profile:{...person,age:ageOnActivityDate(person?.birthDate,date)},
        value:row.value, unit:row.unit, referenceUnit:reference.unit });
      const singleSessionTotal = reference.aggregation === 'sum' && definition.analytical_aggregation === 'avg';
      if (singleSessionTotal && row.rawCount !== 1) return row;
      const overallRules = offer || isReferenceRadar(widget) ? rules.filter(rule => !Object.keys(rule.when).length) : [];
      const overall = overallRules.length === 1 ? overallRules[0] : null;
      const gameBaseline = overall?.baseline > 0 && row.unit === reference.unit ?
        {value:overall.baseline,unit:reference.unit,tableId:reference.table_id,table:reference.name,
          version:reference.version ?? reference.version_id} : null;
      return {...row,fixedReference:{...evaluated,table:reference.name,version:reference.version,
        ...(gameBaseline ? {gameBaseline} : {})}};
    });
    return {...answer,data:{...answer.data,current}};
  });
  return {...result,series};
}
