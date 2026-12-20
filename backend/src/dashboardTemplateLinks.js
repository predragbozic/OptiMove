import { createHash } from "node:crypto";
import { validRadarStyles } from "../../frontend/dashboard-radar-style.js";
import { isZoneMarker } from "../../frontend/table-reference-display.js";
import { validGalleryShape } from "./dashboardGallery/contract.js";
import { remapGalleryPresentation } from "./dashboardGallery/remap.js";
import { readDashboardMetricProofs } from "./dashboardTemplateMetricReview.js";

// Source ids are stable within a published template. Newly published rows
// receive destination-specific ids without exposing the authoring workspace.
function projectedId(dashboardId, type, sourceId) {
  const hex = createHash("sha256").update(JSON.stringify([dashboardId, type, sourceId])).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}

export function templateSeriesSignature(series) {
  return JSON.stringify([
    series.metric_definition_id, series.built_in_series_key, series.data_scope_level,
    series.template_metric_key_hints, series.source_policy, series.source_connection_id,
    series.club_metric_confirmation?.proof,
  ]);
}

export async function templateLinksInstalled(query) {
  return (await query("select to_regclass('training_load.dashboard_template_links') is not null as installed")).rows[0]?.installed === true;
}

export async function hasLinkedTemplate(query, dashboard) {
  if (!["club", "team"].includes(dashboard.owner_scope) || !await templateLinksInstalled(query)) return false;
  return (await query("select 1 from training_load.dashboard_template_links where dashboard_id=$1", [dashboard.id])).rowCount > 0;
}

export async function writeTemplateLink(query, { dashboardId, sourceId, pages, widgets, series }) {
  await query(
    "insert into training_load.dashboard_template_links (dashboard_id,source_dashboard_id) values ($1,$2)",
    [dashboardId, sourceId],
  );
  const objects = [
    ...[...pages].map(([source, local]) => ({type: "page", source, local})),
    ...[...widgets].map(([source, local]) => ({type: "widget", source, local})),
    ...series.map(({source, local}) => ({type: "series", source: source.id, local, signature: templateSeriesSignature(source)})),
  ];
  await query(
    `insert into training_load.dashboard_template_link_objects
       (dashboard_id,object_type,source_object_id,local_object_id,source_series_signature)
     select $1,type,source,local,to_jsonb(signature)
     from jsonb_to_recordset($2::jsonb) as r(type text,source uuid,local uuid,signature text)`,
    [dashboardId, JSON.stringify(objects)],
  );
}

function compatibleParent(parent, destination) {
  if (destination.owner_scope === "club") {
    return destination.is_template && parent.owner_scope === "system" && parent.is_template;
  }
  return destination.owner_scope === "team" && !destination.is_template &&
    parent.owner_scope === "club" && parent.is_template &&
    destination.link_team_club_id === parent.owner_club_id;
}

const portableDisplayKeys = ["tableColumns", "tableDimensions", "tableSummaries"];
const portableTableAppearance = [
  "names", "icons", "units", "domains", "categories", "info", "widgetHidden", "freezeHeader", "freezeColumns", "zoneChips",
  "boracGameRadar", "gameRadarOnly", "gameRadarTotal", "gameRadarTeamHistory", "componentRadar", "componentTableCustom",
];

function linkedDisplayConfig(source, local, metricIds) {
  if (!source && !local) return null;
  const result = { ...local, schemaVersion: source?.schemaVersion ?? local?.schemaVersion ?? 2 };
  for (const key of portableDisplayKeys) {
    if (source?.[key] !== undefined) result[key] = source[key];
    else delete result[key];
  }
  // Only the display fields are portable. Never forward reference IDs or filters.
  for (const [key, field] of [["numberFormat","maximumFractionDigits"], ["legend","visible"], ["valueLabels","visible"]]) {
    const value = source?.[key]?.[field];
    if (key === "numberFormat" ? Number.isInteger(value) && value >= 0 && value <= 6 : typeof value === "boolean") {
      result[key] = { [field]: value };
    } else delete result[key];
  }
  const tablePresentation = { ...local?.tablePresentation };
  for (const key of portableTableAppearance) {
    if (source?.tablePresentation?.[key] !== undefined) tablePresentation[key] = source.tablePresentation[key];
    else delete tablePresentation[key];
  }
  delete tablePresentation.radarStyles;
  delete tablePresentation.zoneMarker;
  if (isZoneMarker(source?.tablePresentation?.zoneMarker)) tablePresentation.zoneMarker = source.tablePresentation.zoneMarker;
  if (validRadarStyles(source?.tablePresentation?.radarStyles)) tablePresentation.radarStyles = source.tablePresentation.radarStyles;
  delete tablePresentation.componentTableColumns;
  const sourceColumns = source?.tablePresentation?.componentTableColumns;
  if (sourceColumns && typeof sourceColumns === "object" && !Array.isArray(sourceColumns)) {
    const columns = Object.entries(sourceColumns).flatMap(([key, column]) => {
      const localKey = metricIds.get(key);
      return localKey && typeof column?.tableOnly === "boolean" && ["average", "sum", null].includes(column.aggregation)
        ? [[localKey, { tableOnly: column.tableOnly, aggregation: column.aggregation }]] : [];
    });
    if (columns.length) tablePresentation.componentTableColumns = Object.fromEntries(columns);
  }
  if (Object.keys(tablePresentation).length) result.tablePresentation = tablePresentation;
  else delete result.tablePresentation;
  return result;
}

function linkedPresentation(source, local, seriesIds) {
  const projected = local && typeof local === "object" ? { ...local } : {};
  delete projected.chartShape;
  const shape = source?.schemaVersion === 1 ? source.chartShape : null;
  if (validGalleryShape(shape) && shape.seriesIds.every(id => seriesIds.has(id.toLowerCase()))) {
    projected.schemaVersion = 1;
    projected.chartShape = remapGalleryPresentation({ schemaVersion: 1, chartShape: shape }, seriesIds).chartShape;
  }
  return Object.keys(projected).some(key => key !== "schemaVersion") ? projected : null;
}

const seriesMetricKey = series => series.built_in_series_key ? "builtin:" + series.built_in_series_key : series.metric_definition_id;

// Pages and placement follow the published source. Content fields that may
// hold reference IDs or athlete filters deliberately stay destination-owned.
export function projectTemplateLayout(dashboardId, parent, local, mappings, { inheritClubBindings = false } = {}) {
  const map = new Map(mappings.map(row => [row.object_type + "/" + row.source_object_id, row]));
  const dstPages = new Map(local.pages.map(page => [page.id, page]));
  const dstWidgets = new Map(local.widgets.map(widget => [widget.id, widget]));
  const dstSeries = new Map(local.series.map(series => [series.id, series]));
  const key = (type, id) => map.get(type + "/" + id);
  const localId = (type, id) => key(type, id)?.local_object_id ?? projectedId(dashboardId, type, id);
  const pages = parent.pages.map(page => {
    const id = localId("page", page.id);
    const current = dstPages.get(id);
    return {
      id,
      dashboard_id: dashboardId,
      name: page.name,
      position: page.position,
      is_home: page.is_home,
      period_config: current?.period_config ?? null,
      default_filter: current?.default_filter ?? null,
      revision: page.revision + (current?.revision ?? 0),
      defaults_revision: current?.defaults_revision ?? 1,
    };
  });
  const sourceSeries = new Map();
  const series = parent.series.map(entry => {
    const id = localId("series", entry.id);
    const current = dstSeries.get(id);
    const mapping = key("series", entry.id);
    const signature = templateSeriesSignature(entry);
    const previous = mapping?.source_series_signature;
    sourceSeries.set(id, { id: entry.id, signature, metricId: entry.metric_definition_id });
    if (current && previous === signature && !mapping.metric_binding) {
      return {
        ...current,
        series_order: entry.series_order,
        axis: entry.axis,
        color: entry.color,
        display_label: entry.display_label,
      };
    }
    const binding = previous === signature ? mapping?.metric_binding : null;
    const inherited = inheritClubBindings && entry.club_metric_confirmation?.selectedId === entry.metric_definition_id
      ? entry.club_metric_confirmation : null;
    const confirmed = binding ?? inherited;
    return {
      id,
      widget_id: localId("widget", entry.widget_id),
      series_order: entry.series_order,
      axis: entry.axis,
      color: entry.color,
      display_label: entry.display_label,
      metric_definition_id: confirmed?.selectedId ?? null,
      built_in_series_key: entry.built_in_series_key ?? null,
      template_metric_key_hints: entry.template_metric_key_hints ?? null,
      source_policy: "all_with_conflicts",
      data_scope_level: entry.data_scope_level,
      analytical_aggregation: entry.analytical_aggregation,
      aggregation_role_policy: entry.aggregation_role_policy ?? "standalone_and_source_rollup",
      coverage_policy: entry.coverage_policy ?? "complete_and_partial",
      resolution_status: entry.built_in_series_key || confirmed ? "resolved" : "unresolved",
      ...(confirmed ? { club_metric_confirmation: confirmed } : {}),
    };
  });
  const localSeries = new Map(series.map(entry => [entry.id, entry]));
  const widgets = parent.widgets.map(widget => {
    const id = localId("widget", widget.id);
    const current = dstWidgets.get(id);
    const seriesIds = new Map();
    const candidateMetricIds = new Map();
    for (const source of parent.series.filter(row => row.widget_id === widget.id)) {
      const projected = localSeries.get(localId("series", source.id));
      if (!projected) continue;
      seriesIds.set(source.id.toLowerCase(), projected.id);
      const sourceKey = seriesMetricKey(source);
      const localKey = seriesMetricKey(projected);
      if (!sourceKey || !localKey) continue;
      const matches = candidateMetricIds.get(sourceKey) ?? new Set();
      matches.add(localKey);
      candidateMetricIds.set(sourceKey, matches);
    }
    const metricIds = new Map([...candidateMetricIds].flatMap(([key, matches]) => matches.size === 1 ? [[key, [...matches][0]]] : []));
    return {
      ...current,
      id,
      dashboard_id: dashboardId,
      page_id: localId("page", widget.page_id),
      title: widget.title,
      display_config: linkedDisplayConfig(widget.display_config, current?.display_config, metricIds),
      presentation_config: linkedPresentation(widget.presentation_config, current?.presentation_config, seriesIds),
      widget_type: widget.widget_type,
      state: widget.state,
      group_by: widget.group_by,
      widget_order: widget.widget_order,
      mobile_order: widget.mobile_order,
      x: widget.x,
      y: widget.y,
      width: widget.width,
      height: widget.height,
      revision: widget.revision + (current?.revision ?? 0),
    };
  });
  return { pages, widgets, series, sourceSeries };
}

// Resolve through at most the two permitted hops (System → Club → Team).
// An archived source still has its last publication; no draft is consulted.
export async function linkedDashboardContent(query, destination, readLocal, depth = 0) {
  if (depth > 1 || !["club", "team"].includes(destination.owner_scope) || !await templateLinksInstalled(query)) return null;
  const { rows: [link] } = await query(
    `select to_jsonb(l)->'frozen_source' as frozen_source, to_jsonb(d) as parent, team.club_id as link_team_club_id
     from training_load.dashboard_template_links l
     left join training_load.dashboards d on d.id = l.source_dashboard_id
     left join public.teams team on team.id = $2 where l.dashboard_id = $1`,
    [destination.id, destination.owner_team_id ?? null],
  );
  if (!link) return null;
  const parent = link.parent ?? link.frozen_source?.owner;
  if (!parent || !compatibleParent(parent, { ...destination, link_team_club_id: link.link_team_club_id })) return null;
  const local = await readLocal(query, destination.id);
  const mappings = await query("select * from training_load.dashboard_template_link_objects where dashboard_id=$1", [destination.id]);
  const source = link.parent ? await linkedDashboardContent(query, link.parent, readLocal, depth + 1) : null;
  const layout = link.frozen_source ?? source ?? await readLocal(query, parent.id);
  const projected = projectTemplateLayout(destination.id, layout, local, mappings.rows, {
    inheritClubBindings: destination.owner_scope === "team",
  });
  return { ...projected, sourceFrozen: Boolean(link.frozen_source), sourceRetired: parent?.status === "archived" || source?.sourceRetired === true };
}

export async function freezeTemplateLinks(query, source) {
  if (!await templateLinksInstalled(query)) return;
  const { rowCount } = await query("select 1 from training_load.dashboard_template_links where source_dashboard_id=$1 limit 1", [source.id]);
  if (!rowCount) return;
  const content = await linkedDashboardContent(query, source, readDashboardTemplateRows)
    ?? await readDashboardTemplateRows(query, source.id);
  const { pages, widgets, series } = content;
  const { id, owner_scope, owner_club_id, is_template } = source;
  const owner = { id, owner_scope, owner_club_id, is_template };
  await query(
    `update training_load.dashboard_template_links
     set source_dashboard_id = null, frozen_source = $2::jsonb where source_dashboard_id = $1`,
    [source.id, JSON.stringify({ owner, pages, widgets, series })],
  );
}

export async function readDashboardTemplateRows(query, dashboardId) {
  const { rows: [content] } = await query(
    `with widgets as (select * from training_load.dashboard_widgets where dashboard_id=$1)
     select
       coalesce((select jsonb_agg(p order by p.position,p.id) from training_load.dashboard_pages p where p.dashboard_id=$1),'[]') as pages,
       coalesce((select jsonb_agg(w order by w.widget_order,w.id) from widgets w),'[]') as widgets,
       coalesce((select jsonb_agg(to_jsonb(s)||jsonb_build_object('metric_proof_storage',
          to_regclass('training_load.dashboard_club_metric_proofs') is not null) order by s.widget_id,s.series_order,s.id)
          from training_load.dashboard_widget_series s join widgets w on w.id=s.widget_id),'[]') as series`,
    [dashboardId],
  );
  await readDashboardMetricProofs(query, content.series);
  return content;
}

export async function confirmLinkedTemplateMetrics(query, dashboardId, entries) {
  if (!entries.length) return 0;
  const result = await query(
    `insert into training_load.dashboard_template_link_objects
       (dashboard_id,object_type,source_object_id,local_object_id,source_series_signature,metric_binding)
     select $1,'series',source,local,to_jsonb(signature),proof
     from jsonb_to_recordset($2::jsonb) as r(source uuid,local uuid,signature text,proof jsonb)
     on conflict (dashboard_id,object_type,source_object_id) do update
       set source_series_signature=excluded.source_series_signature,metric_binding=excluded.metric_binding`,
    [dashboardId, JSON.stringify(entries)],
  );
  return result.rowCount;
}
