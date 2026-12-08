import { activityReadScopeSqlForWorkspace } from "./trainingActivityAccess.js";
import { SELECTED_CLUB_GPS_RAW_KEYS, SELECTED_CLUB_GPS_FORMULAS } from "./dashboardSelectedClubGps.js";
import { resolveShellCohort, intersectShellAthletes } from './dashboardShellFilter.js';
// Training Load Analysis Dashboard — the real, set-based query engine.
//
// This replaces the disposable-DB design proof's own per-activity N+1
// adapter (feature/training-load-analysis-dashboard-model's test-harness.mjs
// queryMetricSeries()/queryBuiltInSeries()) with a genuine SET-BASED query
// plan: for any date range this request touches, the authorized activity
// set is resolved ONCE, and every canonical Activity/Metrics-Core fact for
// that WHOLE set is fetched in ONE query (a LATERAL join over
// training.canonical_activity_results(), a real `language sql stable`
// function whose body is a handful of recursive CTEs, never a per-row
// loop) — never one query per activity. The two-stage aggregation, no-
// double-count/conflict, and canonical-component-identity logic below is
// ported byte-faithful from the design proof (it was proven correct there
// across 161 tests) — only the FETCHING underneath it changed.
//
// Contract preserved exactly from DASHBOARD_MODEL_REPORT.md (Round 6):
//  - activityId/componentId always intersect with the already-authorized
//    set, never widen it; componentId narrows only component-grain
//    facts, session-level facts (including built-ins) for the SAME
//    parent activity stay visible.
//  - a standalone (non-built-in) day-scope series under an activity/
//    component filter returns zero rows, structurally.
//  - real session/component/day/week/athlete/cohort grain; Stage 1
//    (metric's own daily_aggregation_method) then Stage 2 (the series'
//    own analytical_aggregation).
//  - no-double-count via the real measurement-TARGET state machine
//    (athlete+grain+grainKey+unit); >1 surviving candidate on one target
//    is a real conflict (conflict:true, value:null), never silently
//    summed or dropped.
//  - a historical unit change stays two separate groups (unitConflict),
//    never blended or silently converted.
//  - source_policy genuinely filters (all_with_conflicts/source_connection/
//    manual/api_import/csv_import/derived).
//  - an archived metric's already-bound series keeps reading its full
//    history — nothing here checks metric_definitions.state at query
//    time, only at BINDING time (schema triggers).
import { query } from "./db.js";
import { assertDashboardAggregation, queryRatioBuckets } from "./dashboardRatios.js";
import { athleteOwnParticipationSql } from "./trainingActivityAccess.js";

// How a value an athlete may see was entered (v63): by hand or by an import - never an estimate.
const MEASURED_ENTRY_METHODS = new Set(["manual", "api_import", "csv_import"]);

const RECOGNIZED_DATA_WORKSPACE_TYPES = ["platform", "club", "team", "private_coach", "athlete"];

function requireWorkspaceType(dataWorkspaceType) {
  if (!RECOGNIZED_DATA_WORKSPACE_TYPES.includes(dataWorkspaceType)) {
    throw new Error(`trainingLoadDashboardQuery: dataWorkspaceType must be one of ${RECOGNIZED_DATA_WORKSPACE_TYPES.join("/")} (got ${dataWorkspaceType})`);
  }
}

// ------------------------------------------------------------
// Set-based fetchers — each is ONE query regardless of how many
// activities/metrics/occasions are involved.
// ------------------------------------------------------------

// The authorized activity id set for one date range + workspace +
// (optional) athlete filter — mirrors the real, already-shipped
// GET /api/training-activity list-query's own workspace scoping.
export async function fetchAuthorizedActivityIds({ dataWorkspaceType, dataWorkspaceScopeId, dataWorkspaceUserId, athleteWorkspaceAthleteId, dateFrom, dateTo, athleteIds, organizationFilter }, queryRunner) {
  requireWorkspaceType(dataWorkspaceType);
  const params = [dateFrom, dateTo];
  let scopeSql = "true";
  if (dataWorkspaceType === "club") {
    params.push(dataWorkspaceScopeId);
    scopeSql = `a.owner_scope='club' and a.owner_club_id=$${params.length}`;
  } else if (dataWorkspaceType === "team") {
    params.push(dataWorkspaceScopeId);
    scopeSql = `a.owner_scope='team' and a.owner_team_id=$${params.length}`;
  } else if (dataWorkspaceType === "private_coach") {
    params.push(dataWorkspaceUserId);
    scopeSql = `a.owner_scope='user' and a.owner_user_id=$${params.length}`;
  }
  const organizationSql = dashboardOrganizationSql("a", params, organizationFilter);
  const effectiveAthleteIds = dataWorkspaceType === "athlete" ? [athleteWorkspaceAthleteId] : athleteIds;
  let athleteSql = "true";
  if (effectiveAthleteIds?.length) {
    params.push(effectiveAthleteIds);
    // An athlete's own dashboards: her own participations, never one that exists only because of an estimate.
    const ownSql = dataWorkspaceType === "athlete" ? ` and ${athleteOwnParticipationSql("p.id")}` : "";
    athleteSql = `exists (select 1 from training.activity_participants p where p.activity_id=a.id and p.athlete_id = any($${params.length}::uuid[]) and p.merge_status='canonical'${ownSql})`;
  }
  const r = await queryRunner(
    `select a.id from training.activities a where a.occurred_local_date between $1 and $2 and a.lifecycle_state <> 'superseded' and (${scopeSql}) and (${athleteSql})${organizationSql}`,
    params,
  );
  return r.rows.map((row) => row.id);
}

export function dashboardOrganizationSql(alias, params, selection) {
  const clubs = selection?.clubIds ?? [];
  const teams = selection?.teamIds ?? [];
  if (!clubs.length && !teams.length) return "";
  if (teams.length) {
    const teamParam = params.push(teams);
    const clubCheck = clubs.length ? `and scope_team.club_id=any($${params.push(clubs)}::uuid[])` : "";
    return ` and ${alias}.owner_scope='team' and exists (
      select 1 from public.teams scope_team
      where scope_team.id=${alias}.owner_team_id and scope_team.id=any($${teamParam}::uuid[])
      and coalesce(scope_team.is_active,true) ${clubCheck}
    )`;
  }
  const clubParam = params.push(clubs);
  return ` and ((${alias}.owner_scope='club' and ${alias}.owner_club_id=any($${clubParam}::uuid[]))
    or (${alias}.owner_scope='team' and exists (
      select 1 from public.teams scope_team
      where scope_team.id=${alias}.owner_team_id and scope_team.club_id=any($${clubParam}::uuid[])
      and coalesce(scope_team.is_active,true)
    )))`;
}

async function resolveComponentOwningActivityId(componentId, queryRunner) {
  const r = await queryRunner(`select activity_id from training.activity_components where id = $1`, [componentId]);
  return r.rows[0]?.activity_id ?? null;
}

// Built-in series metadata — read from the catalog (training_load.
// dashboard_builtin_series, v15/v18), never hardcoded in JS. One query
// per batch call (not per widget/series) — the whole catalog is tiny (5
// rows today) and every filter-context in this batch shares the SAME
// result, fetched once by runDashboardBatchQuery and threaded through
// every buildRangeContext call.
async function fetchBuiltinSeriesCatalog(queryRunner) {
  const r = await queryRunner(`select key, value_type, unit from training_load.dashboard_builtin_series`);
  return Object.fromEntries(r.rows.map((row) => [row.key, { valueType: row.value_type, unit: row.unit }]));
}

// ONE query for the WHOLE activity set: activity local date/start instant
// LATERAL-joined with every canonical fact training.canonical_activity_
// results() would produce per activity. This is the single fetch that
// replaces the design proof's own per-activity loop.
async function fetchCanonicalFactsForActivities(activityIds, queryRunner, clubDistance = null, selectedClubActivity = null, organizationFilter = null) {
  if (!activityIds.length && !clubDistance && !selectedClubActivity) return { factRows: [], activityDT: {} };
  // Establish GPS eligibility before traversing the canonical results. The
  // candidate set also verifies each returned fact against its provenance.
  const params = clubDistance ? [activityIds, ...clubDistance] : [activityIds];
  const clubOrganizationSql = clubDistance ? dashboardOrganizationSql("a", params, organizationFilter) : "";
  const clubDistanceCandidates = clubDistance ? `with club_distance as materialized (
       select a.id as activity_id, ep.athlete_id, v.occasion_id, v.metric_definition_id, v.metric_definition_version_id
       from training.activities a
       join public.teams t on t.id=a.owner_team_id and t.club_id=$2 and coalesce(t.is_active,true)
       join training.activity_metric_event_links l on l.activity_id=a.id and l.link_status='confirmed'
       join training_load.metric_events ev on ev.id=l.metric_event_id
         and ev.owner_scope='team' and ev.owner_team_id=a.owner_team_id and ev.scope_level='session'
       join training_load.metric_event_participants ep on ep.event_id=ev.id
       join training_load.metric_measurement_occasions o on o.event_participant_id=ep.id
       join training_load.metric_source_identities si on si.id=o.source_identity_id and si.current_occasion_id=o.id
       join training_load.metric_values v on v.occasion_id=o.id
       join training_load.metric_value_source_provenance p on p.metric_value_id=v.id
       join training_load.source_metric_mapping_activations act on act.id=p.activation_id and act.team_id=a.owner_team_id
       join training_load.metric_source_connections c on c.id=p.metric_source_connection_id
         and c.id=ev.source_connection_id and c.id=si.source_connection_id and c.source_system='gpexe'
       join training_load.source_metric_definition_versions sv on sv.id=p.source_metric_version_id
       join training_load.source_metric_definitions sd on sd.id=sv.source_metric_definition_id
       where a.owner_scope='team' and a.lifecycle_state <> 'superseded'
         and a.occurred_local_date between $3 and $4
         and ($5::uuid is null or a.id=$5)
         and ($6::uuid[] is null or ep.athlete_id=any($6))
         and o.entry_method='api_import' and o.segment_id is null
         and o.superseded_by_occasion_id is null and o.import_conflict_status is null
         and v.value_numeric is not null and not v.is_derived and v.metric_definition_id=any($7::uuid[])
         and sd.source_system='gpexe' and sd.api_family='rest_v1'
         and sd.source_metric_key='athlete_session.total_distance'${clubOrganizationSql}
     )` : "";
  let selectedActivityPredicate = "", selectedGpsPredicate = "false";
  if (selectedClubActivity) {
    const { clubId, activityId, dateFrom, dateTo, organizationFilter } = selectedClubActivity;
    const index = params.length;
    params.push(activityId, dateFrom, dateTo, SELECTED_CLUB_GPS_RAW_KEYS, JSON.stringify(SELECTED_CLUB_GPS_FORMULAS));
    const readScope = activityReadScopeSqlForWorkspace({ type: "club", clubId }, "selected", params);
    const organizationSql = dashboardOrganizationSql("selected", params, organizationFilter);
    selectedActivityPredicate = `or a.id in (
      select selected.id from training.activities selected
      where selected.id=$${index + 1}::uuid and selected.owner_scope='team'
        and selected.lifecycle_state <> 'superseded'
        and selected.occurred_local_date between $${index + 2}::date and $${index + 3}::date
        and ${readScope}${organizationSql}
    )`;
    selectedGpsPredicate = `(
      a.id=$${index + 1}::uuid and r.canonical_activity_id=a.id
      and r.fact_kind='metric_value'
      and r.detail->>'entryMethod'='api_import'
      and r.detail->>'segmentId' is null
      and r.canonical_participant_id=(r.detail->>'aliasParticipantId')::uuid
      and exists (
        select 1 from training.activity_participants ap
        where ap.id=r.canonical_participant_id and ap.activity_id=a.id and ap.athlete_id=r.athlete_id
      )
      and exists (
        select 1 from training_load.metric_definitions m
        join training_load.metric_measurement_occasions o on o.id=(r.detail->>'occasionId')::uuid
        join training_load.metric_event_participants ep on ep.id=o.event_participant_id and ep.athlete_id=r.athlete_id
        join training_load.metric_events e on e.id=ep.event_id and e.owner_scope='team' and e.owner_team_id=a.owner_team_id
        join training.activity_metric_event_links l on l.activity_id=a.id and l.metric_event_id=e.id and l.link_status='confirmed'
        join training_load.metric_source_connections c on c.id=e.source_connection_id and c.source_system='gpexe'
        where m.id=(r.detail->>'metricDefinitionId')::uuid and m.owner_scope='system'
          and o.superseded_by_occasion_id is null and o.import_conflict_status is null
          and (m.key=any($${index + 4}::text[]) and r.detail->>'isDerived'='false'
            or r.detail->>'isDerived'='true' and exists (
              select 1 from training_load.metric_definition_versions formula
              cross join lateral (select $${index + 5}::jsonb->m.key as spec) allowed
              where formula.id=(r.detail->>'metricDefinitionVersionId')::uuid
                and formula.metric_definition_id=m.id
                and r.detail->'computedByRef'->>'formulaVersionId'=formula.id::text
                and formula.calculation->>'kind'=allowed.spec->>0
                and (formula.calculation->>'kind'<>'ratio' or formula.calculation->>'scale'='1')
                and jsonb_array_length(formula.calculation->'inputs')=jsonb_array_length(allowed.spec)-1
                and jsonb_array_length(r.detail->'computedByRef'->'inputValueIds')=jsonb_array_length(allowed.spec)-1
                and (select count(distinct value) from jsonb_array_elements_text(formula.calculation->'inputs'))
                    =jsonb_array_length(allowed.spec)-1
                and not exists (
                  select 1 from jsonb_array_elements_text(formula.calculation->'inputs') with ordinality argument(definition_id,position)
                  where not exists (
                    select 1 from training_load.metric_values input
                    join training_load.metric_definitions definition on definition.id=input.metric_definition_id
                    join training_load.metric_definition_versions capture on capture.id=input.metric_definition_version_id
                    where input.occasion_id=o.id and input.value_numeric is not null and not input.is_derived
                      and input.unit_at_capture is not distinct from capture.unit
                      and definition.owner_scope='system' and definition.id::text=argument.definition_id
                      and input.id::text=r.detail->'computedByRef'->'inputValueIds'->>((argument.position-1)::int)
                      and (case when formula.calculation->>'kind'='ratio'
                        then definition.key=allowed.spec->>(argument.position::int)
                        else (allowed.spec - 0) ? definition.key end)
                  )
                )
            ))
      )
    )`;
  }
  const clubActivityPredicate = clubDistance ? "or a.id in (select activity_id from club_distance)" : "";
  const clubDistancePredicate = clubDistance ? `or (
       r.canonical_activity_id = a.id
       and r.canonical_participant_id = (r.detail->>'aliasParticipantId')::uuid
       and exists (select 1 from training.activity_participants ap where ap.id=r.canonical_participant_id and ap.activity_id=a.id and ap.athlete_id=r.athlete_id)
       and r.fact_kind = 'metric_value'
       and r.detail->>'entryMethod' = 'api_import'
       and r.detail->>'segmentId' is null
       and r.detail->>'isDerived' = 'false'
       and exists (
         select 1 from club_distance d
         where d.activity_id=a.id and d.athlete_id=r.athlete_id
           and d.occasion_id=(r.detail->>'occasionId')::uuid
           and d.metric_definition_id=(r.detail->>'metricDefinitionId')::uuid
           and d.metric_definition_version_id=(r.detail->>'metricDefinitionVersionId')::uuid
       )
     )` : "";
  const selectedOnly = selectedClubActivity ? `not (a.id = any($1::uuid[]) ${clubDistancePredicate})` : "false";
  const r = await queryRunner(
    `${clubDistanceCandidates}
     select a.id as activity_id, a.occurred_local_date::text as local_date, a.started_at, a.name, a.activity_type_key, a.owner_team_id, a.team_name,
            r.canonical_activity_id, r.canonical_participant_id, r.athlete_id, r.fact_kind, r.detail, ${selectedOnly} as selected_only, ${selectedGpsPredicate} as selected_club_gps
     from (
       select a.id, a.occurred_local_date, a.started_at, a.name, a.activity_type_key, a.owner_team_id,
         (select name from public.teams where id = a.owner_team_id) as team_name
       from training.activities a
       where a.id = any($1::uuid[]) ${clubActivityPredicate} ${selectedActivityPredicate}
       offset 0
     ) a
     cross join lateral training.canonical_activity_results(a.id) r
     where a.id = any($1::uuid[]) ${clubDistancePredicate} or ${selectedGpsPredicate}`,
    params,
  );
  const activityDT = {};
  for (const row of r.rows) {
    if (!activityDT[row.activity_id]) {
      activityDT[row.activity_id] = { localDate: row.local_date, startedAt: row.started_at ? row.started_at.toISOString() : null, name: row.name, type: row.activity_type_key, team: row.team_name, teamId: row.owner_team_id };
    }
  }
  return { factRows: r.rows, activityDT };
}

async function fetchOccasionContexts(occasionIds, queryRunner) {
  const uniq = [...new Set(occasionIds)];
  if (!uniq.length) return {};
  const r = await queryRunner(
    `select o.id as occasion_id, o.entry_method, e.source_connection_id, e.scope_level as event_scope_level, e.occurred_instant as event_instant
     from training_load.metric_measurement_occasions o
     join training_load.metric_event_participants ep on ep.id = o.event_participant_id
     join training_load.metric_events e on e.id = ep.event_id
     where o.id = any($1::uuid[])`,
    [uniq],
  );
  return Object.fromEntries(r.rows.map((row) => [row.occasion_id, {
    // Read by resolveFactsToRows for the manual/api_import/csv_import
    // source policies; without it those policies matched no session or
    // component fact at all.
    entryMethod: row.entry_method,
    sourceConnectionId: row.source_connection_id,
    eventScopeLevel: row.event_scope_level,
    eventInstant: row.event_instant ? row.event_instant.toISOString() : null,
  }]));
}

async function fetchVersionInfo(versionIds, queryRunner, definitionIds = []) {
  const uniq = [...new Set(versionIds)];
  if (!uniq.length && !definitionIds.length) return {};
  // J21: v77's calculation is read through the whole row, so a database before v77 reads every version as not calculated.
  const r = await queryRunner(
    `select v.id, v.metric_definition_id, v.unit, (select current_version_id from training_load.metric_definitions d where d.id=v.metric_definition_id)=v.id as is_current,
            to_jsonb(v.*)->'calculation' as calculation, daily_aggregation_method, value_type,
            coalesce(to_jsonb(v.*) -> 'calculation', 'null'::jsonb) <> 'null'::jsonb as calculated
       from training_load.metric_definition_versions v where id = any($1::uuid[])
         or id in (select current_version_id from training_load.metric_definitions where id=any($2::uuid[]))`,
    [uniq, definitionIds],
  );
  return Object.fromEntries(r.rows.map((row) => [row.id, { ...row, dailyAggregationMethod: row.daily_aggregation_method, valueType: row.value_type, calculated: row.calculated === true }]));
}

// J21 (C141-C148): a calculated variable's own value - OptiMove's sum of its inputs, written beside them as a derived_rollup
// (v3 binds a formula reference to that role) - is the variable's only value, so a series of it reads it under every
// aggregation-role policy. Any other derived_rollup value keeps the policy's rule.
function isCalculatedValue(isDerived, aggregationRole, ver) {
  return isDerived === true && aggregationRole === "derived_rollup" && ver?.calculated === true;
}

// One query for EVERY session_count/last_session_date built-in request in
// this batch, across the WHOLE authorized activity set — never per
// activity.
async function fetchActivityParticipantRows(activityIds, queryRunner) {
  if (!activityIds.length) return [];
  const r = await queryRunner(
    `select p.athlete_id, a.id as activity_id, a.occurred_local_date::text as local_date
     from training.activity_participants p join training.activities a on a.id = p.activity_id
     where a.id = any($1::uuid[]) and a.lifecycle_state <> 'superseded' and p.merge_status = 'canonical'`,
    [activityIds],
  );
  return r.rows;
}

// ONE query per DISTINCT metric definition id needing a standalone
// day-scope fetch in this batch — never one query per widget. `metricIds`
// is deduplicated by the caller (buildRangeContext) before this is
// called, and the whole set is fetched together via `= any($...)`.
async function fetchDayLevelFactsForMetrics(metricIds, { dataWorkspaceType, dataWorkspaceScopeId, dataWorkspaceUserId, athleteWorkspaceAthleteId, dateFrom, dateTo, organizationFilter }, queryRunner) {
  if (!metricIds.length) return [];
  requireWorkspaceType(dataWorkspaceType);
  const params = [metricIds, dateFrom, dateTo];
  let scopeSql = "true";
  let athleteSql = "true";
  if (dataWorkspaceType === "athlete") {
    params.push(athleteWorkspaceAthleteId);
    athleteSql = `p.athlete_id = $${params.length}`;
  } else if (dataWorkspaceType === "club") {
    params.push(dataWorkspaceScopeId);
    scopeSql = `ev.owner_scope='club' and ev.owner_club_id=$${params.length}`;
  } else if (dataWorkspaceType === "team") {
    params.push(dataWorkspaceScopeId);
    scopeSql = `ev.owner_scope='team' and ev.owner_team_id=$${params.length}`;
  } else if (dataWorkspaceType === "private_coach") {
    params.push(dataWorkspaceUserId);
    scopeSql = `ev.owner_scope='user' and ev.owner_user_id=$${params.length}`;
  }
  const organizationSql = dashboardOrganizationSql("ev", params, organizationFilter);
  const r = await queryRunner(
    `select v.metric_definition_id, p.athlete_id, ev.occurred_date::text as local_date, ev.occurred_instant as event_instant,
            ev.source_connection_id, o.id as occasion_id, o.entry_method,
            v.metric_definition_version_id, v.value_numeric, v.value_boolean, v.value_text, v.unit_at_capture,
            v.aggregation_role, v.coverage, v.is_derived
     from training_load.metric_events ev
     join training_load.metric_event_participants p on p.event_id = ev.id
     join training_load.metric_measurement_occasions o on o.event_participant_id = p.id
     join training_load.metric_values v on v.occasion_id = o.id
     where ev.scope_level = 'day'
       and v.metric_definition_id = any($1::uuid[])
       and ev.occurred_date between $2 and $3
       and (${scopeSql})
       and (${athleteSql})${organizationSql}
       and o.superseded_by_occasion_id is null
       and o.import_conflict_status is null
       and (o.source_identity_id is null or exists (
         select 1 from training_load.metric_source_identities si where si.id = o.source_identity_id and si.current_occasion_id = o.id
       ))`,
    params,
  );
  const versionInfo = await fetchVersionInfo(r.rows.map((row) => row.metric_definition_version_id), queryRunner);
  return r.rows.map((row) => {
    const ver = versionInfo[row.metric_definition_version_id] || {};
    return {
      metricDefinitionId: row.metric_definition_id,
      athleteId: row.athlete_id, activityId: null, componentKey: null, canonicalComponentId: null,
      grain: "day", grainKey: row.local_date,
      date: row.local_date, startedAt: row.event_instant ? row.event_instant.toISOString() : null,
      occasionId: row.occasion_id, versionId: row.metric_definition_version_id,
      dailyAggregationMethod: ver.dailyAggregationMethod ?? null, valueType: ver.valueType ?? "numeric",
      unit: row.unit_at_capture,
      aggregationRole: row.aggregation_role, coverage: row.coverage,
      entryMethod: row.entry_method, isDerived: row.is_derived,
      calculated: isCalculatedValue(row.is_derived, row.aggregation_role, ver),
      sourceConnectionId: row.source_connection_id ?? null,
      value: row.value_numeric ?? row.value_text ?? row.value_boolean,
    };
  });
}

// ------------------------------------------------------------
// Range context — everything a whole batch of widgets sharing the SAME
// (dateFrom, dateTo, workspace, athleteIds, activityId, componentId)
// needs, fetched ONCE and reused by every series in the batch. This is
// what makes the batch endpoint genuinely set-based: N widgets against
// the SAME range never cost more DB round trips than 1 widget would.
// ------------------------------------------------------------
async function buildRangeContext({ dataWorkspaceType, dataWorkspaceScopeId, dataWorkspaceUserId, athleteWorkspaceAthleteId, athleteIds, dateFrom, dateTo, activityId, componentId, definitionIds = [], clubDistanceMetricIds, selectedClubActivityId, organizationFilter }, dayScopeMetricIds, builtinCatalog, queryRunner) {
  const workspaceArgs = { dataWorkspaceType, dataWorkspaceScopeId, dataWorkspaceUserId, athleteWorkspaceAthleteId, dateFrom, dateTo, athleteIds, organizationFilter };
  let authorizedActivityIds = await fetchAuthorizedActivityIds(workspaceArgs, queryRunner);

  // activityId/componentId ALWAYS intersect with the already-authorized
  // set — never trusted outright, never widening it.
  let resolvedComponentId = null;
  if (componentId) {
    const owningActivityId = await resolveComponentOwningActivityId(componentId, queryRunner);
    if (owningActivityId && authorizedActivityIds.includes(owningActivityId) && (!activityId || owningActivityId === activityId)) {
      authorizedActivityIds = [owningActivityId];
      resolvedComponentId = componentId;
    } else {
      authorizedActivityIds = [];
    }
  } else if (activityId) {
    authorizedActivityIds = authorizedActivityIds.includes(activityId) ? [activityId] : [];
  }

  // Team GPS distance is available to the parent club. Keep the other team
  // activity facts and participant data outside the club dashboard query.
  const clubDistance = dataWorkspaceType === "club" && clubDistanceMetricIds.length && !componentId
    ? [dataWorkspaceScopeId, dateFrom, dateTo, activityId ?? null, athleteIds?.length ? athleteIds : null, clubDistanceMetricIds] : null;
  const selectedClubActivity = dataWorkspaceType === "club" && activityId && activityId === selectedClubActivityId && !componentId
    ? { clubId: dataWorkspaceScopeId, activityId, dateFrom, dateTo, organizationFilter } : null;
  const { factRows, activityDT } = await fetchCanonicalFactsForActivities(authorizedActivityIds, queryRunner, clubDistance, selectedClubActivity, organizationFilter);

  // Build the segment -> canonical component map from the SAME fact rows
  // already fetched (no second round trip) — component_metric_segment_
  // link facts, link_status='confirmed' only (per canonical_activity_
  // results()'s own real SQL).
  const segmentToComponentId = new Map();
  for (const row of factRows) {
    if (row.fact_kind === "component_metric_segment_link") segmentToComponentId.set(row.detail.metricEventSegmentId, row.detail.componentId);
  }

  const metricValueRows = factRows.filter((r) => r.fact_kind === "metric_value");
  const rpeRows = factRows.filter((r) => r.fact_kind === "rpe");
  const occContext = await fetchOccasionContexts(metricValueRows.map((r) => r.detail.occasionId), queryRunner);
  const versionInfo = await fetchVersionInfo(metricValueRows.map((r) => r.detail.metricDefinitionVersionId), queryRunner, definitionIds);

  // Every real Metrics-Core metric_value fact, canonicalized exactly like
  // the design proof's own queryMetricSeries() — grain/component identity
  // derived once here, shared by every series that needs this metric.
  const metricFactsByDefinition = new Map();
  const clubDistanceFactsByDefinition = new Map();
  const strictActivityIds = new Set(authorizedActivityIds);
  for (const row of metricValueRows) {
    const d = row.detail;
    const defId = d.metricDefinitionId;
    const index = strictActivityIds.has(row.activity_id) ? metricFactsByDefinition : clubDistanceFactsByDefinition;
    if (!index.has(defId)) index.set(defId, []);
    const occ = occContext[d.occasionId] || {};
    const dt = activityDT[row.activity_id] || {};
    const ver = versionInfo[d.metricDefinitionVersionId] || {};
    const grain = d.segmentId != null ? "component" : "session";
    const canonicalComponentId = grain === "component" ? (segmentToComponentId.get(d.segmentId) ?? null) : null;
    if (grain === "component" && canonicalComponentId == null) continue; // no CONFIRMED canonical link — cannot be safely bucketed
    if (resolvedComponentId && grain === "component" && canonicalComponentId !== resolvedComponentId) continue; // componentId filter — component-grain only, session-level stays visible
    index.get(defId).push({
      selectedOnly: row.selected_only, selectedClubGps: row.selected_club_gps,
      athleteId: row.athlete_id, canonicalActivityId: row.canonical_activity_id, canonicalParticipantId: row.canonical_participant_id,
      activityId: row.activity_id, componentKey: d.segmentId ?? null, canonicalComponentId,
      grain, grainKey: grain === "component" ? canonicalComponentId : row.activity_id,
      date: dt.localDate, startedAt: dt.startedAt ?? occ.eventInstant ?? null,
      occasionStart: occ.eventInstant ?? null, occasionId: d.occasionId, versionId: d.metricDefinitionVersionId,
      dailyAggregationMethod: ver.dailyAggregationMethod ?? null, valueType: ver.valueType ?? "numeric",
      unit: d.unitAtCapture,
      aggregationRole: d.aggregationRole, coverage: d.coverage,
      entryMethod: occ.entryMethod ?? null, isDerived: d.isDerived,
      calculated: isCalculatedValue(d.isDerived, d.aggregationRole, ver),
      sourceConnectionId: occ.sourceConnectionId ?? null,
      value: d.valueNumeric ?? d.valueText ?? d.valueBoolean,
    });
  }

  // unit/value_type come from the builtin catalog (training_load.
  // dashboard_builtin_series), never a hardcoded literal — so a catalog
  // change (e.g. srpe's unit) is reflected here without a JS code change.
  const rpeFacts = { rpe: [], srpe: [], duration_minutes: [] };
  for (const row of rpeRows) {
    const d = row.detail;
    const dt = activityDT[row.activity_id] || {};
    const common = { grain: "session", grainKey: row.activity_id, activityId: row.activity_id, date: dt.localDate, startedAt: dt.startedAt, occasionId: null, dailyAggregationMethod: null };
    if (d.rpe != null) { const meta = builtinCatalog.rpe || {}; rpeFacts.rpe.push({ athleteId: row.athlete_id, value: d.rpe, unit: meta.unit ?? null, valueType: meta.valueType ?? "numeric", ...common }); }
    if (d.srpe != null) { const meta = builtinCatalog.srpe || {}; rpeFacts.srpe.push({ athleteId: row.athlete_id, value: d.srpe, unit: meta.unit ?? null, valueType: meta.valueType ?? "numeric", ...common }); }
    if (d.durationMinutes != null) { const meta = builtinCatalog.duration_minutes || {}; rpeFacts.duration_minutes.push({ athleteId: row.athlete_id, value: d.durationMinutes, unit: meta.unit ?? null, valueType: meta.valueType ?? "numeric", ...common }); }
  }

  const participantRows = await fetchActivityParticipantRows(authorizedActivityIds, queryRunner);

  let dayLevelFactsByDefinition = new Map();
  if (dayScopeMetricIds?.length) {
    // A standalone day-scope series under an activityId/componentId filter
    // returns ZERO rows, structurally — the day-level fetch is never even
    // attempted when either filter narrowed the set.
    if (!activityId && !componentId) {
      const rows = await fetchDayLevelFactsForMetrics([...new Set([...dayScopeMetricIds, ...Object.values(versionInfo).filter(v => v.is_current && v.calculation?.kind === "ratio" && dayScopeMetricIds.includes(v.metric_definition_id)).flatMap(v => v.calculation.inputs)])], workspaceArgs, queryRunner);
      for (const f of rows) {
        if (!dayLevelFactsByDefinition.has(f.metricDefinitionId)) dayLevelFactsByDefinition.set(f.metricDefinitionId, []);
        dayLevelFactsByDefinition.get(f.metricDefinitionId).push(f);
      }
    }
  }

  // An athlete's own dashboards read only what was really measured (owner, 2026-11-16): the estimates are taken out
  // of what the range holds, so no source policy - 'estimate' included - can show her one.
  if (dataWorkspaceType === "athlete") {
    for (const facts of [metricFactsByDefinition, dayLevelFactsByDefinition]) {
      // Kept only when the way it was entered is a known measured one: a fact that does not say how it was entered
      // is left out too (closed, not open).
      // And never a calculated value (J21): it is simply absent here, so no role policy can admit it.
      for (const [definitionId, list] of facts) facts.set(definitionId, list.filter((f) => MEASURED_ENTRY_METHODS.has(f.entryMethod) && f.calculated !== true));
    }
  }
  return { currentDefinitions: new Map(Object.values(versionInfo).filter(v => v.is_current).map(v => [v.metric_definition_id, v])), authorizedActivityIds, activityDT, metricFactsByDefinition, clubDistanceFactsByDefinition, rpeFacts, participantRows, dayLevelFactsByDefinition, builtinCatalog };
}

// ------------------------------------------------------------
// Pure JS reduction — ported byte-faithful from the design proof
// (test-harness.mjs), proven correct there across 161 tests. No DB
// access below this point.
// ------------------------------------------------------------

function resolveFactsToRows(facts, { dataScopeLevel, athleteIds, aggregationRolePolicy, coveragePolicy, sourcePolicy, sourceConnectionId }) {
  const roleSets = {
    standalone_only: ["standalone"],
    standalone_and_source_rollup: ["standalone", "source_rollup"],
    all_including_derived: ["standalone", "source_rollup", "derived_rollup"],
  };
  const allowedRoles = roleSets[aggregationRolePolicy || "standalone_and_source_rollup"];
  const coverageSets = { complete_only: ["complete", "not_applicable"], complete_and_partial: ["complete", "partial", "not_applicable"], any: ["complete", "partial", "unknown", "not_applicable"] };
  const allowedCoverage = coverageSets[coveragePolicy || "complete_and_partial"];
  const effectiveSourcePolicy = sourcePolicy || "all_with_conflicts";

  let candidates = facts.filter((f) => f.grain === dataScopeLevel);
  if (athleteIds) candidates = candidates.filter((f) => athleteIds.includes(f.athleteId));
  candidates = candidates.filter((f) => (allowedRoles.includes(f.aggregationRole) || f.calculated === true) && allowedCoverage.includes(f.coverage));
  // 6b-D (phase 5b contract, section 5): an estimate (entry_method 'estimate') is left out under every policy - all sources
  // and calculated values included - and shown only under the policy 'estimate', which shows estimates alone.
  const estimatesOnly = effectiveSourcePolicy === "estimate";
  candidates = candidates.filter((f) => (f.entryMethod === "estimate") === estimatesOnly);
  if (effectiveSourcePolicy === "derived") candidates = candidates.filter((f) => f.isDerived);
  else if (effectiveSourcePolicy === "source_connection") candidates = candidates.filter((f) => f.sourceConnectionId === sourceConnectionId);
  else if (["manual", "api_import", "csv_import"].includes(effectiveSourcePolicy)) candidates = candidates.filter((f) => f.entryMethod === effectiveSourcePolicy);
  else if (effectiveSourcePolicy !== "all_with_conflicts" && !estimatesOnly) throw new Error(`resolveFactsToRows: unknown source_policy ${effectiveSourcePolicy}`);

  // A MEASUREMENT TARGET = canonical participant + this metric (implicit)
  // + grain + grain identity + unit. Two normal readings on two DIFFERENT
  // sessions/days are simply two DIFFERENT targets. A conflict is ONLY
  // >1 surviving candidate on the SAME target.
  const targets = new Map();
  for (const f of candidates) {
    const key = `${f.athleteId}|${f.grain}|${f.grainKey}|${f.unit ?? "__none__"}`;
    if (!targets.has(key)) targets.set(key, []);
    targets.get(key).push(f);
  }

  const byAthlete = new Map();
  for (const group of targets.values()) {
    const athleteId = group[0].athleteId;
    if (!byAthlete.has(athleteId)) byAthlete.set(athleteId, { athleteId, values: [], targetConflicts: [] });
    const bucket = byAthlete.get(athleteId);
    if (group.length === 1) {
      bucket.values.push(group[0]);
    } else {
      bucket.targetConflicts.push({ grain: group[0].grain, grainKey: group[0].grainKey, unit: group[0].unit, candidates: group });
    }
  }

  for (const row of byAthlete.values()) {
    const byUnit = new Map();
    for (const v of row.values) {
      const k = v.unit ?? "__none__";
      if (!byUnit.has(k)) byUnit.set(k, []);
      byUnit.get(k).push(v);
    }
    row.groups = [...byUnit.entries()].map(([unit, values]) => ({ unit: unit === "__none__" ? null : unit, values, conflict: false }));
    for (const tc of row.targetConflicts) {
      const g = row.groups.find((g) => g.unit === (tc.unit ?? null));
      if (g) g.conflict = true; else row.groups.push({ unit: tc.unit ?? null, values: [], conflict: true });
    }
    const distinctUnits = new Set(row.values.map((v) => v.unit));
    row.unitConflict = distinctUnits.size > 1;
    row.conflict = row.targetConflicts.length > 0;
  }
  return [...byAthlete.values()];
}

function compareForLast(a, b) {
  if (a.instant !== b.instant) return a.instant < b.instant ? -1 : 1;
  return a.tiebreakId < b.tiebreakId ? -1 : (a.tiebreakId > b.tiebreakId ? 1 : 0);
}

function reduceTyped(items, method, valueType) {
  if (!items.length) return null;
  const effectiveMethod = method || "none";
  if ((valueType === "text" || valueType === "boolean") && !["last", "none"].includes(effectiveMethod)) {
    throw new Error(`reduceTyped: aggregation '${effectiveMethod}' is not supported for value_type '${valueType}'`);
  }
  if (effectiveMethod === "none") {
    return items.length === 1 ? items[0].value : items.map((i) => i.value);
  }
  // v79: a ratio is never totalled or averaged; its day and period rule (the sum of numerators over the sum of denominators,
  // the dashboard contract) is not computed here yet, so combining several ratio values is an error, never a sum or a mean.
  if (effectiveMethod === "ratio") {
    throw new Error("reduceTyped: a ratio is combined as the sum of its numerators over the sum of its denominators, which this query does not compute yet");
  }
  if (effectiveMethod === "last") {
    const sorted = [...items].sort(compareForLast);
    return sorted[sorted.length - 1].value;
  }
  if (valueType !== "numeric") {
    throw new Error(`reduceTyped: aggregation '${effectiveMethod}' requires value_type 'numeric' (got '${valueType}')`);
  }
  const nums = items.map((i) => Number(i.value));
  if (effectiveMethod === "sum") return nums.reduce((a, b) => a + b, 0);
  if (effectiveMethod === "avg") return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (effectiveMethod === "min") return nums.reduce((lowest, value) => Math.min(lowest, value), Infinity);
  if (effectiveMethod === "max") return Math.max(...nums);
  throw new Error(`reduceTyped: unknown aggregation method ${effectiveMethod}`);
}

function isoWeekKey(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const dayIndex = (d.getUTCDay() + 6) % 7;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - dayIndex);
  return monday.toISOString().slice(0, 10);
}

export function shiftDateRange(dateFrom, dateTo, comparisonPeriod) {
  const from = new Date(`${dateFrom}T00:00:00Z`);
  const to = new Date(`${dateTo}T00:00:00Z`);
  if (comparisonPeriod === "previous_period") {
    const spanDays = Math.round((to - from) / 86400000) + 1;
    const newTo = new Date(from); newTo.setUTCDate(newTo.getUTCDate() - 1);
    const newFrom = new Date(newTo); newFrom.setUTCDate(newFrom.getUTCDate() - (spanDays - 1));
    return { dateFrom: newFrom.toISOString().slice(0, 10), dateTo: newTo.toISOString().slice(0, 10) };
  }
  if (comparisonPeriod === "previous_year") {
    const newFrom = new Date(from); newFrom.setUTCFullYear(newFrom.getUTCFullYear() - 1);
    const newTo = new Date(to); newTo.setUTCFullYear(newTo.getUTCFullYear() - 1);
    return { dateFrom: newFrom.toISOString().slice(0, 10), dateTo: newTo.toISOString().slice(0, 10) };
  }
  throw new Error(`shiftDateRange: unknown comparisonPeriod ${comparisonPeriod}`);
}

function pushConflict(out, athleteKey, tc, bucketKey) {
  if (bucketKey == null) return;
  const existing = out.find((o) => o.bucketKey === bucketKey && o.unit === (tc.unit ?? null) && o.athleteId === athleteKey);
  if (existing) {
    existing.value = null;
    existing.conflict = true;
    existing.conflictCandidates = tc.candidates;
  } else {
    out.push({ athleteId: athleteKey, unit: tc.unit ?? null, bucketKey, value: null, conflict: true, conflictCandidates: tc.candidates, rawCount: 0 });
  }
}

function reduceRows(rows, { groupBy, analyticalAggregation }) {
  const out = [];

  function finalizeStage2(g) {
    const items = g.items;
    const valueType = items[0]?.valueType ?? "numeric";
    if (new Set(items.map((i) => i.valueType)).size > 1) {
      return { athleteId: g.athleteId, unit: g.unit, bucketKey: g.bucketKey, value: null, typeConflict: true, rawCount: items.length };
    }
    try {
      const value = reduceTyped(items.map((i) => ({ value: i.value, instant: i.startedAt || i.date || "", tiebreakId: i.occasionId || i.activityId || "" })), analyticalAggregation, valueType);
      return { athleteId: g.athleteId, unit: g.unit, bucketKey: g.bucketKey, value, rawCount: items.length };
    } catch (err) {
      return { athleteId: g.athleteId, unit: g.unit, bucketKey: g.bucketKey, value: null, error: err.message, rawCount: items.length };
    }
  }

  if (groupBy === "session" || groupBy === "component") {
    const buckets = new Map();
    for (const row of rows) {
      for (const v of row.values) {
        let bucketKey;
        if (groupBy === "session") bucketKey = (v.grain === "session" || v.grain === "component") ? (v.grain === "session" ? v.grainKey : v.activityId) : null;
        else bucketKey = v.grain === "component" ? v.grainKey : null;
        if (bucketKey == null) continue;
        const key = `${row.athleteId}|${v.unit ?? "__none__"}|${bucketKey}`;
        if (!buckets.has(key)) buckets.set(key, { athleteId: row.athleteId, unit: v.unit ?? null, bucketKey, items: [] });
        buckets.get(key).items.push(v);
      }
    }
    for (const b of buckets.values()) out.push(finalizeStage2(b));
    for (const row of rows) {
      for (const tc of row.targetConflicts || []) {
        if (groupBy === "session" && tc.grain !== "session" && tc.grain !== "component") continue;
        if (groupBy === "component" && tc.grain !== "component") continue;
        const bucketKey = tc.grain === "session" ? tc.grainKey : (groupBy === "session" ? tc.candidates[0]?.activityId : tc.grainKey);
        pushConflict(out, row.athleteId, tc, bucketKey);
      }
    }
    return out;
  }

  const perDate = new Map();
  for (const row of rows) {
    for (const v of row.values) {
      const date = v.date ?? "unknown";
      const key = `${row.athleteId}|${v.unit ?? "__none__"}|${date}`;
      if (!perDate.has(key)) perDate.set(key, { athleteId: row.athleteId, unit: v.unit ?? null, date, items: [] });
      perDate.get(key).items.push(v);
    }
  }
  const phase1 = [];
  for (const g of perDate.values()) {
    const items = g.items;
    if (items.length > 1 && items.some((i) => i.dailyAggregationMethod != null)) {
      const types = new Set(items.map((i) => i.valueType));
      if (types.size > 1) {
        phase1.push({ athleteId: g.athleteId, unit: g.unit, date: g.date, value: null, valueType: "numeric", typeConflict: true, rawCount: items.length });
        continue;
      }
      const methods = new Set(items.map((i) => i.dailyAggregationMethod).filter((m) => m != null));
      if (methods.size > 1) {
        phase1.push({ athleteId: g.athleteId, unit: g.unit, date: g.date, value: null, valueType: [...types][0], semanticConflict: true, conflictingMethods: [...methods], rawCount: items.length });
        continue;
      }
      const method = [...methods][0];
      const valueType = [...types][0];
      try {
        const reduced = reduceTyped(items.map((i) => ({ value: i.value, instant: i.startedAt || i.date || "", tiebreakId: i.occasionId || i.activityId || "" })), method, valueType);
        phase1.push({ athleteId: g.athleteId, unit: g.unit, date: g.date, value: reduced, valueType, startedAt: items[items.length - 1].startedAt, occasionId: null, activityId: null, rawCount: items.length });
      } catch (err) {
        phase1.push({ athleteId: g.athleteId, unit: g.unit, date: g.date, value: null, valueType, error: err.message, rawCount: items.length });
      }
    } else {
      for (const i of items) phase1.push({ athleteId: g.athleteId, unit: g.unit, date: g.date, value: i.value, valueType: i.valueType, startedAt: i.startedAt, occasionId: i.occasionId, activityId: i.activityId, rawCount: 1 });
    }
  }
  const carryThrough = phase1.filter((p) => p.typeConflict || p.semanticConflict || p.error);
  const clean = phase1.filter((p) => !p.typeConflict && !p.semanticConflict && !p.error);

  function bucketKeyForDate(date) {
    if (groupBy === "day") return date ?? "unknown";
    if (groupBy === "week") return date ? isoWeekKey(date) : "unknown";
    return "all";
  }

  for (const p of carryThrough) {
    const athleteKey = groupBy === "cohort" ? null : p.athleteId;
    out.push({ athleteId: athleteKey, unit: p.unit, bucketKey: bucketKeyForDate(p.date), value: null, typeConflict: p.typeConflict, semanticConflict: p.semanticConflict, conflictingMethods: p.conflictingMethods, error: p.error, rawCount: p.rawCount });
  }

  const buckets = new Map();
  for (const p of clean) {
    const athleteKey = groupBy === "cohort" ? null : p.athleteId;
    const bucketKey = bucketKeyForDate(p.date);
    const key = `${athleteKey}|${p.unit ?? "__none__"}|${bucketKey}`;
    if (!buckets.has(key)) buckets.set(key, { athleteId: athleteKey, unit: p.unit ?? null, bucketKey, items: [] });
    buckets.get(key).items.push(p);
  }
  for (const b of buckets.values()) out.push(finalizeStage2(b));

  for (const row of rows) {
    for (const tc of row.targetConflicts || []) {
      const sample = tc.candidates[0];
      const bucketKey = bucketKeyForDate(sample.date);
      const athleteKey = groupBy === "cohort" ? null : row.athleteId;
      pushConflict(out, athleteKey, tc, bucketKey);
    }
  }
  return out;
}

// ------------------------------------------------------------
// Per-series entry points, fed from a SHARED range context — no DB
// access happens here, only in buildRangeContext above.
// ------------------------------------------------------------

function queryMetricSeriesFromContext(ctx, { metricDefinitionId, dataScopeLevel, aggregationRolePolicy, coveragePolicy, sourcePolicy, sourceConnectionId, athleteIds, includeClubDistance, includeSelectedClubActivity }) {
  if (dataScopeLevel === "day") {
    const facts = ctx.dayLevelFactsByDefinition.get(metricDefinitionId) || [];
    return resolveFactsToRows(facts, { dataScopeLevel, athleteIds, aggregationRolePolicy, coveragePolicy, sourcePolicy, sourceConnectionId });
  }
  const direct = ctx.metricFactsByDefinition.get(metricDefinitionId) || [];
  const borrowed = dataScopeLevel === "session" && (includeClubDistance || includeSelectedClubActivity)
    ? (ctx.clubDistanceFactsByDefinition.get(metricDefinitionId) ?? []).filter(fact =>
        fact.selectedOnly ? includeSelectedClubActivity : includeClubDistance)
    : [];
  const facts = direct.concat(borrowed);
  return resolveFactsToRows(facts, { dataScopeLevel, athleteIds, aggregationRolePolicy, coveragePolicy, sourcePolicy, sourceConnectionId });
}

function queryBuiltInSeriesFromContext(ctx, { key, athleteIds }) {
  if (key === "session_count" || key === "last_session_date") {
    const meta = ctx.builtinCatalog[key] || {};
    const byAthlete = new Map();
    for (const row of ctx.participantRows) {
      if (athleteIds && !athleteIds.includes(row.athlete_id)) continue;
      if (!byAthlete.has(row.athlete_id)) byAthlete.set(row.athlete_id, { athleteId: row.athlete_id, values: [], targetConflicts: [] });
      byAthlete.get(row.athlete_id).values.push({
        value: key === "session_count" ? 1 : row.local_date,
        unit: meta.unit ?? null, valueType: meta.valueType ?? (key === "session_count" ? "numeric" : "text"),
        dailyAggregationMethod: null, grain: "session", grainKey: row.activity_id,
        activityId: row.activity_id, date: row.local_date, startedAt: null, occasionId: null,
      });
    }
    for (const row of byAthlete.values()) row.groups = [{ unit: null, values: row.values, conflict: false }];
    return [...byAthlete.values()];
  }
  const facts = (ctx.rpeFacts[key] || []).filter((f) => !athleteIds || athleteIds.includes(f.athleteId));
  const byAthlete = new Map();
  for (const f of facts) {
    if (!byAthlete.has(f.athleteId)) byAthlete.set(f.athleteId, { athleteId: f.athleteId, values: [], targetConflicts: [] });
    byAthlete.get(f.athleteId).values.push(f);
  }
  for (const row of byAthlete.values()) row.groups = [{ unit: null, values: row.values, conflict: false }];
  return [...byAthlete.values()];
}

// ------------------------------------------------------------
// Effective filter — dashboard.default_filter, then the REQUEST's own
// runtime filter (key-by-key), then the WIDGET's own local_filter_override
// (key-by-key) — each higher-precedence layer overrides only the keys it
// actually carries (checked via hasOwnProperty, never `!== undefined`, so
// an explicit `null` genuinely clears a lower layer's value, while an
// ABSENT key leaves the lower layer's value untouched — these are
// deliberately different things). Only three keys are recognized:
// athleteIds/activityId/componentId — the date period is a query-level
// concept, not a per-widget filter.
// ------------------------------------------------------------
export function mergeFilters(...layers) {
  const result = {};
  for (const layer of layers) {
    if (!layer || typeof layer !== "object") continue;
    for (const key of ["athleteIds", "activityId", "componentId"]) {
      if (Object.prototype.hasOwnProperty.call(layer, key)) result[key] = layer[key];
    }
  }
  return result;
}

// ------------------------------------------------------------
// The batch entry point. `specs` is an array of resolved series specs
// (one per widget-series the caller wants queried), each already
// authorized AND already carrying its own EFFECTIVE filter (athleteIds/
// activityId/componentId — see mergeFilters/queryDashboard below). This
// function does no authorization of its own beyond the activityId/
// componentId intersection, which is a QUERY-shape guarantee, not an
// authorization decision.
//
// Ranges are memoized by (dateFrom, dateTo, effective-filter) — NOT just
// (dateFrom, dateTo) — so widgets sharing the SAME effective filter still
// share one set of fetches (the actual "no N+1" property, now scaling
// with the number of DISTINCT filter contexts in the batch, never with
// the number of widgets), while two widgets with genuinely different
// local_filter_override values never leak each other's rows.
// ------------------------------------------------------------
export async function runDashboardBatchQuery({ dataWorkspaceType, dataWorkspaceScopeId, dataWorkspaceUserId, athleteWorkspaceAthleteId, dateFrom, dateTo }, specs, { queryRunner = query, referenceMeasurementsOnly = false, includeClubDistance = false, selectedClubActivityId = null, organizationFilter = null } = {}) {
  const rangeCache = new Map();
  const ratioCache = new Map();

  function athleteIdsKey(athleteIds) {
    return athleteIds ? [...athleteIds].sort().join(",") : "";
  }
  function filterKeyFor(athleteIds, activityId, componentId) {
    return `${athleteIdsKey(athleteIds)}|${activityId ?? ""}|${componentId ?? ""}`;
  }

  // The day-scope metric id set a filter context needs is scoped to THAT
  // context only — never a single global set — so two widgets with
  // different activityId/componentId/athleteIds overrides never bleed
  // their own day-level fetches into each other's context.
  const dayScopeMetricIdsByFilterKey = new Map();
  for (const spec of specs) {
    if (!spec.builtInSeriesKey && spec.dataScopeLevel === "day") {
      const fk = filterKeyFor(spec.athleteIds, spec.activityId, spec.componentId);
      if (!dayScopeMetricIdsByFilterKey.has(fk)) dayScopeMetricIdsByFilterKey.set(fk, new Set());
      dayScopeMetricIdsByFilterKey.get(fk).add(spec.metricDefinitionId);
    }
  }

  const builtinCatalog = specs.some((s) => s.builtInSeriesKey) ? await fetchBuiltinSeriesCatalog(queryRunner) : {};

  async function contextFor(rDateFrom, rDateTo, athleteIds, activityId, componentId) {
    const fk = filterKeyFor(athleteIds, activityId, componentId);
    const cacheKey = `${rDateFrom}|${rDateTo}|${fk}`;
    if (!rangeCache.has(cacheKey)) {
      const dayScopeMetricIds = [...(dayScopeMetricIdsByFilterKey.get(fk) || [])];
      rangeCache.set(cacheKey, buildRangeContext(
        { dataWorkspaceType, dataWorkspaceScopeId, dataWorkspaceUserId, athleteWorkspaceAthleteId, athleteIds, dateFrom: rDateFrom, dateTo: rDateTo, activityId, componentId,
          organizationFilter,
          definitionIds: [...new Set(specs.filter(s => s.metricDefinitionId).map(s => s.metricDefinitionId))],
          selectedClubActivityId: !referenceMeasurementsOnly && specs.some(spec =>
            spec.allowSelectedClubActivity && filterKeyFor(spec.athleteIds, spec.activityId, spec.componentId) === fk)
            ? selectedClubActivityId : null,
          clubDistanceMetricIds: includeClubDistance && !referenceMeasurementsOnly
            ? [...new Set(specs.filter(s => filterKeyFor(s.athleteIds,s.activityId,s.componentId)===fk
                && s.allowClubDistance !== false && s.metricDefinitionId && s.dataScopeLevel === "session"
                && ["all_with_conflicts", "api_import", "source_connection"].includes(s.sourcePolicy ?? "all_with_conflicts"))
              .map(s => s.metricDefinitionId))] : [] },
        dayScopeMetricIds,
        builtinCatalog,
        queryRunner,
      ).then(ctx => {
        if (!referenceMeasurementsOnly) return ctx;
        const measured = map => new Map([...map].map(([id,facts]) => [id,facts.filter(f => ["api_import","csv_import"].includes(f.entryMethod) && !f.isDerived && !f.calculated)]));
        return { ...ctx, metricFactsByDefinition: measured(ctx.metricFactsByDefinition), dayLevelFactsByDefinition: measured(ctx.dayLevelFactsByDefinition) };
      }));
    }
    return rangeCache.get(cacheKey);
  }

  async function runOne(spec) {
    if (spec.shellConstrained && spec.athleteIds.length === 0) return { current: [], comparison: spec.comparisonPeriod ? [] : null, comparisonRange: spec.comparisonPeriod ? shiftDateRange(dateFrom, dateTo, spec.comparisonPeriod) : null };
    const groupBy = spec.groupBy || "day";
    const tableBySession = spec.tableContext && groupBy === "session";
    const tableByAthlete = Boolean(spec.tableContext && groupBy === "athlete");
    const dimensions = spec.tableDimensions;
    const analyticalAggregation = spec.analyticalAggregation || "sum";
    // The 'athlete' data workspace ALWAYS narrows to that one athlete,
    // regardless of any athleteIds filter (default/runtime/override can
    // never WIDEN past the workspace's own authorized set).
    const effectiveAthleteIds = dataWorkspaceType === "athlete" ? [athleteWorkspaceAthleteId] : spec.athleteIds;

    async function runForRange(rDateFrom, rDateTo) {
      const ctx = await contextFor(rDateFrom, rDateTo, spec.athleteIds, spec.activityId, spec.componentId);
      const includeSelectedClubActivity = !referenceMeasurementsOnly && spec.allowSelectedClubActivity &&
        Boolean(spec.activityId) && spec.activityId === selectedClubActivityId && !spec.componentId;
      const rows = spec.builtInSeriesKey
        ? queryBuiltInSeriesFromContext(ctx, { key: spec.builtInSeriesKey, athleteIds: effectiveAthleteIds })
        : queryMetricSeriesFromContext(ctx, {
            metricDefinitionId: spec.metricDefinitionId, dataScopeLevel: spec.dataScopeLevel,
            aggregationRolePolicy: spec.aggregationRolePolicy, coveragePolicy: spec.coveragePolicy,
            sourcePolicy: spec.sourcePolicy, sourceConnectionId: spec.sourceConnectionId, athleteIds: effectiveAthleteIds,
            includeClubDistance:includeClubDistance&&!referenceMeasurementsOnly&&spec.allowClubDistance!==false,
            includeSelectedClubActivity,
          });
      function customIdentity(athleteId, fact) {
        if (fact.activityId && activityDimensions && !authorizedActivities.has(fact.activityId) &&
          !(includeSelectedClubActivity && fact.selectedClubGps)) return null;
        const activity = ctx.activityDT[fact.activityId];
        const keys = {
          athlete: athleteId, date: fact.date, week: fact.date ? isoWeekKey(fact.date) : null,
          activity: fact.activityId, type: activity?.type, team: activity?.teamId,
        };
        if (dimensions.includes("activity") && !keys.activity) return null;
        const identity = { athleteId: dimensions.includes("athlete") ? athleteId : null,
          bucketKey: JSON.stringify(dimensions.map(key => keys[key] ?? null)) };
        const labels = { date: keys.date, week: keys.week, activity: activity?.name, type: activity?.type, team: activity?.team };
        const labelKeys=dimensions.includes('activity')&&!dimensions.includes('date')?[...dimensions,'date']:dimensions;
        return { ...identity, tableLabels: Object.fromEntries(labelKeys.filter(key => key !== "athlete").map(key => [key, labels[key] ?? null])) };
      }
      const activityDimensions = dimensions?.some(key => ["activity", "type", "team"].includes(key));
      const authorizedActivities = activityDimensions ? new Set(ctx.authorizedActivityIds) : null;
      if (activityDimensions && !spec.includeActivityDescriptions) {
        return { ordinary: true, current: [] };
      }
      const definition = ctx.currentDefinitions.get(spec.metricDefinitionId);
      const calculation = definition?.calculation;
      assertDashboardAggregation(calculation, analyticalAggregation, spec.aggregationRolePolicy ?? 'standalone_and_source_rollup');
      if (calculation?.kind === 'ratio') {
        if (dataWorkspaceType === 'athlete') throw new Error('Calculated variable unavailable');
        const allFacts = spec.dataScopeLevel === 'day' ? ctx.dayLevelFactsByDefinition : ctx.metricFactsByDefinition;
        const options = {
          dataScopeLevel: spec.dataScopeLevel, athleteIds: effectiveAthleteIds, aggregationRolePolicy: 'all_including_derived', coveragePolicy: spec.coveragePolicy,
          sourcePolicy: spec.sourcePolicy === 'derived' ? 'all_with_conflicts' : spec.sourcePolicy, sourceConnectionId: spec.sourceConnectionId,
        };
        // Target identity does not include a definition: never resolve different metrics together.
        const factsFor = id => (allFacts.get(id) ?? []).concat(includeSelectedClubActivity && spec.dataScopeLevel === "session"
          ? (ctx.clubDistanceFactsByDefinition.get(id) ?? []).filter(fact => fact.selectedClubGps) : []);
        if (spec.deriveComponentRatio && groupBy === 'component' && !dimensions) {
          const [numeratorId, denominatorId] = calculation.inputs ?? [];
          const eligible = new Map();
          const occasionKey = fact => JSON.stringify([fact.athleteId,fact.grainKey,fact.occasionId]);
          const resolved = id => {
            const byOccasion = new Map();
            const unit = ctx.currentDefinitions.get(id)?.unit;
            for (const row of resolveFactsToRows(factsFor(id), options)) {
              const register = (fact, conflicting = false) => {
                if (!fact.athleteId || !fact.grainKey || fact.grain !== 'component' || !fact.occasionId) return;
                const key = occasionKey(fact);
                eligible.set(key,fact);
                const valid = unit && fact.unit === unit && Number.isFinite(fact.value);
                byOccasion.set(key, valid && !conflicting && !byOccasion.has(key) ? fact : null);
              };
              for (const fact of row.values) register(fact);
              for (const conflict of row.targetConflicts) for (const fact of conflict.candidates) register(fact,true);
            }
            return byOccasion;
          };
          const numerators = resolved(numeratorId);
          const denominators = resolved(denominatorId);
          const buckets = new Map();
          for (const [occasion, fact] of eligible) {
            const key = JSON.stringify([fact.athleteId,fact.grainKey]);
            if (!buckets.has(key)) buckets.set(key, {athleteId:fact.athleteId,bucketKey:fact.grainKey,
              unit:definition.unit,numerator:0,denominator:0,includedOccasions:0,leftOutOccasions:0});
            const bucket = buckets.get(key);
            const numerator = numerators.get(occasion);
            const denominator = denominators.get(occasion);
            if (!numerator || !denominator || denominator.value <= 0 || numerator.value < 0) {
              bucket.leftOutOccasions++;
              continue;
            }
            bucket.numerator += numerator.value;
            bucket.denominator += denominator.value;
            bucket.includedOccasions++;
          }
          const current = [];
          const coverage = {includedOccasions:0,leftOutOccasions:0};
          for (const row of buckets.values()) {
            const result = row.numerator * calculation.scale / row.denominator;
            coverage.leftOutOccasions += row.leftOutOccasions;
            if (!Number.isFinite(result)) {
              coverage.leftOutOccasions += row.includedOccasions;
              continue;
            }
            coverage.includedOccasions += row.includedOccasions;
            current.push({...row,value:Number(result.toFixed(6))});
          }
          return {ratio:true,current,calculationKey:[calculation.inputs,calculation.scale],calculation:{kind:'ratio',scale:calculation.scale,unit:definition.unit},
            coverage};
        }
        const ratioRows = resolveFactsToRows(factsFor(spec.metricDefinitionId), options);
        const inputRows = (calculation.inputs ?? []).flatMap(id => resolveFactsToRows(factsFor(id), options));
        const customLabels = new Map();
        const seedFor = f => {
          if (dimensions) {
            const identity = customIdentity(f.athleteId, f);
            if (!identity) return null;
            customLabels.set(identity.bucketKey, identity.tableLabels);
            return { occasionId: f.occasionId, athleteId: identity.athleteId, bucketKey: identity.bucketKey, instant: f.occasionStart ?? f.startedAt };
          }
          const selectedAthlete = includeSelectedClubActivity && f.selectedClubGps && ['day', 'week', 'athlete'].includes(groupBy);
          const bucketKey = groupBy === 'day' ? f.date : groupBy === 'week' ? isoWeekKey(f.date) : groupBy === 'athlete' ? (tableByAthlete || selectedAthlete ? 'all' : f.athleteId) : groupBy === 'cohort' ? 'all'
            : groupBy === 'session' ? (f.grain === 'component' ? f.activityId : f.grain === 'session' ? f.grainKey : null) : f.grain === 'component' ? f.grainKey : null;
          return bucketKey == null ? null : { occasionId: f.occasionId, athleteId: groupBy === 'athlete' || tableBySession || selectedAthlete || analyticalAggregation === 'none' ? f.athleteId : null, bucketKey, instant: f.occasionStart ?? f.startedAt };
        };
        const blockedOccasions = new Set();
        const conflicts = new Map();
        const rowKey = row => JSON.stringify([row.bucketKey, row.athleteId, row.unit]);
        for (const conflict of ratioRows.flatMap(row => row.targetConflicts)) {
          for (const fact of conflict.candidates) {
            blockedOccasions.add(fact.occasionId);
            const seed = seedFor(fact);
            if (seed) { const row = { bucketKey: seed.bucketKey, athleteId: seed.athleteId, unit: fact.unit, value: null,
              numerator: null, denominator: null, includedOccasions: 0, leftOutOccasions: 0, conflict: true };
              conflicts.set(rowKey(row), row); }
          }
        }
        const eligibleRatios = ratioRows.flatMap(row => row.values);
        const eligibleOccasions = new Set(eligibleRatios.map(fact => fact.occasionId));
        // Inputs nominate occasions for coverage, not arithmetic. A current input
        // may exist on an occasion without a stored ratio even if another source disagrees.
        const coverageInputs = inputRows.flatMap(row => [...row.values, ...row.targetConflicts.flatMap(conflict => conflict.candidates)]);
        const seeds = new Map();
        for (const f of [...eligibleRatios, ...coverageInputs]) {
          if (blockedOccasions.has(f.occasionId)) continue;
          const seed = seedFor(f);
          if (seed) seeds.set(f.occasionId, { ...seed, ratioValueAllowed: eligibleOccasions.has(f.occasionId) });
        }
        const ratioKey = JSON.stringify([rDateFrom,rDateTo,filterKeyFor(spec.athleteIds,spec.activityId,spec.componentId),spec.metricDefinitionId,spec.dataScopeLevel,analyticalAggregation,groupBy,Boolean(tableBySession),tableByAthlete,Boolean(includeSelectedClubActivity),dimensions,spec.sourcePolicy,spec.sourceConnectionId,spec.coveragePolicy]);
        if (!ratioCache.has(ratioKey)) ratioCache.set(ratioKey, queryRatioBuckets(queryRunner, [...seeds.values()], spec.metricDefinitionId, analyticalAggregation, definition.id));
        const result = await ratioCache.get(ratioKey);
        return { ratio: true, calculationKey: result.calculationKey, current: [...result.rows.filter(row => !conflicts.has(rowKey(row))), ...conflicts.values()].map(row => dimensions ? { ...row, tableLabels: customLabels.get(row.bucketKey) } : row), coverage: result.coverage,
          calculation: result.calculation ?? { kind: 'ratio', scale: calculation.scale, unit: definition.unit } };
      }
      if (dimensions) {
        const groups = new Map();
        for (const row of rows) {
          const add = (fact, field, item) => {
            const identity = customIdentity(row.athleteId, fact);
            if (!identity) return;
            if (!groups.has(identity.bucketKey)) groups.set(identity.bucketKey, { identity, rows: new Map() });
            const partition = groups.get(identity.bucketKey).rows;
            if (!partition.has(row.athleteId)) partition.set(row.athleteId, { athleteId: row.athleteId, values: [], targetConflicts: [] });
            partition.get(row.athleteId)[field].push(item);
          };
          for (const fact of row.values) add(fact, "values", fact);
          for (const conflict of row.targetConflicts ?? []) add(conflict.candidates[0], "targetConflicts", conflict);
        }
        const current = [...groups.values()].flatMap(group => reduceRows([...group.rows.values()], { groupBy: "cohort", analyticalAggregation })
          .map(row => ({ ...row, ...group.identity })));
        return { ordinary: true, current };
      }
      return { ordinary: true, current: reduceRows(rows, { groupBy, analyticalAggregation }), calculation: calculation ? { kind: calculation.kind, unit: definition.unit } : null };
    }

    const currentResult = await runForRange(dateFrom, dateTo);
    let current = currentResult?.ratio || currentResult?.ordinary ? currentResult.current : currentResult;
    if (tableBySession && spec.includeActivityDescriptions && current.length) {
      const ctx = await contextFor(dateFrom, dateTo, spec.athleteIds, spec.activityId, spec.componentId);
      const allowed = new Set(ctx.authorizedActivityIds);
      current = current.map(row => {
        const activity = allowed.has(row.bucketKey) ? ctx.activityDT[row.bucketKey] : null;
        return activity ? { ...row, activity: { date: activity.localDate, name: activity.name, type: activity.type, team: activity.team } } : row;
      });
    }
    let comparison = null;
    let comparisonRange = null;
    if (spec.comparisonPeriod) {
      comparisonRange = shiftDateRange(dateFrom, dateTo, spec.comparisonPeriod);
      const compared = await runForRange(comparisonRange.dateFrom, comparisonRange.dateTo);
      if (currentResult?.calculationKey && compared?.calculationKey && JSON.stringify(currentResult.calculationKey) !== JSON.stringify(compared.calculationKey)) {
        throw Object.assign(new Error('The calculation changed during this period. Choose a shorter period.'), { code: 'calculation_changed_in_period' });
      }
      comparison = compared?.ratio || compared?.ordinary ? compared.current : compared;
    }
    return { current, comparison, comparisonRange, ...(currentResult?.calculation ? { calculation: currentResult.calculation } : {}), ...(currentResult?.ratio ? { coverage: currentResult.coverage } : {}) };
  }

  const results = await Promise.all(specs.map(async (spec) => {
    try {
      const { calculation, coverage, ...data } = await runOne(spec);
      return { widgetId: spec.widgetId, seriesId: spec.seriesId, status: "ok", data, ...(calculation ? { calculation } : {}), ...(coverage ? { coverage } : {}) };
    } catch (error) {
      // Merge-readiness corrective round, finding #2: the raw error
      // (which could carry a SQLSTATE, a constraint/table name, or a
      // SQL fragment) is logged SERVER-SIDE with widget/series context
      // for debugging, but the public per-series result — embedded
      // inside an otherwise-200 dashboard response — only ever carries a
      // small, stable, generic code. 'unresolved'/'ambiguous' remain
      // their own distinct placeholder statuses (set by queryDashboard
      // below, never routed through this catch at all) — this branch is
      // ONLY for a genuinely unexpected execution failure.
      if (["aggregation_not_allowed", "calculation_changed_in_period"].includes(error.code)) return { widgetId: spec.widgetId, seriesId: spec.seriesId, status: "error", error: error.code };
      console.error(`[trainingLoadDashboardQuery] series query failed — widgetId=${spec.widgetId} seriesId=${spec.seriesId}:`, error);
      return { widgetId: spec.widgetId, seriesId: spec.seriesId, status: "error", error: ["aggregation_not_allowed", "calculation_changed_in_period"].includes(error.code) ? error.code : "seriesQueryFailed" };
    }
  }));
  return results;
}

// ------------------------------------------------------------
// Dashboard-level entry point — the ONE batch endpoint the route layer
// calls: reads every widget (or a requested subset) + their series once,
// resolves each widget's OWN effective filter (dashboard default ->
// request runtime filter -> this widget's local_filter_override, see
// mergeFilters above), skips unresolved/ambiguous series structurally
// (never queried — they come back as a fixed placeholder result, matching
// the model's own "never query a non-resolved series" rule), and groups
// the results back by widget. This is what makes "load the whole
// dashboard" cost a small, range-and-filter-bounded number of queries
// regardless of how many widgets/series it holds.
// ------------------------------------------------------------
export async function queryDashboard(dataWorkspaceArgs, widgetsWithSeries, { dateFrom, dateTo }, { defaultFilter, requestFilter, shellFilter = null, shellCohort, queryRunner = query, includeClubDistance = false, includeActivityDescriptions = false, includeSelectedClubActivity = false } = {}) {
  const cohort = shellCohort === undefined ? await resolveShellCohort(dataWorkspaceArgs, shellFilter, queryRunner) : shellCohort;
  const specs = [];
  const placeholders = [];
  for (const widget of widgetsWithSeries) {
    const effectiveFilter = mergeFilters(defaultFilter, requestFilter, widget.local_filter_override);
    // Legacy athleteIds:[] is DELIBERATELY normalized the SAME as null/absent —
    // "no athlete restriction" — never "restrict to nothing" (merge-
    // readiness corrective round, finding #8). This is the ONE place
    // that decision is made; every downstream consumer (resolveFactsToRows,
    // queryBuiltInSeriesFromContext, and the range-context cache key in
    // runDashboardBatchQuery) only ever sees either a real non-empty array
    // or `undefined` — never a distinguishable empty array — so the cache
    // key for []  and for "not provided" collapse to the exact same
    // filter context, never accidentally forking into two.
    const legacyAthleteIds = Object.prototype.hasOwnProperty.call(effectiveFilter, "athleteIds")
      && Array.isArray(effectiveFilter.athleteIds) && effectiveFilter.athleteIds.length > 0
      ? effectiveFilter.athleteIds : undefined;
    // Shell intersection is independent of legacy precedence; unlike a legacy
    // empty list, a constrained empty cohort must never mean unrestricted.
    const athleteIds = intersectShellAthletes(legacyAthleteIds, cohort);
    const activityId = Object.prototype.hasOwnProperty.call(effectiveFilter, "activityId") ? (effectiveFilter.activityId ?? null) : null;
    const componentId = Object.prototype.hasOwnProperty.call(effectiveFilter, "componentId") ? (effectiveFilter.componentId ?? null) : null;
    const componentRadar = widget.widget_type === "table" && widget.group_by === "component"
      && widget.display_config?.tablePresentation?.componentRadar === true;
    for (const series of widget.series) {
      if (series.resolution_status !== "resolved") {
        placeholders.push({ widgetId: widget.id, seriesId: series.id, status: series.resolution_status, data: null });
        continue;
      }
      specs.push({
        widgetId: widget.id, seriesId: series.id,
        metricDefinitionId: series.metric_definition_id, builtInSeriesKey: series.built_in_series_key,
        // Preserve the catalog scope and compute the radar's component ratios
        // from paired facts within the already-authorized query context.
        deriveComponentRatio: componentRadar && series.analytical_aggregation === "ratio",
        dataScopeLevel: componentRadar && series.analytical_aggregation === "ratio"
          && series.data_scope_level === "session" ? "component" : series.data_scope_level,
        aggregationRolePolicy: series.aggregation_role_policy,
        coveragePolicy: series.coverage_policy, sourcePolicy: series.source_policy, sourceConnectionId: series.source_connection_id,
        includeActivityDescriptions,
        tableDimensions: widget.widget_type === "table" && widget.display_config?.tableDimensions?.length ? widget.display_config.tableDimensions : null,
        tableContext: widget.widget_type === "table" && (Array.isArray(widget.display_config?.tableColumns) || Boolean(widget.display_config?.tableSummaries) || Boolean(widget.display_config?.tableCriteria) || Boolean(widget.display_config?.tablePresentation)),
        groupBy: widget.group_by, analyticalAggregation: series.analytical_aggregation, comparisonPeriod: series.comparison_period,
        athleteIds, activityId, componentId, shellConstrained: cohort !== null,
        allowClubDistance:!widget.presentation_config?.referenceConfig,
        allowSelectedClubActivity:widget.widget_type === "table" && !widget.presentation_config?.referenceConfig,
      });
    }
  }
  const results = await runDashboardBatchQuery({ ...dataWorkspaceArgs, dateFrom, dateTo }, specs, { queryRunner, includeClubDistance, organizationFilter: ["platform", "club"].includes(dataWorkspaceArgs.dataWorkspaceType) && shellFilter?.organizationOnly ? shellFilter : null, selectedClubActivityId: includeSelectedClubActivity ? requestFilter?.activityId : null });
  const byWidget = new Map();
  for (const item of [...results, ...placeholders]) {
    if (!byWidget.has(item.widgetId)) byWidget.set(item.widgetId, []);
    byWidget.get(item.widgetId).push(item);
  }
  return widgetsWithSeries.map((widget) => ({ widgetId: widget.id, series: byWidget.get(widget.id) || [] }));
}

// ------------------------------------------------------------
// Roles V-6 (docs/ai/roles-v-steps-plan.md section 13, choice 7): named athletes. Every groupBy but 'cohort' answers
// one row per athlete (reduceRows keys its buckets by athleteId), and so does a series aggregated with 'none'; a
// widget whose effective filter names athletes (or a shell filter that names them) answers about those athletes.
// Without load.view.athlete such a widget is never queried: each of its series answers a fixed 'restricted' result.
// A cohort total that is answered loses its conflict candidates (facts that carry athlete ids).
// ------------------------------------------------------------
export const NAMED_ATHLETES_REQUIRED = "namedAthletesRequired";

export function athleteLevelWidget(widget, { defaultFilter, requestFilter, shellFilter } = {}) {
  if (widget.group_by !== "cohort" || widget.widget_type === "table" && widget.display_config?.tableDimensions?.length) return true;
  if ((widget.series || []).some((series) => series.analytical_aggregation === "none")) return true;
  if (shellFilter?.athleteIds?.length) return true;
  const effective = mergeFilters(defaultFilter, requestFilter, widget.local_filter_override);
  return Array.isArray(effective.athleteIds) && effective.athleteIds.length > 0;
}

function withoutConflictCandidates(rows) {
  return Array.isArray(rows) ? rows.map(({ conflictCandidates, ...row }) => row) : rows;
}

export async function queryDashboardForViewer(dataWorkspaceArgs, widgetsWithSeries, period, options = {}, { namedAthletes }) {
  if (namedAthletes === true) return queryDashboard(dataWorkspaceArgs, widgetsWithSeries, period, options);
  const restricted = new Set(widgetsWithSeries.filter((widget) => athleteLevelWidget(widget, options)).map((widget) => widget.id));
  const answered = await queryDashboard(dataWorkspaceArgs, widgetsWithSeries.filter((widget) => !restricted.has(widget.id)), period, options);
  const byWidget = new Map(answered.map((item) => [item.widgetId, item]));
  return widgetsWithSeries.map((widget) => {
    if (restricted.has(widget.id)) {
      return { widgetId: widget.id, series: (widget.series || []).map((series) => ({ widgetId: widget.id, seriesId: series.id, status: "restricted", error: NAMED_ATHLETES_REQUIRED, data: null })) };
    }
    const item = byWidget.get(widget.id) || { widgetId: widget.id, series: [] };
    return { ...item, series: item.series.map((series) => (series.data ? { ...series, data: { ...series.data, current: withoutConflictCandidates(series.data.current), comparison: withoutConflictCandidates(series.data.comparison) } } : series)) };
  });
}
