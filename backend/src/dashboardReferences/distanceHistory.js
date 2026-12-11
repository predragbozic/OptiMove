const daysBetween = (start, end) => (Date.parse(end)-Date.parse(start))/86_400_000;

// Dates have already been scoped to the activity's team (or the club-wide calendar).
export function matchCycleOnDate(date, matchDays, daysBefore = 3) {
  if (matchDays.includes(date)) return null;
  const next = matchDays.find(day=>day>date);
  if (!next || daysBetween(date,next)!==daysBefore) return null;
  const previous = matchDays.findLast(day=>day<date);
  return {day:'M-'+daysBefore, length:previous ? daysBetween(previous,next) : null};
}

export async function readHistoryMatchDays(query, workspace, from, through, calendarAllowed, daysBefore = 3) {
  const type=workspace?.dataWorkspaceType;
  if (!['team','club'].includes(type)) return [];
  const team=type==='team';
  const calendarScope=team ? `((e.owner_scope='team' and e.owner_team_id=$2 or
    e.owner_scope='club' and e.owner_club_id=(select club_id from public.teams where id=$2))
    and exists(select 1 from calendar.event_targets x where x.event_id=e.id and x.target_kind='team' and x.target_team_id=$2))`
    : `(e.owner_scope='club' and e.owner_club_id=$2
    and exists(select 1 from calendar.event_targets x where x.event_id=e.id and x.target_kind='club' and x.target_club_id=$2)
    and not exists(select 1 from calendar.event_targets x where x.event_id=e.id and x.target_kind='team'))`;
  const calendar=calendarAllowed ? `union
    select e.day from calendar.events e
    join calendar.event_types t on t.id=e.event_type_id and t.kind='match'
    where e.status='planned' and e.day <= $4::date+$5::integer and ${calendarScope}` : '';
  const {rows}=await query(`
    with matches as materialized (
      select a.occurred_local_date as day from training.activities a
      where a.owner_scope=$1 and ${team?'a.owner_team_id':'a.owner_club_id'}=$2
        and a.lifecycle_state='confirmed' and a.activity_type_key in ('match','friendly_match')
        and a.occurred_local_date <= $4::date+$5::integer
      ${calendar}
    ), days as (
      select day from matches where day >= $3
      union select max(day) from matches where day < $3
    )
    select day::text from days where day is not null order by day`,
    [type,workspace.dataWorkspaceScopeId,from,through,daysBefore]);
  return rows.map(row=>row.day);
}

/**
 * Calculates one athlete's target from canonical, already-authorized session
 * observations. Each observation must pair distance and minutes covering the
 * same portion of the whole session. Dates and timestamps are ISO values.
 */
export function qualifyingHistorySessions(rule, current, sessions, matchDays = []) {
  const isEarlier = session => session.date < current.date ||
    (session.date === current.date && session.startedAt != null && current.startedAt != null &&
      Date.parse(session.startedAt) < Date.parse(current.startedAt));
  const validMeasurement = session => Number.isFinite(session.distance) && session.distance >= 0 &&
    Number.isFinite(session.minutes) && session.minutes > 0;
  const withinMinutes = session => rule.minimum.kind === 'percent'
    ? Number.isFinite(session.duration) && session.duration > 0 && session.minutes <= session.duration &&
      session.minutes * 100 >= session.duration * rule.minimum.value
    : session.minutes >= rule.minimum.value;
  const since = rule.window.kind === 'days'
    ? new Date(Date.parse(current.date) - rule.window.value * 86_400_000).toISOString().slice(0, 10)
    : null;

  const observations = sessions.filter(session => session.athleteId === current.athleteId &&
    session.activityId !== current.activityId && isEarlier(session) &&
    (!since || session.date >= since) &&
    rule.activityTypes.includes(session.activityType));

  // Until the upstream source can resolve duplicates, exclude ambiguous pairs.
  const counts = new Map();
  for (const session of observations) counts.set(session.activityId, (counts.get(session.activityId) ?? 0) + 1);

  const cycles = new Map();
  if(rule.matchCycle)for(const session of observations){
    if(!cycles.has(session.date))cycles.set(session.date,matchCycleOnDate(session.date,matchDays,rule.matchCycle.daysBefore??3));
  }
  const sameCycle = session => {
    if(!rule.matchCycle)return true;
    const cycle=cycles.get(session.date);
    return cycle && (rule.matchCycle.length===null||cycle.length===rule.matchCycle.length);
  };
  const eligible = observations.filter(session => counts.get(session.activityId) === 1 &&
    session.confirmed && validMeasurement(session) && withinMinutes(session) && sameCycle(session));
  eligible.sort((a, b) => b.date.localeCompare(a.date) ||
    ((b.startedAt ? Date.parse(b.startedAt) : 0) - (a.startedAt ? Date.parse(a.startedAt) : 0)) ||
    a.activityId.localeCompare(b.activityId));
  const used = rule.window.kind === 'count' ? eligible.slice(0, rule.window.value) : eligible;
  return {used,cycles};
}

export function calculateDistanceHistory(rule, current, sessions, matchDays = []) {
  const {used,cycles}=qualifyingHistorySessions(rule,current,sessions,matchDays);
  const included = used.map(({activityId, date, name, activityType, minutes, distance}) =>
    ({activityId, date, name, activityType, minutes, distance, ...(rule.matchCycle?{matchCycle:cycles.get(date)}:{})}));
  const sample = { included, required: rule.minimumSessions };
  if (used.length < rule.minimumSessions) return { status: 'insufficientHistory', ...sample };
  const total = used.reduce((sum, session) => ({
    distance: sum.distance + session.distance,
    minutes: sum.minutes + session.minutes,
  }), {distance: 0, minutes: 0});
  const metersPerMinute = total.distance / total.minutes;
  if (!(metersPerMinute > 0)) return { status: 'noPositiveReference', ...sample };
  if (!Number.isFinite(current.minutes) || current.minutes <= 0) {
    return { status: 'missingCurrentMinutes', metersPerMinute, ...sample };
  }
  return { status: 'available', metersPerMinute, target: metersPerMinute * current.minutes, ...sample };
}

export function validDistanceHistory(rule) {
  const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  return rule && Object.keys(rule).every(key => ['activityTypes','window','minimum','minimumSessions','matchCycle','fallbackTargetName'].includes(key)) &&
    (rule.fallbackTargetName===undefined || rule.fallbackTargetName==='game_reference') &&
    Array.isArray(rule.activityTypes) && rule.activityTypes.length === 1 &&
    /^[a-z][a-z0-9_]{1,60}$/.test(rule.activityTypes[0]) &&
    (rule.matchCycle===undefined || rule.matchCycle &&
      Object.keys(rule.matchCycle).every(key=>['daysBefore','length'].includes(key)) &&
      integer(Object.hasOwn(rule.matchCycle,'daysBefore')?rule.matchCycle.daysBefore:3,1,20) &&
      (rule.matchCycle.length===null || integer(rule.matchCycle.length,(rule.matchCycle.daysBefore??3)+1,21))) &&
    ['count','days'].includes(rule.window?.kind) &&
    integer(rule.window.value, 1, rule.window.kind === 'count' ? 30 : 365) &&
    ['percent','minutes'].includes(rule.minimum?.kind) &&
    integer(rule.minimum.value, 1, rule.minimum.kind === 'percent' ? 100 : 240) &&
    integer(rule.minimumSessions, 1, rule.window.kind === 'count' ? rule.window.value : 30);
}

// Use only canonical, effective whole-session measurements, paired within one
// GPS occasion. This deliberately requires activity ownership in the active
// workspace even if the dashboard can display some imported distance elsewhere.
export async function readDistanceHistory(query, workspace, metricId, keys, from, through) {
  if (!['team','club'].includes(workspace?.dataWorkspaceType)) return [];
  const team = workspace.dataWorkspaceType === 'team';
  const {rows} = await query(`
    with sessions as materialized (
      select a.id, a.occurred_local_date, a.started_at, a.name,
             extract(epoch from a.ended_at-a.started_at)/60 as duration
      from training.activities a
      where a.owner_scope=$1 and ${team ? 'a.owner_team_id' : 'a.owner_club_id'}=$2
        and a.occurred_local_date between $3 and $4 and a.lifecycle_state='confirmed'
        and exists (select 1 from training.activity_participants p where p.activity_id=a.id
          and p.merge_status='canonical' and p.athlete_id=any($5::uuid[]) and (a.id=any($8::uuid[]) or training.effective_activity_type(p.id)=$7))
    )
    select a.id as "activityId", a.occurred_local_date::text as date, a.started_at as "startedAt",
           a.name, training.effective_activity_type(r.canonical_participant_id) as "activityType", r.athlete_id as "athleteId",
           a.duration::float8 as duration,
           max(case when v.metric_definition_id=$6 and v.unit_at_capture='m' then v.value_numeric end)::float8 as distance,
           max(case when (source.source_metric_key='athlete_session.total_time' or definition.owner_scope='system' and definition.key='duration')
             then case v.unit_at_capture when 's' then v.value_numeric/60 when 'min' then v.value_numeric end end)::float8 as minutes
    from sessions a
    cross join lateral training.canonical_activity_results(a.id) r
    join training_load.metric_values v on v.occasion_id=(r.detail->>'occasionId')::uuid
       and v.metric_definition_id=(r.detail->>'metricDefinitionId')::uuid
    join training_load.metric_definitions definition on definition.id=v.metric_definition_id
    join training_load.metric_measurement_occasions occasion on occasion.id=v.occasion_id
    join training_load.metric_event_participants participant on participant.id=occasion.event_participant_id and participant.athlete_id=r.athlete_id
    join training_load.metric_events event on event.id=participant.event_id and event.scope_level='session'
      and event.owner_scope=$1 and ${team ? 'event.owner_team_id' : 'event.owner_club_id'}=$2
    left join training_load.metric_value_source_provenance provenance on provenance.metric_value_id=v.id
    left join training_load.source_metric_definition_versions version on version.id=provenance.source_metric_version_id
    left join training_load.source_metric_definitions source on source.id=version.source_metric_definition_id and source.source_system='gpexe' and source.api_family='rest_v1'
    where r.canonical_activity_id=a.id and r.athlete_id=any($5::uuid[])
       and (a.id=any($8::uuid[]) or training.effective_activity_type(r.canonical_participant_id)=$7)
       and r.fact_kind='metric_value' and r.detail->>'segmentId' is null and not v.is_derived
       and occasion.entry_method in ('manual','api_import','csv_import')
    group by a.id, a.occurred_local_date, a.started_at, a.name, r.canonical_participant_id, r.athlete_id, a.duration, v.occasion_id
    having count(*) filter (where (source.source_metric_key='athlete_session.total_time' or definition.owner_scope='system' and definition.key='duration'))=1
       and count(*) filter (where v.metric_definition_id=$6)=1`,
    [workspace.dataWorkspaceType,workspace.dataWorkspaceScopeId,from,through,keys.athletes,metricId,keys.type,keys.activities]);
  return rows.map(row => ({...row, startedAt: row.startedAt?.toISOString() ?? null, confirmed:true}));
}
