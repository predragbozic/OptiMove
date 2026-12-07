export async function referenceDistributionInstalled(query) {
  const { rows: [schema] } = await query(
    "select to_regclass('training_load.dashboard_reference_team_assignments') is not null as installed",
  );
  return schema?.installed === true;
}

export async function teamReferenceVersion(query, table, teamId) {
  if (!teamId || !table || table.owner_team_id) return table?.published_version_id ?? null;
  const { rows: [assignment] } = await query(
    `select a.version_id from training_load.dashboard_reference_team_assignments a
     join public.teams t on t.id=a.team_id and t.club_id=$3 and coalesce(t.is_active,true)
     where a.table_id=$1 and a.team_id=$2`,
    [table.id, teamId, table.club_id],
  );
  return assignment?.version_id ?? table.published_version_id;
}

export function referenceTableVisible(table, teamId) {
  return Boolean(table) && (!table.owner_team_id || String(table.owner_team_id) === String(teamId ?? ""));
}
