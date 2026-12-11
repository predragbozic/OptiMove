import { createHash } from "node:crypto";
import { conditionMatches } from "./sourceConditionRules.js";
import { exactConditionSql } from "./sourceConditionMatch.js";

import { SELECTED_CLUB_GPS_KEYS } from "./dashboardSelectedClubGps.js";
const legacyActivityMetric = new Map([
  ['total_distance', 'total_distance'],
  ['high_metabolic_load_distance', 'hmld_sum'],
  ['hmld_sum', 'hmld_sum'],
  ['duration', 'duration'],
]);

function mappingSignatures(definition, scope) {
  return [...new Set(definition.sources.filter(mapping => {
    const [session, component] = mapping.slice(-2);
    return scope === "component" ? component : scope === "session" ? session : session || component;
  }).map(mapping => JSON.stringify(mapping)))].sort();
}

export function confirmedDashboardZoneMismatch(source, candidates, scope, teamId = null) {
  const condition = source?.exact_condition;
  if (!["between", ">=", "<="].includes(condition?.operator) || !conditionMatches(condition,condition)) return false;
  const mappings = mappingSignatures(source, scope).map(JSON.parse);
  const confirmed = candidates.flatMap(candidate => candidate.verified_conditions ?? []).filter(evidence =>
    (!teamId || evidence.teamId === teamId) &&
    (scope === "component" ? evidence.component : scope === "session" ? evidence.session : evidence.session || evidence.component) &&
    evidence.range?.unit === condition.unit && conditionMatches(evidence.range,evidence.range) &&
    mappings.some(mapping => mapping[0] === evidence.fieldId && mapping[2] === evidence.family
      && mapping[3] === evidence.sourceVersionId && mapping[6]?.kind === evidence.ruleKind),
  );
  return confirmed.length > 0 && confirmed.every(evidence => !conditionMatches(condition,evidence.range));
}

export async function reviewClubTemplateMetrics(query, template, clubId, widgets, series, { lock = true, selectedIds = null, existing = false, teamId = null, showZoneWarnings = false } = {}) {
  const expectedSource = row => row.linkedSourceMetricId ?? (existing && row.club_metric_confirmation?.selectedId === row.metric_definition_id
    ? row.club_metric_confirmation.sourceId : row.metric_definition_id);
  const sourceIds = [...new Set(series.map(expectedSource).filter(Boolean))];
  const hintKeys = !existing || selectedIds ? [] : series.flatMap(row => expectedSource(row) ? [] :
    (row.template_metric_key_hints ?? []).map(hint => typeof hint?.key === "string" ? hint.key : null).filter(Boolean));
  const { rows } = await query(`
    select d.id, d.key, d.label, d.owner_scope, v.id as version_id, v.unit, v.value_type,
           v.condition_description, ${exactConditionSql("v.condition_description")} as exact_condition,
           v.daily_aggregation_method, to_jsonb(v)->'calculation' as calculation,
           coalesce((select jsonb_agg(jsonb_build_object(
               'teamId', a.team_id, 'fieldId', m.source_metric_definition_id, 'family', m.api_family,
               'sourceVersionId', mv.source_metric_version_id, 'ruleKind', to_jsonb(mv)->'condition_rule'->>'kind',
               'range', ${exactConditionSql("to_jsonb(a)->'matched_source_range'")},
               'session', mv.applies_to_session, 'component', mv.applies_to_drill) order by a.id)
             from training_load.source_metric_mappings m
             join training_load.source_metric_mapping_versions mv on mv.mapping_id=m.id and mv.status='active'
             join training_load.source_metric_mapping_activations a on a.mapping_version_id=mv.id and a.ended_at is null
             join public.teams t on t.id=a.team_id and t.club_id=$2 and coalesce(t.is_active,true)
             where ${showZoneWarnings ? 'true' : 'false'} and d.owner_scope='club' and m.source_system='gpexe' and m.owner_club_id=$2 and m.metric_definition_id=d.id
               and mv.metric_definition_version_id=v.id and m.owner_club_id=d.owner_club_id
               and to_jsonb(a)->>'matched_at' is not null
               and to_jsonb(a)->'matched_condition'=v.condition_description
               and to_jsonb(mv)->'condition_rule'->>'kind' in ('zone','event')), '[]') as verified_conditions,
           coalesce((select array_agg(c.scope_level order by c.scope_level)
             from training_load.metric_definition_scope_capabilities c where c.metric_definition_id=d.id), '{}') as scopes,
           coalesce((select jsonb_agg(proof.signature order by proof.id) from (
             select mv.id, jsonb_build_array(m.source_metric_definition_id, m.source_system,
               m.api_family, mv.source_metric_version_id, mv.parameter_fingerprint, mv.canonical_parameters,
               to_jsonb(mv)->'condition_rule', mv.scale / mv.scale_divisor, mv."offset",
               mv.applies_to_session, mv.applies_to_drill) as signature
             from training_load.source_metric_mappings m
             join training_load.source_metric_mapping_versions mv on mv.mapping_id=m.id
             where m.metric_definition_id=d.id and mv.status='active'
               and m.source_system='gpexe' and mv.metric_definition_version_id=v.id
               and (m.owner_club_id is null or (m.owner_club_id=$2 and exists(
                 select 1 from training_load.source_metric_mapping_activations a
                 join public.teams t on t.id=a.team_id and t.club_id=$2 and coalesce(t.is_active,true)
                 where a.mapping_version_id=mv.id and a.ended_at is null)))
             order by mv.id ${lock ? 'for share of mv' : ''}) proof), '[]') as sources,
           exists(select 1 from training_load.metric_definition_club_hides h
             where h.metric_definition_id=d.id and h.club_id=$2 and h.shown_at is null) as hidden
    from training_load.metric_definitions d
    join training_load.metric_definition_versions v on v.id=d.current_version_id
    where d.state='active' and ((d.owner_scope='system' and (d.id=any($1::uuid[]) or ${existing ? "(d.key in ('total_distance','duration','hmld_sum') or d.key=any($4::text[]))" : 'false'}))
      or (d.owner_scope='club' and d.owner_club_id=$2 and ($3::uuid[] is null or d.id=any($3) or d.id=any($1))))
    order by d.id ${lock ? 'for share of d,v' : ''}`, existing ? [sourceIds, clubId, selectedIds, hintKeys] : [sourceIds, clubId, selectedIds]);

  const byId = new Map(rows.map(row => [row.id, row]));
  const widgetsById = new Map(widgets.map(widget => [widget.id, widget]));
  const columns = series.filter(row => !row.built_in_series_key).sort((a, b) =>
    (widgetsById.get(a.widget_id).widget_order ?? 0) - (widgetsById.get(b.widget_id).widget_order ?? 0)
    || a.widget_id.localeCompare(b.widget_id) || a.series_order - b.series_order || a.id.localeCompare(b.id),
  ).map(row => {
    const widget = widgetsById.get(row.widget_id);
    const source = byId.get(expectedSource(row));
    const sourceMappings = source ? mappingSignatures(source, row.data_scope_level) : [];
    const supportsSelectedActivity = widget.widget_type === "table" && row.data_scope_level === "session"
      && !widget.presentation_config?.referenceConfig && !row.source_connection_id
      && ["all_with_conflicts", "api_import"].includes(row.source_policy);
    const options = rows.filter(candidate => {
      if (candidate.calculation?.kind === "ratio") {
        if (!["ratio", "max", "last", "none"].includes(row.analytical_aggregation)
          || row.aggregation_role_policy !== "all_including_derived") return false;
      } else if (row.analytical_aggregation === "ratio") return false;
      if ((candidate.hidden && !(existing && candidate.id === row.metric_definition_id)) || candidate.scopes.length && !candidate.scopes.includes(row.data_scope_level)) return false;
      if (!source) {
        return existing && !expectedSource(row) && row.template_metric_key_hints?.some(hint =>
          typeof hint === "object" && hint && hint.key === candidate.key
          && Object.hasOwn(hint, "unit") && hint.unit === candidate.unit
          && hint.valueType === candidate.value_type && hint.scopeLevel === row.data_scope_level);
      }
      if (source.scopes.length && !source.scopes.includes(row.data_scope_level)) return false;
      if (candidate.id === source.id) return true;
      if (existing && supportsSelectedActivity
        && source.owner_scope === "club" && candidate.owner_scope === "system" && legacyActivityMetric.get(source.key) === candidate.key
        && JSON.stringify(candidate.condition_description) === JSON.stringify(source.condition_description)
        && (!candidate.calculation || (candidate.key === "hmld_sum" && candidate.calculation.kind === "sum"))
        && !source.calculation && candidate.unit === source.unit
        && candidate.value_type === source.value_type && candidate.daily_aggregation_method === source.daily_aggregation_method) return true;
      return candidate.owner_scope === "club" && !candidate.calculation && !source.calculation
        && candidate.value_type === source.value_type && candidate.unit === source.unit
        && candidate.daily_aggregation_method === source.daily_aggregation_method
        && JSON.stringify(candidate.condition_description) === JSON.stringify(source.condition_description)
        && sourceMappings.length > 0
        && JSON.stringify(mappingSignatures(candidate, row.data_scope_level)) === JSON.stringify(sourceMappings);
    });
    const local = options.filter(option => option.owner_scope === "club");
    const zoneMismatch = showZoneWarnings && !local.length && confirmedDashboardZoneMismatch(source, rows.filter(candidate =>
      candidate.owner_scope === "club" && !candidate.hidden && candidate.unit === source?.unit
      && candidate.value_type === source?.value_type && (!candidate.scopes.length || candidate.scopes.includes(row.data_scope_level)),
    ), row.data_scope_level, teamId);
    const suggested = existing
      ? options.find(option => option.id === row.metric_definition_id)
      : local.length === 1 ? local[0] : local.length === 0 && options.length === 1 ? options[0] : null;
    return {
      seriesId: row.id, widget: widget.title, widgetRevision: widget.revision, order: row.series_order,
      label: row.display_label || source?.label || row.template_metric_key_hints?.[0]?.key || "Metric",
      ...(existing ? { currentId: row.metric_definition_id } : {}),
      sourceKey: source?.key ?? null, scopeLevel: row.data_scope_level, suggestedId: suggested?.id ?? null,
      ...(zoneMismatch ? {zoneMismatch:true} : {}),
      options: options.map(option => ({
        id: option.id, label: option.label, key: option.key, unit: option.unit,
        ownerScope: option.owner_scope, sourceId: source?.id ?? option.id,
        selectedActivityFallback: supportsSelectedActivity && option.owner_scope === 'system' && SELECTED_CLUB_GPS_KEYS.includes(option.key),
        includeDerived: existing && supportsSelectedActivity && source?.owner_scope === "club"
          && option.owner_scope === "system" && option.key === "hmld_sum",
        proof: createHash("sha256").update(JSON.stringify([
          row.data_scope_level, source?.version_id ?? option.version_id, option.version_id,
          source && option.id !== source.id && option.owner_scope === "club" ? sourceMappings : [],
        ])).digest("hex"),
      })),
    };
  });
  const revision = createHash("sha256").update(JSON.stringify([template.id, template.revision, clubId, columns,
    rows.filter(row => sourceIds.includes(row.id) || columns.some(column => column.options.some(option => option.id === row.id)))])).digest("hex");
  return { revision, columns };
}

export function confirmedTemplateMetricBindings(review, confirmation) {
  const { selections } = confirmation ?? {};
  if (confirmation?.revision !== review.revision || !Array.isArray(selections) || selections.length !== review.columns.length) return null;
  const bindings = new Map(selections.map(selection => [selection?.seriesId, selection?.metricDefinitionId]));
  if (bindings.size !== review.columns.length || !review.columns.every(column => {
    const selected = bindings.get(column.seriesId);
    return selected === null || column.options.some(option => option.id === selected);
  })) return null;
  return bindings;
}

export async function staleClubMetricBindings(query, widgets) {
  const byClub = new Map();
  for (const widget of widgets) {
    for (const series of widget.series) {
      const confirmation = series.club_metric_confirmation;
      if (!confirmation || confirmation.selectedId !== series.metric_definition_id) continue;
      if (!byClub.has(confirmation.clubId)) byClub.set(confirmation.clubId, []);
      byClub.get(confirmation.clubId).push(series);
    }
  }
  const stale = new Set();
  for (const [clubId, series] of byClub) {
    const selectedIds = [...new Set(series.map(row => row.metric_definition_id))];
    const sourceSeries = series;
    const review = await reviewClubTemplateMetrics(query, {}, clubId, widgets, sourceSeries, { lock: false, selectedIds, existing: true });
    const columns = new Map(review.columns.map(column => [column.seriesId, column]));
    for (const row of series) {
      const confirmation = row.club_metric_confirmation;
      const option = columns.get(row.id)?.options.find(candidate => candidate.id === confirmation.selectedId);
      if (row.data_scope_level !== confirmation.scope || option?.proof !== confirmation.proof) stale.add(row.id);
    }
  }
  return stale;
}

export async function revalidateClubMetricWidgets(query, widgets) {
  const stale = await staleClubMetricBindings(query, widgets);
  if (!stale.size) return widgets;
  return widgets.map(widget => ({
    ...widget,
    series: widget.series.map(series => stale.has(series.id) ? {
      ...series, metric_definition_id: null, resolution_status: "unresolved",
    } : series),
  }));
}

export async function readDashboardMetricProofs(query, series) {
  const active = series.filter(row => row.metric_proof_storage && row.metric_definition_id);
  for (const row of series) delete row.metric_proof_storage;
  if (!active.length) return;
  const { rows } = await query(
    "select series_id, proof from training_load.dashboard_club_metric_proofs where series_id=any($1::uuid[])",
    [active.map(row => row.id)],
  );
  const proofs = new Map(rows.map(row => [row.series_id, row.proof]));
  for (const row of active) {
    if (proofs.has(row.id)) row.club_metric_confirmation = proofs.get(row.id);
  }
}
