// Plan lookups also accept internal IDs and UUIDs. Retain the two UNIQUE
// constraints for concurrent writes and reject collisions across namespaces.
export async function athleteIdTaken(client,id,candidate) {
  if (!candidate) return false;
  const result = await client.query(
    `select 1 from public.athletes where id <> $1::uuid
       and (athlete_id=$2 or source_external_id=$2 or id::text=$2) limit 1`, [id,candidate]);
  return result.rowCount > 0;
}

export function athleteIdConflict(error) {
  return error?.code === "23505" && ["athletes_athlete_id_key","athletes_source_external_id_unique"].includes(error.constraint);
}
