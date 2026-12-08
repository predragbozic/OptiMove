import { isPlatformAdministrator } from "./authz.js";
import { dashboardNamedAthletesAllowed } from "./trainingLoadDashboardAccess.js";

export async function dailyReportAthletePositions(query, { req, workspace, dashboard, shellFilter, activityId, widgets, results }) {
  if (workspace.dataWorkspaceType !== "platform" ||
      !isPlatformAdministrator(req.authz) || !dashboardNamedAthletesAllowed(req, workspace) ||
      dashboard.name?.trim().toLowerCase() !== "daily report") return undefined;

  const tableIds = new Set(widgets.filter(widget => widget.widget_type === "table" &&
    widget.display_config?.tableColumns?.some(column => column.key === "position")).map(widget => widget.id));
  if (!tableIds.size) return undefined;
  const athletes = new Set();
  for (const widget of results) {
    if (!tableIds.has(widget.widgetId)) continue;
    for (const series of widget.series ?? []) {
      for (const row of series.data?.current ?? []) {
        if (row.athleteId) athletes.add(row.athleteId);
      }
    }
  }
  if (!athletes.size) return {};

  // Resolve a single club. A position assigned in one club does not describe
  // the same athlete's role in a different club.
  let clubId = shellFilter?.organizationOnly && shellFilter.clubIds.length === 1 ? shellFilter.clubIds[0] : null;
  if (!clubId && activityId) {
    const result = await query(`select coalesce(a.owner_club_id, t.club_id) as club_id
      from training.activities a
      left join public.teams t on a.owner_scope='team' and t.id=a.owner_team_id
      where a.id=$1 and a.lifecycle_state<>'superseded'`, [activityId]);
    clubId = result.rows[0]?.club_id;
  }
  if (!clubId) return {};

  const { rows } = await query(`select selected.athlete_id, coalesce(override.name, position.name) as name
    from unnest($1::uuid[]) selected(athlete_id)
    join public.sport_positions position
      on position.id = public.athlete_position_in_force(selected.athlete_id, $2)
    left join public.club_position_overrides override on override.position_id=position.id and override.club_id=$2
    where position.archived_at is null
      and (position.owner_scope='system' or position.owner_club_id=$2)
      and not coalesce(override.hidden,false)
      and exists (select 1 from public.athlete_memberships m
        where m.athlete_id=selected.athlete_id and m.club_id=$2 and m.status='active')`,
  [[...athletes], clubId]);
  return Object.fromEntries(rows.map(row => [row.athlete_id, row.name]));
}
