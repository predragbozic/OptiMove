export async function resolveDistanceHistoryContext(query, workspace, {req,activityId,componentId,shellFilter}={}) {
  if (!activityId || !req || !['platform','club','team'].includes(workspace?.dataWorkspaceType)) return null;
  const {rows:[activity]}=await query(`
    select a.id,a.owner_scope as type,coalesce(a.owner_club_id,t.club_id) as club_id,t.id as team_id,
      a.occurred_local_date::text as date,a.started_at as "startedAt"
    from training.activities a
    left join public.teams t on a.owner_scope='team' and t.id=a.owner_team_id and coalesce(t.is_active,true)
    where a.id=$1 and a.lifecycle_state='confirmed'
      and (a.owner_scope='club' and a.owner_club_id is not null or t.club_id is not null)`,[activityId]);
  if (!activity || workspace.dataWorkspaceType==='team' && activity.team_id!==workspace.dataWorkspaceScopeId
    || workspace.dataWorkspaceType==='club' && activity.club_id!==workspace.dataWorkspaceScopeId
    || shellFilter?.clubIds?.length && !shellFilter.clubIds.includes(activity.club_id)
    || shellFilter?.teamIds?.length && !shellFilter.teamIds.includes(activity.team_id)) return null;
  const {canView}=await import('../moduleView.js');
  const scopeId=activity.team_id??activity.club_id;
  const scoped={type:activity.type,scopeId};
  const permitted=canView(req.authz,scoped,'load_athlete')&&canView(req.authz,scoped,'load_team');
  return {scope:permitted?{dataWorkspaceType:activity.type,dataWorkspaceScopeId:scopeId}:null,
    selected:{id:activity.id,date:activity.date,startedAt:activity.startedAt?.toISOString()??null,componentId},
    calendarAllowed:permitted&&canView(req.authz,scoped,'calendar'),
    includeDescriptions:permitted};
}
