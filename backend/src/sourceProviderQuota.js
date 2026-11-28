export async function readSourceProviderQuota(client, { actor, connection, omitAttempt = null }) {
  // Mirror v122 while its actor/connection locks are still held. Audit and
  // durable evidence share a logical id and count once on each axis.
  const { rows: [row] } = await client.query(`
    with debits as (
      select id::text as key,actor_id,connection_id from training_load.source_provider_attempts
      where counted and id is distinct from $3::uuid and (actor_id=$1 or connection_id=$2)
        and coalesce(dispatched_at,reserved_at)>now()-interval '15 minutes'
      union
      select coalesce(metadata->>'attempt_id',id::text),performed_by_user_id,connection_id
      from training_load.source_connection_audit
      where (performed_by_user_id=$1 or connection_id=$2) and performed_at>now()-interval '15 minutes'
        and ((action in ('connect','reconnect','test') and outcome in ('ok','failed','unknown'))
          or (action='bind' and outcome in ('failed','unknown'))
          or (action in ('connect','reconnect','test','bind') and outcome='refused' and error_code='source_auth_rejected'))
    )
    select (count(distinct key) filter (where actor_id=$1))::int as per_user,
      (count(distinct key) filter (where connection_id=$2))::int as per_connection from debits
  `, [actor, connection, omitAttempt]);
  return row;
}

