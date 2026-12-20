// Training Load Analysis Dashboard — widgets, series, and layout. Every
// WRITE below calls exactly one of the 15 sanctioned SQL functions
// (migrations_v2 v17) — never a raw INSERT/UPDATE/DELETE against
// dashboard_widgets/dashboard_widget_series. Pure service functions
// taking an already-resolved dashboard row (the caller — routes/
// trainingLoadDashboard.js — has already authorized it via
// canManageDashboardRow before any of these are reached).
import { assertDashboardAggregation } from "./dashboardRatios.js";
import { query } from "./db.js";
import { isMetricVisibleToDashboard, isSourceConnectionVisibleToDashboard } from "./trainingLoadDashboardAccess.js";
import { calculatedDefinitionSql } from "./calculatedValues.js";

function httpError(status, message, code) {
  const e = new Error(message);
  e.httpStatus = status;
  if (code) e.code = code;
  return e;
}

// Every sanctioned function's own stale-revision RAISE explicitly sets
// `errcode = '40001'` (a real SQLSTATE, "serialization_failure" family) —
// deliberately distinct from the generic 'P0001' (plain RAISE EXCEPTION)
// every OTHER business-rule violation in this schema uses, so the two
// can be told apart here without any string matching on the message.
// Deliberately NEVER forwards the raw DB message to the caller — every
// trigger/function message in this schema can name internal ids, table
// names, or another workspace's owner_scope/club/team, none of which may
// ever reach an HTTP client (see routes/trainingLoadDashboard.js's
// respondToServiceError, which applies the same rule to every OTHER raw
// pg error that reaches the route layer without having gone through this
// function first).
function toStaleOrRaise(error) {
  if (error?.code === "40001") throw httpError(409, "Stale revision — reload and retry.", "staleRevision");
  // '40002' — training_load.assert_dashboard_writable() (v17), the archived-
  // dashboard read-only gate every dashboard-hierarchy-mutating sanctioned
  // function now calls right after locking the dashboard row.
  if (error?.code === "40002") throw httpError(409, "This dashboard is archived and is read-only.", "dashboardArchived");
  if (error?.code === "P0001") throw httpError(400, "Invalid request.", "invalidRequest");
  throw error;
}

async function assertOwnsWidget(dashboardId, widgetId, runQuery) {
  const r = await runQuery(`select 1 from training_load.dashboard_widgets where id = $1 and dashboard_id = $2`, [widgetId, dashboardId]);
  if (!r.rowCount) throw httpError(404, "Widget not found on this dashboard.");
}

// Application-layer pre-checks (finding #7 of the 3B2 corrective round) —
// mirror the exact DB trigger visibility predicate so a foreign or
// nonexistent metric/source-connection reference maps to a clean,
// info-hiding 404 HERE, before ever reaching the trigger (whose own
// message must never reach the client). A metric must also be ACTIVE —
// same "may only be NEWLY bound to an active metric" rule the trigger
// itself enforces.
// v79: the service checks aggregation compatibility before sanctioned writes.
async function assertMetricReferenceOk(dashboardRow, metricDefinitionId, runQuery) {
  if (!metricDefinitionId) return;
  const { visible, def } = await isMetricVisibleToDashboard(dashboardRow, metricDefinitionId, runQuery);
  if (!visible || !def || def.state !== "active") throw httpError(404, "Metric not found.");
  return def;
}
async function assertSourceConnectionReferenceOk(dashboardRow, sourceConnectionId, runQuery) {
  if (!sourceConnectionId) return;
  const { visible, conn } = await isSourceConnectionVisibleToDashboard(dashboardRow, sourceConnectionId, runQuery);
  // Nonexistent, foreign, AND inactive/archived all collapse to the SAME
  // info-hiding 404 — an inactive connection's mere existence (and its
  // active/inactive state) is not something a caller who can't otherwise
  // see it should be able to distinguish either.
  if (!visible || !conn || conn.state !== "active") throw httpError(404, "Source connection not found.");
}

// ------------------------------------------------------------
// Real BATCH template-hint resolution against the CURRENT catalog —
// mirrors the design proof's own resolveTemplateHint() (test-harness.mjs)
// semantics per series, but resolves EVERY hint-bearing series of a clone
// in one pass (merge-readiness corrective round, finding #6). `runQuery`
// lets a caller pass either the pooled query() (a standalone resolve
// call) or a transactional client's own bound query (cloneDashboard, so
// resolution participates in the clone's own atomic transaction).
//
// `seriesSpecs` — an array of `{ sourceSeriesId, hints }`, one entry per
// hint-bearing series being cloned. Exactly TWO set-based SQL statements
// resolve the WHOLE batch, regardless of how many series or hints it
// holds: one candidate-definitions query covering every DISTINCT key any
// hint in the batch names, and one scope-capabilities query covering
// every candidate definition that query found. Everything past that is
// pure in-memory filtering — per-series fallback order (try hint[0],
// fall through to hint[1], ... on zero matches) is preserved exactly,
// and a series's OWN candidate set is only ever assembled from
// candidates that already passed the workspace-visibility predicate in
// the first query — never a wider set than the equivalent per-series
// resolution would have produced.
// ------------------------------------------------------------
export async function resolveTemplateSeriesBatchForWorkspace(runQuery, seriesSpecs, { dataWorkspaceType, dataWorkspaceScopeId, ownerUserId }) {
  const q = runQuery.query ? runQuery.query.bind(runQuery) : runQuery;
  const results = new Map();
  const allKeys = new Set();
  for (const spec of seriesSpecs) {
    for (const hint of spec.hints) {
      allKeys.add(typeof hint === "string" ? hint : hint.key);
    }
  }
  if (allKeys.size === 0) {
    for (const spec of seriesSpecs) results.set(spec.sourceSeriesId, { status: "unresolved", candidateIds: [] });
    return results;
  }

  // Statement 1/2: every candidate definition for every distinct key this
  // batch could possibly need, already filtered by workspace visibility.
  const candidateRows = await q(
    `select d.id, d.key, mdv.value_type, mdv.unit, d.owner_scope, to_jsonb(mdv.*)->'calculation'->>'kind' as calculation_kind,
       (d.owner_scope = 'system' and $2 = 'club'
          and exists (select 1 from training_load.metric_definition_club_hides ch
                       where ch.club_id = $3 and ch.metric_definition_id = d.id and ch.shown_at is null)) as hidden_in_club
     from training_load.metric_definitions d
     join training_load.metric_definition_versions mdv on mdv.id = d.current_version_id
     where d.key = any($1::text[]) and d.state = 'active'
       and ($2 <> 'athlete' or not ${calculatedDefinitionSql("d")})
       and (
         d.owner_scope = 'system'
         or (d.owner_scope = 'club' and $2 = 'club' and d.owner_club_id = $3)
         or (d.owner_scope = 'team' and $2 = 'team' and d.owner_team_id = $3)
         or (d.owner_scope = 'user' and d.owner_user_id = $4)
       )`,
    [[...allKeys], dataWorkspaceType, dataWorkspaceScopeId, ownerUserId],
  );
  const candidatesByKey = new Map();
  for (const row of candidateRows.rows) {
    if (!candidatesByKey.has(row.key)) candidatesByKey.set(row.key, []);
    candidatesByKey.get(row.key).push(row);
  }

  // Statement 2/2: every scope-capability row for every candidate the
  // first query found — one query, not one per hint or per candidate.
  const capsByDefinition = new Map();
  const allCandidateIds = candidateRows.rows.map((r) => r.id);
  if (allCandidateIds.length) {
    const capRows = await q(
      `select metric_definition_id, scope_level from training_load.metric_definition_scope_capabilities where metric_definition_id = any($1::uuid[])`,
      [allCandidateIds],
    );
    for (const cap of capRows.rows) {
      if (!capsByDefinition.has(cap.metric_definition_id)) capsByDefinition.set(cap.metric_definition_id, new Set());
      capsByDefinition.get(cap.metric_definition_id).add(cap.scope_level);
    }
  }

  for (const spec of seriesSpecs) {
    let outcome = { status: "unresolved", candidateIds: [] };
    for (const hint of spec.hints) {
      const key = typeof hint === "string" ? hint : hint.key;
      let rows = (candidatesByKey.get(key) || []).filter(row => row.calculation_kind === 'ratio'
        ? ['ratio','max','last','none'].includes(spec.analyticalAggregation) && spec.aggregationRolePolicy === 'all_including_derived'
        : spec.analyticalAggregation !== 'ratio');
      if (typeof hint === "object") {
        if (hint.valueType) rows = rows.filter((r) => r.value_type === hint.valueType);
        if (Object.prototype.hasOwnProperty.call(hint, "unit")) rows = rows.filter((r) => r.unit === hint.unit);
        if (hint.scopeLevel) {
          rows = rows.filter((r) => {
            const caps = capsByDefinition.get(r.id);
            if (!caps || caps.size === 0) return true; // no capability rows configured -> not blocked, same rule as the live DB trigger
            return caps.has(hint.scopeLevel);
          });
        }
      }
      // v53 (J15 section 4.4): in club X's data workspace, AFTER the hint's
      // filters, a system definition club X hides is left out only while a
      // club X definition is still among this hint's rows - so the copy
      // resolves, and a club template never ends unresolved because of a
      // hide. hidden_in_club is false outside a club data workspace, so a
      // team data workspace (and every other) is unchanged: hiding is not an
      // access boundary.
      if (dataWorkspaceType === "club" && rows.some((r) => r.owner_scope === "club")) {
        rows = rows.filter((r) => !r.hidden_in_club);
      }
      if (rows.length === 0) continue;
      if (rows.length === 1) { outcome = { status: "resolved", candidateIds: [rows[0].id] }; break; }
      // 2+ equally-valid candidates — the DB's own resolution_status CHECK
      // only allows 'resolved'/'unresolved'/'ambiguous' (dashboard_widget_
      // series, v16); this must be 'ambiguous', never a made-up fourth
      // status, and never an auto-picked winner.
      outcome = { status: "ambiguous", candidateIds: rows.map((r) => r.id) };
      break;
    }
    results.set(spec.sourceSeriesId, outcome);
  }
  return results;
}

// ------------------------------------------------------------
// Layout.
// ------------------------------------------------------------

export async function replaceLayout(dashboardId, { expectedRevision, layout }, runQuery = query) {
  try {
    const r = await runQuery(`select * from training_load.replace_dashboard_layout($1, $2, $3)`, [dashboardId, expectedRevision, JSON.stringify(layout)]);
    return { widgets: r.rows };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

export async function updateWidgetLayout(dashboardId, widgetId, { expectedWidgetRevision, x, y, width, height, mobileOrder }, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  try {
    const r = await runQuery(`select * from training_load.update_widget_layout($1,$2,$3,$4,$5,$6,$7)`, [widgetId, expectedWidgetRevision, x, y, width, height, mobileOrder]);
    return { widget: r.rows[0] };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

// ------------------------------------------------------------
// Widgets.
// ------------------------------------------------------------

export function hasDashboardTableDisplayConfig(config) {
  return config != null && ["tableColumns", "tableDimensions", "tableSummaries", "tableCriteria", "tablePresentation"]
    .some((field) => Object.hasOwn(config, field));
}

export async function createWidget(dashboardId, { expectedDashboardRevision, widgetType, title, widgetOrder, x, y, width, height, mobileOrder, groupBy, displayConfig, localFilterOverride, presentation }, runQuery = query) {
  try {
    const createParameters = [dashboardId, expectedDashboardRevision, widgetType, title, widgetOrder, x, y, width, height, mobileOrder, groupBy ?? "day", displayConfig ? JSON.stringify(displayConfig) : null, localFilterOverride ? JSON.stringify(localFilterOverride) : null];
    if (presentation !== undefined) createParameters.push(JSON.stringify(presentation.value));
    const r = await runQuery(
      presentation === undefined
        ? `select * from training_load.create_widget($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`
        : `select * from training_load.create_widget_with_presentation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      createParameters,
    );
    return { widgetId: r.rows[0].widget_id, dashboardRevision: r.rows[0].dashboard_revision };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

// The client may edit the appearance, but may never choose or clear the
// published offer through a widget PATCH. Both routes validate the request
// before restoring this server-owned field from the same locked widget.
export function keepPublishedOffer(display, stored) {
  return stored?.systemReferenceOffer
    ? { ...display, systemReferenceOffer: stored.systemReferenceOffer }
    : display;
}

export async function updateWidgetContent(dashboardId, widgetId, body, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  if (body.displayConfig) {
    const current = await runQuery("select display_config from training_load.dashboard_widgets where id=$1 and dashboard_id=$2 for update", [widgetId, dashboardId]);
    body = { ...body, displayConfig: keepPublishedOffer(body.displayConfig, current.rows[0]?.display_config) };
  }
  // PATCH semantics (merge-readiness corrective round, finding #7) —
  // exactly one rule, no client-facing clear flag: an ABSENT key means no
  // change; an explicit `null` means clear; any other value means
  // replace. The SQL function's own p_clear_local_filter_override
  // parameter stays (an internal JS<->SQL contract, not a client-facing
  // field) — it is DERIVED here from hasOwnProperty+null, never read
  // directly off the request body.
  const hasLocalFilterOverride = Object.prototype.hasOwnProperty.call(body, "localFilterOverride");
  const clearLocalFilterOverride = hasLocalFilterOverride && body.localFilterOverride === null;
  const hasPresentation = Object.prototype.hasOwnProperty.call(body, "presentation");
  try {
    const updateParameters = [
      widgetId, body.expectedWidgetRevision, body.widgetType ?? null, body.title ?? null, body.groupBy ?? null,
      body.state ?? null, body.displayConfig ? JSON.stringify(body.displayConfig) : null,
      body.localFilterOverride ? JSON.stringify(body.localFilterOverride) : null, clearLocalFilterOverride,
    ];
    if (hasPresentation) updateParameters.push(body.presentation.mode, body.presentation.mode === "replace" ? JSON.stringify(body.presentation.value) : null);
    const r = await runQuery(
      hasPresentation
        ? `select * from training_load.update_widget_content_with_presentation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`
        : `select * from training_load.update_widget_content($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      updateParameters,
    );
    return { widget: r.rows[0] };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

export async function deleteWidget(dashboardId, widgetId, { expectedWidgetRevision }, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  try {
    const r = await runQuery(`select * from training_load.delete_widget($1, $2)`, [widgetId, expectedWidgetRevision]);
    return { dashboard: r.rows[0] };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

// ------------------------------------------------------------
// Series.
// ------------------------------------------------------------

// resolutionStatus/templateResolutionCandidates are no longer accepted at
// all (see routes/trainingLoadDashboard.js's ADD_SERIES_KEYS — sending
// either is now a plain "unknown field" 400) — training_load.add_series()
// (v17) derives both authoritatively, server-side, every time (finding
// #5). templateMetricKeyHints is likewise rejected by the route whenever
// metricDefinitionId is also present — a metric-backed template series'
// hint is ALWAYS the server's own snapshot of the locked definition, so
// this function never even attempts to forward a client-supplied hint
// alongside a real binding.
export async function addSeries(dashboardId, widgetId, body, createdByUserId, dashboardRow, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  const metric = await assertMetricReferenceOk(dashboardRow, body.metricDefinitionId, runQuery);
  const aggregation = body.analyticalAggregation ?? (metric?.calculation_kind === 'ratio' ? 'ratio' : 'sum');
  const rolePolicy = body.aggregationRolePolicy ?? (metric?.calculation_kind === 'ratio' ? 'all_including_derived' : 'standalone_and_source_rollup');
  assertDashboardAggregation(metric?.calculation_kind ? { kind: metric.calculation_kind } : null, aggregation, rolePolicy);
  await assertSourceConnectionReferenceOk(dashboardRow, body.sourceConnectionId, runQuery);
  // A built-in series has no Metrics-Core provenance concept at all — the
  // table's own CHECK requires source_policy='not_applicable' (and no
  // source_connection_id) whenever built_in_series_key is set, so the
  // general 'all_with_conflicts' default is wrong specifically for this
  // case and must never be applied to it.
  const defaultSourcePolicy = body.builtInSeriesKey ? "not_applicable" : "all_with_conflicts";
  try {
    const r = await runQuery(
      `select * from training_load.add_series($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        widgetId, body.expectedWidgetRevision, body.seriesOrder,
        body.metricDefinitionId ?? null, body.builtInSeriesKey ?? null,
        body.templateMetricKeyHints ? JSON.stringify(body.templateMetricKeyHints) : null,
        body.axis ?? "primary", body.color ?? null, body.displayLabel ?? null,
        body.sourcePolicy ?? defaultSourcePolicy, body.sourceConnectionId ?? null,
        body.dataScopeLevel ?? "session", aggregation,
        rolePolicy, body.coveragePolicy ?? "complete_and_partial",
        body.comparisonPeriod ?? null, createdByUserId,
      ],
    );
    return { seriesId: r.rows[0].series_id, widgetRevision: r.rows[0].widget_revision };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

export async function updateSeries(dashboardId, widgetId, seriesId, body, dashboardRow, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  if (body.sourceConnectionId) await assertSourceConnectionReferenceOk(dashboardRow, body.sourceConnectionId, runQuery);
  const existing = (await runQuery('select metric_definition_id, analytical_aggregation, aggregation_role_policy from training_load.dashboard_widget_series where id=$1 and widget_id=$2', [seriesId, widgetId])).rows[0];
  if (!existing) throw httpError(404, 'Series not found.');
  const visible = existing.metric_definition_id ? await isMetricVisibleToDashboard(dashboardRow, existing.metric_definition_id, runQuery) : null;
  assertDashboardAggregation(visible?.def?.calculation_kind ? { kind: visible.def.calculation_kind } : null,
    body.analyticalAggregation ?? existing.analytical_aggregation, body.aggregationRolePolicy ?? existing.aggregation_role_policy);
  // PATCH semantics (finding #3): absent = no change, explicit null =
  // clear, value = replace — derived here, never a client-facing flag.
  const hasColor = Object.prototype.hasOwnProperty.call(body, "color");
  const clearColor = hasColor && body.color === null;
  const hasDisplayLabel = Object.prototype.hasOwnProperty.call(body, "displayLabel");
  const clearDisplayLabel = hasDisplayLabel && body.displayLabel === null;
  const hasComparisonPeriod = Object.prototype.hasOwnProperty.call(body, "comparisonPeriod");
  const clearComparisonPeriod = hasComparisonPeriod && body.comparisonPeriod === null;
  try {
    const r = await runQuery(
      `select * from training_load.update_series($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [
        seriesId, widgetId, body.expectedWidgetRevision,
        body.axis ?? null, body.color ?? null, clearColor,
        body.displayLabel ?? null, clearDisplayLabel,
        body.sourcePolicy ?? null, body.sourceConnectionId ?? null,
        body.dataScopeLevel ?? null, body.analyticalAggregation ?? null,
        body.aggregationRolePolicy ?? null, body.coveragePolicy ?? null,
        body.comparisonPeriod ?? null, clearComparisonPeriod,
      ],
    );
    return { seriesId: r.rows[0].series_id, widgetRevision: r.rows[0].widget_revision };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

export async function deleteSeries(dashboardId, widgetId, seriesId, { expectedWidgetRevision }, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  try {
    const r = await runQuery(`select * from training_load.delete_series($1, $2, $3)`, [seriesId, widgetId, expectedWidgetRevision]);
    return { widgetRevision: r.rows[0].widget_revision };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

export async function reorderSeries(dashboardId, widgetId, { expectedWidgetRevision, order }, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  try {
    const r = await runQuery(`select * from training_load.reorder_series($1, $2, $3)`, [widgetId, expectedWidgetRevision, JSON.stringify(order)]);
    return { widgetRevision: r.rows[0].widget_revision };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}

export async function resolveSeriesBinding(dashboardId, widgetId, seriesId, { expectedWidgetRevision, metricDefinitionId }, dashboardRow, runQuery = query) {
  await assertOwnsWidget(dashboardId, widgetId, runQuery);
  const metric = await assertMetricReferenceOk(dashboardRow, metricDefinitionId, runQuery);
  const existing = (await runQuery("select analytical_aggregation, aggregation_role_policy from training_load.dashboard_widget_series where id=$1 and widget_id=$2", [seriesId, widgetId])).rows[0];
  if (!existing) throw httpError(404, "Series not found.");
  assertDashboardAggregation(metric?.calculation_kind ? { kind: metric.calculation_kind } : null, existing.analytical_aggregation, existing.aggregation_role_policy);
  try {
    const r = await runQuery(`select * from training_load.resolve_series_binding($1, $2, $3, $4)`, [seriesId, widgetId, expectedWidgetRevision, metricDefinitionId]);
    return { seriesId: r.rows[0].series_id, widgetRevision: r.rows[0].widget_revision };
  } catch (error) {
    return toStaleOrRaise(error);
  }
}
