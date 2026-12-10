export function injuryAnnotationView(event) {
  return { eventId: event ? String(event.id) : null, marked: event?.marked === true };
}

export async function activityInjuryAnnotations(client, canonicalId, teamId, clubId) {
  const { rows } = await client.query(
    "select distinct on (a.athlete_id) a.id, a.athlete_id, a.marked " +
      "from training.activity_injury_annotations a " +
      "join training.activity_alias_ids($1) aliases on aliases.activity_id = a.activity_id " +
      "where a.owner_team_id = $2 and a.owner_club_id = $3 order by a.athlete_id, a.ordinal desc",
    [canonicalId, teamId, clubId],
  );
  return new Map(rows.map(row => [String(row.athlete_id), injuryAnnotationView(row)]));
}
