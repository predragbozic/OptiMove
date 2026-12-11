import { isReferenceRadar } from './radarReferenceComparison.js';
import { isPlatformAdministrator } from '../authz.js';
import { dashboardNamedAthletesAllowed } from '../trainingLoadDashboardAccess.js';
import { namedReferenceRules } from '../../../frontend/fixed-reference-zones.js';
import { validFixedReferencePolicy } from './fixedThresholds.js';

export async function attachPlatformGameRadar(query, { req, workspace, widget, result, activityId, shellFilter }) {
  if (workspace.dataWorkspaceType !== 'platform' || !isPlatformAdministrator(req.authz)
    || !dashboardNamedAthletesAllowed(req, workspace) || widget?.widget_type !== 'table'
    || !(widget.display_config?.tablePresentation?.boracGameRadar || widget.display_config?.tablePresentation?.gameRadarOnly || widget.display_config?.tablePresentation?.componentRadar)
    || (isReferenceRadar(widget) && Object.keys(widget.display_config?.tableCriteria ?? {}).length)
    || Object.hasOwn(widget.local_filter_override ?? {}, 'activityId') || widget.local_filter_override?.componentId
    || !activityId || !result?.series.some(series => series.data?.current?.some(row => row.athleteId))) return result;

  const { rows: [activity] } = await query(`select coalesce(a.owner_club_id,t.club_id) as club_id,
      case when a.owner_scope='team' then t.id end as team_id
    from training.activities a left join public.teams t on a.owner_scope='team' and t.id=a.owner_team_id
    where a.id=$1 and a.lifecycle_state<>'superseded' and a.owner_scope in ('club','team')`, [activityId]);
  if (!activity?.club_id
    || (shellFilter?.clubIds?.length && !shellFilter.clubIds.includes(activity.club_id))
    || (shellFilter?.teamIds?.length && !shellFilter.teamIds.includes(activity.team_id))) return result;

  const ids = widget.series.map(series => series.metric_definition_id).filter(Boolean);
  if (!ids.length) return result;
  const { rows } = await query(`select t.id,t.name,v.version,c.definition_id,c.unit,
      v.fixed_thresholds->c.definition_id::text as policy
    from training_load.dashboard_reference_tables t
    left join training_load.dashboard_reference_team_assignments assignment
      on assignment.table_id=t.id and assignment.team_id=$2::uuid
    join training_load.dashboard_reference_versions v on v.table_id=t.id and v.published
      and v.id=coalesce(assignment.version_id,t.published_version_id)
    join training_load.dashboard_reference_columns c on c.version_id=v.id and c.definition_id=any($3::uuid[])
    join training_load.metric_definitions d on d.id=c.definition_id and d.state='active'
    where t.club_id=$1 and not t.archived
      and not coalesce((to_jsonb(t)->>'dashboard_template_reference')::boolean,false)
      and (to_jsonb(t)->>'owner_team_id' is null or to_jsonb(t)->>'owner_team_id'=($2::uuid)::text)
      and (d.owner_scope='system' or (d.owner_scope='club' and d.owner_club_id=t.club_id))
      and not exists (select 1 from training_load.metric_definition_club_hides h
        where h.club_id=t.club_id and h.metric_definition_id=d.id and h.shown_at is null)`,
    [activity.club_id, activity.team_id, ids]);
  const baselines = rows.flatMap(ref => {
    if (!validFixedReferencePolicy(ref.policy)) return [];
    const overall = namedReferenceRules(ref.policy, 'game_reference')
      .filter(rule => !rule.history && Object.keys(rule.when).length === 0);
    return overall.length === 1 && overall[0].baseline > 0 ? [{ ...ref, value: overall[0].baseline }] : [];
  });
  if (new Set(baselines.map(ref => ref.id)).size !== 1) return result;
  const byMetric = new Map(baselines.map(ref => [ref.definition_id, ref]));
  return { ...result, series: result.series.map(series => {
    const metricId = widget.series.find(item => item.id === series.seriesId)?.metric_definition_id;
    const ref = byMetric.get(metricId);
    if (!ref || !series.data?.current) return series;
    return { ...series, data: { ...series.data, current: series.data.current.map(row =>
      row.athleteId && row.unit === ref.unit ? { ...row, fixedReference: { ...row.fixedReference,
        gameBaseline: { value: ref.value, unit: ref.unit, tableId: ref.id, table: ref.name, version: ref.version },
      } } : row) } };
  }) };
}
