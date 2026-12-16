// A data-source category, independent of adapter support. Only GPEXE has a
// live importer. Keep in sync with source_team_bindings_one_active_gps.
// Other metric sources keep their original per-source uniqueness.
export const TEAM_GPS_SYSTEMS = Object.freeze(["gpexe", "catapult", "statsports"]);

export function exclusiveTeamSources(sourceSystem) {
  return TEAM_GPS_SYSTEMS.includes(sourceSystem) ? TEAM_GPS_SYSTEMS : [sourceSystem];
}

export async function otherTeamGpsActive(client, teamId, sourceSystem) {
  if (!TEAM_GPS_SYSTEMS.includes(sourceSystem)) return false;
  const result = await client.query(
    `select 1 from training_load.source_team_bindings
      where team_id = $1 and state = 'active' and source_system <> $2
        and source_system = any($3::text[]) limit 1`,
    [teamId, sourceSystem, TEAM_GPS_SYSTEMS],
  );
  return result.rowCount > 0;
}
