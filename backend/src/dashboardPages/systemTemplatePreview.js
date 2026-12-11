import { nativeSystemReferenceInstalled } from "../dashboardReferences/systemCatalog.js";
import { resolveReferenceContext } from "../dashboardReferences/access.js";
import { dashboardReferenceView } from "../trainingLoadDashboardCatalog.js";
import { canViewDashboardRow } from "../trainingLoadDashboardAccess.js";
import { linkedDashboardContent, readDashboardTemplateRows, templateLinksInstalled } from "../dashboardTemplateLinks.js";
import { reviewClubTemplateMetrics, revalidateClubMetricWidgets } from "../dashboardTemplateMetricReview.js";
import { validFixedReferencePolicy } from "../dashboardReferences/fixedThresholds.js";
import { namedReferenceRules } from "../../../frontend/fixed-reference-zones.js";

const notFound = () => Object.assign(new Error("notFound"), { code: "notFound", httpStatus: 404 });

export async function resolvePlatformTemplateActivity(query, filter, period, shell) {
  if (!filter.activityId) return null;
  const { rows: [activity] } = await query(
    `select coalesce(t.club_id,a.owner_club_id) as "clubId", t.id as "teamId",
       a.occurred_local_date::text as "day"
      from training.activities a
      left join public.teams t on t.id=a.owner_team_id and a.owner_scope='team' and coalesce(t.is_active,true)
      where a.id=$1 and a.lifecycle_state<>'superseded'
        and (a.owner_scope='club' and a.owner_club_id is not null or t.club_id is not null)`,
    [filter.activityId],
  );
  if (!activity || activity.day < period.dateFrom || activity.day > period.dateTo
    || shell?.clubIds.length && !shell.clubIds.includes(activity.clubId)
    || shell?.teamIds.length && !shell.teamIds.includes(activity.teamId)) throw notFound();
  return {
    organizationOnly: true, clubIds: [activity.clubId],
    teamIds: activity.teamId ? [activity.teamId] : [], athleteIds: shell?.athleteIds ?? [],
  };
}

export async function resolveSystemTemplatePreview(query, target, filter, period, shell) {
  if (!filter.activityId) return { status: "chooseActivity" };
  const clubId = target.workspace.dataWorkspaceScopeId;
  if (shell?.clubIds.some(id => id !== clubId) || shell?.teamIds.length > 1) throw notFound();
  const { rows: [activity] } = await query(
    `select a.owner_team_id as "teamId", a.occurred_local_date::text as "day"
      from training.activities a
      join public.teams t on t.id=a.owner_team_id and t.club_id=$2 and coalesce(t.is_active,true)
      where a.id=$1 and a.owner_scope='team' and a.lifecycle_state<>'superseded'
       and ($3::uuid is null or t.id=$3)`,
    [filter.activityId, clubId, shell?.teamIds[0] ?? null],
  );
  if (!activity || activity.day < period.dateFrom || activity.day > period.dateTo) throw notFound();
  return {
    clubId, teamId: activity.teamId, missingMetrics: false, missingReferences: false,
    shell: { organizationOnly: true, clubIds: [clubId], teamIds: [activity.teamId], athleteIds: shell?.athleteIds ?? [] },
  };
}

async function linkedBindings(query, target, clubId) {
  if (!await templateLinksInstalled(query)) return null;
  const { rows } = await query(
    `select d.* from training_load.dashboard_template_links l
      join training_load.dashboards d on d.id=l.dashboard_id
      where l.source_dashboard_id=$1 and d.owner_scope='club' and d.owner_club_id=$2
        and d.is_template and d.status='active' order by d.id`, [target.dashboard.id, clubId],
  );
  const readable = rows.filter(dashboard => canViewDashboardRow(target.req, dashboard, target.workspace));
  if (readable.length !== 1) return null;
  const dashboard = readable[0];
  const content = await linkedDashboardContent(query, dashboard, readDashboardTemplateRows);
  if (!content) return null;
  const mappings = new Map((await query(
    `select source_object_id,local_object_id from training_load.dashboard_template_link_objects
      where dashboard_id=$1 and object_type='widget'`, [dashboard.id],
  )).rows.map(row => [row.source_object_id, row.local_object_id]));
  return {
    widgets: new Map(content.widgets.map(row => [row.id, row])),
    series: new Map(content.series.map(row => [content.sourceSeries.get(row.id)?.id, row])),
    mappings,
  };
}

async function compatibleReference(query, preview, targets, pinned, teamReferencesAllowed) {
  if (!targets.length) return null;
  const { rows } = await query(
    `select t.id as "tableId", v.id as "versionId", t.owner_team_id as "teamId",
        a.team_id is not null as assigned, v.fixed_thresholds as rules,
        (select jsonb_object_agg(c.definition_id,c.unit)
         from training_load.dashboard_reference_columns c
         where c.version_id=v.id) as units
      from training_load.dashboard_reference_tables t
      left join training_load.dashboard_reference_team_assignments a on a.table_id=t.id and a.team_id=$2 and $5
      join training_load.dashboard_reference_versions v on v.table_id=t.id and v.published
        and (v.id=coalesce(a.version_id,t.published_version_id) or v.id=$4)
      where t.club_id=$1 and (t.owner_team_id is null or ($5 and t.owner_team_id=$2))
        and (not t.archived or (t.id=$3 and v.id=$4))`,
    [preview.clubId, preview.teamId, pinned?.tableId ?? null, pinned?.versionId ?? null, teamReferencesAllowed],
  );
  const compatible = rows.filter(reference => targets.every(([id, targetName, unit]) =>
    typeof unit === "string" && reference.units?.[id] === unit &&
    validFixedReferencePolicy(reference.rules?.[id]) && namedReferenceRules(reference.rules[id], targetName).length));
  const linked = compatible.find(row => row.tableId === pinned?.tableId && row.versionId === pinned?.versionId);
  if (linked) return linked;
  const team = compatible.filter(row => row.teamId || row.assigned);
  const candidates = team.length ? team : compatible;
  return candidates.length === 1 ? candidates[0] : null;
}

export async function previewTemplateWidgets(query, target, preview, widgets) {
  const sourceSeries = widgets.flatMap(widget => widget.series);
  const linked = await linkedBindings(query, target, preview.clubId);
  const referenceContext = await resolveReferenceContext({
    ...target.req, _resolvedDataWorkspacePromise: Promise.resolve(target.workspace),
  });
  const canReadReferences = referenceContext?.owner.clubId === preview.clubId &&
    await dashboardReferenceView(query,target.req,preview.clubId);
  const teamReferencesAllowed = canReadReferences &&
    await dashboardReferenceView(query,target.req,preview.clubId,preview.teamId);
  const offerIds = [...new Set(widgets.map(widget=>widget.display_config?.systemReferenceOffer?.id).filter(Boolean))];
  const review = await reviewClubTemplateMetrics(query,target.dashboard,preview.clubId,widgets,sourceSeries,{
    lock:false, teamId:preview.teamId, showZoneWarnings:canReadReferences,
  });
  const nativeIds = canReadReferences && offerIds.length && await nativeSystemReferenceInstalled(query) ? new Set((await query(
    "select id from training_load.dashboard_reference_system_templates where id=any($1::uuid[]) and source_version_id is null and withdrawn_at is null",
    [offerIds],
  )).rows.map(row=>row.id)) : new Set();
  preview.zoneMismatchLabels = [...new Set(review.columns.filter(column=>column.zoneMismatch).map(column=>column.label))];
  const columns = new Map(review.columns.map(column => [column.seriesId, column]));
  const output = widgets.map(widget => {
    const { tableCriteria, systemReferenceOffer, ...display } = widget.display_config ?? {};
    const { referenceConfig, ...presentation } = widget.presentation_config ?? {};
    const series = widget.series.map(item => {
      if (item.built_in_series_key) return item;
      const binding = linked?.series.get(item.id);
      const column = columns.get(item.id);
      const selected = binding ? binding.metric_definition_id : column?.suggestedId;
      const option = column?.options.find(candidate => candidate.id === selected);
      if (!option) preview.missingMetrics = true;
      return {
        ...item, source_connection_id: null, source_policy: "all_with_conflicts",
        metric_definition_id: option?.id ?? null, resolution_status: option ? "resolved" : "unresolved",
        club_metric_confirmation: binding?.club_metric_confirmation,
      };
    });
    if (display.tablePresentation?.componentTableColumns) {
      const sourceColumns = display.tablePresentation.componentTableColumns;
      display.tablePresentation = { ...display.tablePresentation, componentTableColumns: Object.fromEntries(
        series.flatMap((item, index) => {
          const source = widget.series[index];
          const from = source.metric_definition_id ?? ("builtin:" + source.built_in_series_key);
          const to = item.metric_definition_id ?? (item.built_in_series_key ? "builtin:" + item.built_in_series_key : null);
          return to && sourceColumns[from] ? [[to, sourceColumns[from]]] : [];
        }),
      ) };
    }
    return { ...widget, display_config: Object.keys(display).length ? display : null,
      presentation_config: Object.keys(presentation).length ? presentation : null, local_filter_override: null, series };
  });
  const safe = await revalidateClubMetricWidgets(query, output);
  for (const widget of safe) {
    if (widget.series.some(series => series.resolution_status === "unresolved")) preview.missingMetrics = true;
    const source = widgets.find(row => row.id === widget.id);
    const offer = source.display_config?.systemReferenceOffer;
    const linkedWidget = linked?.widgets.get(linked.mappings.get(widget.id));
    const linkedCriteria = linkedWidget?.display_config?.tableCriteria;
    if (!offer && !linkedCriteria) continue;
    if (!canReadReferences) {
      preview.missingReferences = true;
      continue;
    }
    const targets = widget.series.flatMap((series, index) => {
      const sourceMetric = source.series[index]?.metric_definition_id;
      const option = columns.get(series.id)?.options.find(candidate => candidate.id === series.metric_definition_id);
      const name = linkedCriteria?.[series.metric_definition_id]?.targetName ?? offer?.targets?.[sourceMetric];
      return option && name ? [[option.id, name, option.unit]] : [];
    });
    if (nativeIds.has(offer?.id) && !Object.keys(linkedCriteria ?? {}).length) {
      const exactTargets = Object.fromEntries(targets.filter(([id])=>Object.hasOwn(offer.targets,id))
        .map(([id,targetName])=>[id,targetName]));
      if (Object.keys(exactTargets).length !== Object.keys(offer.targets).length) preview.missingReferences = true;
      if (Object.keys(exactTargets).length) {
        widget.display_config ??= { schemaVersion: 2 };
        widget.display_config.systemReferenceOffer = {id:offer.id,targets:exactTargets};
      }
      continue;
    }
    const pinned = Object.values(linkedCriteria ?? {})[0];
    const reference = await compatibleReference(query, preview, targets, pinned, teamReferencesAllowed);
    if (!reference || !targets.length) {
      preview.missingReferences = true;
      continue;
    }
    const { tableId, versionId } = reference;
    widget.display_config ??= { schemaVersion: 2 };
    widget.display_config.tableCriteria = Object.fromEntries(targets.map(([id,targetName]) => [id,{tableId,versionId,targetName}]));
  }
  return safe;
}
