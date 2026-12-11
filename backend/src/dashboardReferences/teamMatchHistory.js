import { dashboardNamedAthletesAllowed } from '../trainingLoadDashboardAccess.js';
import { resolveDistanceHistoryContext } from './historyAccess.js';
import { prepareAthleteMetricHistory } from './metricHistory.js';

const matchMinutes = 97;
const minimumMatches = 3;
const history = { activityTypes: ['match'], window: { kind: 'count', value: 5 } };

export function teamMatchMetric(roster, measurements, spec) {
  if (!roster.length || roster.some(player => !player.position)) return null;
  if (new Set(roster.map(player => player.athleteId)).size !== roster.length) return null;
  const minutesFor = player => measurements.get(player.athleteId)?.minutes;
  const keepers = roster.filter(player => player.position === 'keeper');
  const outfield = roster.filter(player => player.position === 'outfield');
  if (!keepers.length || keepers.some(player => !(minutesFor(player) > 0))) return null;
  const clock = keepers.reduce((sum, player) => sum + minutesFor(player), 0);
  if (clock < 90 || clock > 110) return null;
  let minutes = 0;
  let total = 0;
  for (const player of outfield) {
    const fact = measurements.get(player.athleteId);
    const metric = fact?.fields.get(spec.inputId);
    if (!fact || !(fact.minutes > 0) || fact.minutes > clock * 1.02
      || metric?.unit !== spec.inputUnit || !Number.isFinite(metric.value)) continue;
    minutes += fact.minutes;
    total += metric.value;
  }
  if (minutes < 9 * clock || minutes > 10.2 * clock) return null;
  return total / minutes * (spec.mode === 'volume' ? matchMinutes : 1);
}

export async function attachTeamMatchHistory(query, {req, workspace, widget, result, effective, shellFilter, enabled}) {
  const settings = widget?.display_config?.tablePresentation;
  if (!enabled || !settings?.gameRadarOnly || settings.componentRadar
    || !effective?.activityId || effective.componentId || effective.athleteIds?.length || shellFilter?.athleteIds?.length
    || !dashboardNamedAthletesAllowed(req, workspace)) return result;
  const entries = result.series.flatMap(answer => {
    const series = widget.series.find(item => item.id === answer.seriesId);
    if (!series?.metric_definition_id || series.data_scope_level !== 'session' || series.source_connection_id
      || !answer.data?.current?.some(row => row.athleteId && row.fixedReference?.gameBaseline)) return [];
    return [{ metricId: series.metric_definition_id, seriesId: series.id, aggregation: series.analytical_aggregation }];
  });
  if (!entries.length) return result;
  const request = { req, activityId: effective.activityId, shellFilter };
  const context = await resolveDistanceHistoryContext(query, workspace, request);
  if (context?.scope?.dataWorkspaceType !== 'team') return result;
  const team = context.scope.dataWorkspaceScopeId;
  const {rows: roster} = await query(`
    with current_match as (
      select id,started_at from training.activities
      where id=$1 and owner_scope='team' and owner_team_id=$2
        and lifecycle_state='confirmed' and activity_type_key='match' and started_at is not null
    ), selected as (
      select id,started_at from current_match
      union all
      (select a.id,a.started_at from training.activities a cross join current_match c
       where a.owner_scope='team' and a.owner_team_id=$2 and a.lifecycle_state='confirmed'
         and a.activity_type_key='match' and a.started_at<c.started_at
         and a.started_at>=c.started_at-interval '365 days'
       order by a.started_at desc,a.id limit 5)
    )
    select a.id as "activityId", p.athlete_id as "athleteId",
      case when position.owner_scope='system' and lower(position.name)='goalkeeper' then 'keeper'
           when position.owner_scope='system' and lower(position.name) in
             ('centre back','full back','midfielder','winger','forward') then 'outfield' end as position
    from selected a
    join public.teams t on t.id=$2
    join training.activity_participants p on p.activity_id=a.id and p.merge_status='canonical'
      and p.participation_status in ('participated','partial','modified','stopped')
    left join lateral (
      select ap.position_id from public.athlete_positions ap where ap.athlete_id=p.athlete_id
        and ap.club_id=t.club_id and ap.set_at<=a.started_at order by ap.seq desc limit 1
    ) assignment on true
    left join public.sport_positions position on position.id=assignment.position_id
    `, [effective.activityId,team]);
  const byMatch = new Map();
  for (const player of roster) {
    if (!byMatch.has(player.activityId)) byMatch.set(player.activityId, []);
    byMatch.get(player.activityId).push(player);
  }
  if (!byMatch.has(effective.activityId) || byMatch.size <= minimumMatches) return result;
  if (byMatch.get(effective.activityId).some(player => !player.position)) return result;
  const {rows: definitions} = await query(`select d.id,d.key,v.unit,v.daily_aggregation_method as aggregation from training_load.metric_definitions d
    join training_load.metric_definition_versions v on v.id=d.current_version_id
    where d.id=any($1::uuid[]) and d.owner_scope='system' and d.state='active'`, [entries.map(entry => entry.metricId)]);
  const byId = new Map(definitions.map(definition => [definition.id, definition]));
  const wanted = entries.flatMap(entry => {
    const definition = byId.get(entry.metricId);
    if (!definition) return [];
    const aggregation = entry.aggregation === 'avg' && definition.aggregation === 'sum' ? 'sum' : entry.aggregation;
    return [{...entry,aggregation,key:definition.key,unit:definition.unit,history}];
  });
  const data = await prepareAthleteMetricHistory(query, workspace, request, wanted, {
    athleteIds: [...new Set(roster.map(player => player.athleteId))], activityIds: [...byMatch.keys()],
  });
  if (!data?.byAthlete) return result;
  const facts = new Map();
  for (const items of data.byAthlete.values()) for (const fact of items) {
    if (!facts.has(fact.activityId)) facts.set(fact.activityId,new Map());
    const players = facts.get(fact.activityId);
    players.set(fact.athleteId,players.has(fact.athleteId) ? null : fact);
  }
  const seriesHistory = new Map();
  for (const entry of wanted) {
    const spec = data.specs.get(entry.metricId);
    if (spec?.mode !== 'volume' && spec?.mode !== 'rate') continue;
    const currentFacts = facts.get(effective.activityId) ?? new Map();
    const answer = result.series.find(item => item.seriesId === entry.seriesId);
    const visible = new Map(answer.data.current.filter(row => row.athleteId && row.unit === spec.unit
      && Number.isFinite(row.value) && !row.conflict && !row.unitConflict && !row.typeConflict && !row.semanticConflict && !row.error)
      .map(row => [row.athleteId,row.value]));
    const scopedFacts = new Map([...currentFacts].filter(([athleteId,fact]) => {
      const input = fact?.fields.get(spec.inputId)?.value;
      const value = spec.mode === 'rate' ? input / fact?.minutes : input;
      return Number.isFinite(value) && Math.abs(value-visible.get(athleteId)) < 0.00001;
    }));
    for (const player of byMatch.get(effective.activityId).filter(player => player.position === 'keeper')) {
      if (currentFacts.has(player.athleteId)) scopedFacts.set(player.athleteId,currentFacts.get(player.athleteId));
    }
    const current = teamMatchMetric(byMatch.get(effective.activityId),scopedFacts,spec);
    if (!Number.isFinite(current)) continue;
    const prior = [...byMatch].filter(([id]) => id !== effective.activityId)
      .map(([id,players]) => teamMatchMetric(players,facts.get(id) ?? new Map(),spec)).filter(Number.isFinite);
    if (prior.length < minimumMatches) continue;
    const baseline = prior.reduce((sum,value) => sum + value,0)/prior.length;
    if (baseline > 0 && Number.isFinite(baseline)) seriesHistory.set(entry.seriesId,{current,baseline,unit:spec.unit,matches:prior.length});
  }
  return {...result,series:result.series.map(answer => {
    const matchHistory=seriesHistory.get(answer.seriesId);
    if (!matchHistory) return answer;
    return {...answer,data:{...answer.data,current:answer.data.current.map(row=>({
      ...row,fixedReference:{...row.fixedReference,teamMatchHistory:matchHistory},
    }))}};
  })};
}
