-- Closed Sources claim commands. The migration runner owns the
-- transaction. This file never changes admission constraints or store guards.
set local lock_timeout='5s';
lock table training_load.source_provider_admission, training_load.source_provider_attempts,
  training_load.source_provider_attempt_teams in share mode nowait;

do $require_v119$
begin
  if (select relowner from pg_class where oid='training_load.source_provider_admission'::regclass)
      is distinct from current_user::regrole::oid then
    raise exception 'v121 requires the existing Sources store owner';
  end if;
  if not exists (select from public.schema_migrations where
      migration_name='migrations_v2/202612211000_training_load_v119_sources_provider_team_pointer_generations.sql'
      and checksum='55178f2f8ed4cdb7a738431383997532b15d4b03f7001b76004e1119029df99d')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202612211000_training_load_v119_sources_provider_team_pointer_generations.sql')
    or not exists (select from pg_constraint where conrelid='training_load.source_provider_admission'::regclass
      and conname='source_provider_admission_closed' and contype='c' and convalidated
      and pg_get_expr(conbin,conrelid)='((NOT enabled) AND (epoch = 0))')
    or (select count(*) from pg_trigger where not tgisinternal and tgrelid in (
      'training_load.source_provider_admission'::regclass,
      'training_load.source_provider_attempts'::regclass,
      'training_load.source_provider_attempt_teams'::regclass)) <> 3
    or (select count(*)=1 and bool_and(singleton and not enabled and epoch=0)
      from training_load.source_provider_admission) is distinct from true
    or exists(select from training_load.source_provider_attempts)
    or exists(select from training_load.source_provider_attempt_teams)
    or (select count(*) from pg_trigger where not tgisinternal and tgenabled='O'
      and (tgrelid,tgname) in (
        ('training_load.source_provider_admission'::regclass,'source_provider_admission_keep_closed'),
        ('training_load.source_provider_attempts'::regclass,'source_provider_attempts_keep_closed'),
        ('training_load.source_provider_attempt_teams'::regclass,'source_provider_attempt_teams_keep_closed')
      ) and tgfoid=to_regprocedure('training_load.source_provider_store_closed()') and tgtype=62
        and tgqual is null and tgnargs=0) <> 3
    or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.source_provider_store_closed()'))
      is distinct from '952568303b4b671a17dd04ced6660840' then
    raise exception 'closed Sources command requires v119 and the original closed store';
  end if;
end
$require_v119$;

create function training_load.source_provider_claim_standing(
  p_actor uuid, p_club uuid, p_workspace text, p_session uuid
) returns boolean language plpgsql security invoker set search_path=pg_catalog as $standing$
begin
  if p_workspace='club' then
    perform public.lock_club_ceiling(array[p_club], 'shared');
  end if;
  perform from public.users where id=p_actor and is_active=true for share;
  if not found then return false; end if;
  if p_workspace='platform' then
    perform from public.user_global_roles where user_id=p_actor and role='platform_admin' and is_active=true for share;
  else
    perform from public.user_club_roles where user_id=p_actor and club_id=p_club and role='club_admin'
      and is_active=true for share;
  end if;
  if not found then return false; end if;
  perform from public.clubs where id=p_club and coalesce(is_active,true) for share;
  if not found then return false; end if;
  perform from public.auth_sessions where id=p_session and user_id=p_actor and expires_at>clock_timestamp() for share;
  if not found then return false; end if;
  perform from public.user_workspace_preferences where user_id=p_actor and workspace_type=p_workspace
    and scope_id is not distinct from case when p_workspace='club' then p_club end for share;
  if not found then return false; end if;
  if p_workspace='platform' then return true; end if;
  if public.permission_word_honoured('sources.connect') is distinct from true
    or public.lock_permission_actor(p_actor,'club',p_club)='platform_admin' then return false; end if;
  return public.user_has_permission(p_actor,'sources.connect','club',p_club) is true;
end
$standing$;

create function training_load.source_provider_claim_witness(
  p_connection uuid, p_club uuid, p_target uuid, p_pair text
) returns jsonb language sql volatile security invoker set search_path=pg_catalog as $witness$
  with watched(team_id) as (
    select team_id from training_load.source_team_bindings where connection_id=p_connection and state='active'
    union select p_target where p_target is not null
  )
  select jsonb_build_object(
    'host_key',c.host_key,
    'connection_generation',c.provider_generation,
    'host_generation',h.provider_generation,
    'binding_generation',training_load.source_binding_sparse_generation(c.id),
    'teams', coalesce((select jsonb_agg(jsonb_build_object(
       'team_id',w.team_id,'team_generation',coalesce(tg.generation,0),'pointer_generation',coalesce(pg.generation,0))
       order by w.team_id)
      from watched w left join training_load.source_provider_team_generations tg using(team_id)
        left join training_load.source_provider_pointer_generations pg using(team_id)), '[]'::jsonb)
  )
  from training_load.source_credential_connections c
    join training_load.source_host_catalog h on h.source_system=c.source_system and h.host_key=c.host_key
  where c.id=p_connection and c.owner_scope='club' and c.owner_club_id=p_club and h.state='approved'
    and not exists(select from watched w left join public.teams t on t.id=w.team_id
      where t.club_id is distinct from p_club or not coalesce(t.is_active,true))
    and (p_target is null or exists(select from training_load.gpexe_team_settings p where p.owner_team_id=p_target
      and training_load.gpexe_team_id_canonical(p.gpexe_team_id)=p_pair))
$witness$;

-- Only the server's authenticated database transaction will call this
-- command. A digest is supplied by the server and further bound to the current
-- session id before storage. The result never contains a digest or snapshot.
create function training_load.source_provider_claim_command(
  p_command text, p_id uuid, p_nonce_digest bytea, p_actor uuid, p_session uuid, p_club uuid,
  p_connection uuid, p_workspace text, p_operation text, p_target uuid, p_pair text,
  p_lease_ms integer, p_deadline_ms integer, p_outcome text
) returns text language plpgsql security invoker set search_path=pg_catalog set lock_timeout='2s' as $command$
declare
  current_epoch bigint;
  saved training_load.source_provider_attempts%rowtype;
  current_witness jsonb;
  saved_witness jsonb;
  selected_teams uuid[];
  selected_team uuid;
  bound_digest bytea;
  within_scope boolean;
  stamp timestamptz;
  actor_used int;
  connection_used int;
  final_state text;
begin
  select epoch into current_epoch from training_load.source_provider_admission where singleton and enabled and epoch>0 for share;
  if not found then return 'disabled'; end if;
  if p_command is null or p_command not in ('reserve','consume','finalize')
    or p_id is null or p_actor is null or p_session is null or p_club is null or p_connection is null
    or octet_length(p_nonce_digest) is distinct from 32 or p_workspace is null or p_workspace not in ('club','platform')
    or p_operation is null or p_operation not in ('connect','reconnect','test','bind')
    or (p_operation='bind' and (p_target is null or p_pair is null or p_pair !~ '^(0|[1-9][0-9]{0,11})$'))
    or (p_operation<>'bind' and (p_target is not null or p_pair is not null))
    or p_lease_ms is null or p_lease_ms>120000 or p_deadline_ms is null or p_deadline_ms<=0 or p_lease_ms<=p_deadline_ms
    or (p_command='finalize' and (p_outcome is null or p_outcome not in ('succeeded','failed','unknown','not_sent')))
    or (p_command<>'finalize' and p_outcome is not null) then return 'missing'; end if;

  bound_digest := sha256(p_nonce_digest || uuid_send(p_session));
  perform pg_advisory_xact_lock(hashtextextended('source-auth-throttle:' || p_actor::text,21));
  perform pg_advisory_xact_lock(hashtextextended('source-claim-connection:' || p_connection::text,21));
  within_scope := training_load.source_provider_claim_standing(p_actor,p_club,p_workspace,p_session);
  -- Keep the original target and host order. These locks end with the claim
  -- short transaction; adopted legacy writers must also honor the durable fence.
  if within_scope then
    perform from training_load.source_credential_connections
      where id=p_connection and owner_scope='club' and owner_club_id=p_club for no key update;
    within_scope := found;
  end if;
  if within_scope then
    perform from training_load.source_host_catalog h join training_load.source_credential_connections c
      on c.source_system=h.source_system and c.host_key=h.host_key
      where c.id=p_connection and h.state='approved' for share of h;
    within_scope := found;
  end if;
  if p_command='reserve' then
    if not within_scope then return 'missing'; end if;
    current_witness := training_load.source_provider_claim_witness(p_connection,p_club,p_target,p_pair);
    if current_witness is null then return 'missing'; end if;
    -- A caller retry can never obtain a reservation; preserve identity hiding
    -- across actors, workspaces and operations even if an id is already used.
    if exists (select from training_load.source_provider_attempts where id=p_id) then
      return 'missing';
    end if;
    select coalesce(array_agg((entry->>'team_id')::uuid order by entry->>'team_id'),array[]::uuid[])
      into selected_teams from jsonb_array_elements(current_witness->'teams') as entry;
    foreach selected_team in array selected_teams loop
      if not pg_try_advisory_xact_lock(hashtextextended('gpexe-import-team:' || selected_team::text,21)) then
        return 'busy';
      end if;
      perform from public.teams where id=selected_team for share nowait;
      if not found then return 'busy'; end if;
    end loop;
    if current_witness is distinct from training_load.source_provider_claim_witness(p_connection,p_club,p_target,p_pair) then
      return 'busy';
    end if;
    with elapsed as (
      select id from training_load.source_provider_attempts
      where (actor_id=p_actor or connection_id=p_connection) and state in ('reserved','dispatching')
        and expires_at<=clock_timestamp() order by id for update skip locked
    )
    update training_load.source_provider_attempts a
      set state=case when a.state='dispatching' then 'unknown' else 'not_sent' end,
        counted=(a.state='dispatching'),settled_at=clock_timestamp()
      where a.id in (select id from elapsed);
    if exists (select from training_load.source_provider_attempts a
      where a.state in ('reserved','dispatching','unknown') and a.expires_at>clock_timestamp()
        and (a.actor_id=p_actor or a.connection_id=p_connection or exists (
          select from training_load.source_provider_attempt_teams b where b.attempt_id=a.id and b.team_id=any(selected_teams)
        ))) then return 'busy'; end if;
    with debits as (
      select id::text as key,actor_id,connection_id from training_load.source_provider_attempts
      where counted and (actor_id=p_actor or connection_id=p_connection)
        and coalesce(dispatched_at,reserved_at)>now()-interval '15 minutes'
      union
      select coalesce(metadata->>'attempt_id',id::text),performed_by_user_id,connection_id
      from training_load.source_connection_audit
      where (performed_by_user_id=p_actor or connection_id=p_connection) and performed_at>now()-interval '15 minutes'
        and ((action in ('connect','reconnect','test') and outcome in ('ok','failed','unknown'))
          or (action='bind' and outcome in ('failed','unknown'))
          or (action in ('connect','reconnect','test','bind') and outcome='refused' and error_code='source_auth_rejected'))
    )
    select count(distinct key) filter (where actor_id=p_actor),count(distinct key) filter (where connection_id=p_connection)
      into actor_used,connection_used from debits;
    if actor_used>=5 or connection_used>=5 then return 'throttled'; end if;
    if not training_load.source_provider_claim_standing(p_actor,p_club,p_workspace,p_session) then return 'missing'; end if;

    stamp := clock_timestamp();
    insert into training_load.source_provider_attempts (
      id,nonce_digest,actor_id,club_id,connection_id,workspace_type,workspace_club_id,admission_epoch,operation,
      target_team_id,target_source_team,host_key,connection_generation,host_generation,binding_generation,reserved_at,expires_at
    ) values (
      p_id,bound_digest,p_actor,p_club,p_connection,p_workspace,case when p_workspace='club' then p_club end,
      current_epoch,p_operation,p_target,p_pair,current_witness->>'host_key',(current_witness->>'connection_generation')::bigint,
      (current_witness->>'host_generation')::bigint,(current_witness->>'binding_generation')::bigint,
      stamp,stamp+(p_lease_ms*interval '1 millisecond')
    ) on conflict (id) do nothing;
    if not found then return 'missing'; end if;
    insert into training_load.source_provider_attempt_teams(attempt_id,team_id,team_generation,pointer_generation)
      select p_id,team_id,team_generation,pointer_generation
      from jsonb_to_recordset(current_witness->'teams') as x(team_id uuid,team_generation bigint,pointer_generation bigint);
    return 'reserved';
  end if;

  select a.* into saved from training_load.source_provider_attempts a
    where a.id=p_id and a.nonce_digest=bound_digest and a.actor_id=p_actor and a.club_id=p_club
      and a.connection_id=p_connection and a.workspace_type=p_workspace and a.operation=p_operation
      and a.target_team_id is not distinct from p_target and a.target_source_team is not distinct from p_pair
      and a.state=case when p_command='consume' then 'reserved' else 'dispatching' end
    for update;
  if not found then return 'missing'; end if;
  if within_scope and saved.admission_epoch=current_epoch then
    select jsonb_build_object(
      'host_key',saved.host_key,'connection_generation',saved.connection_generation,
      'host_generation',saved.host_generation,'binding_generation',saved.binding_generation,
      'teams',coalesce(jsonb_agg(jsonb_build_object('team_id',b.team_id,
        'team_generation',b.team_generation,'pointer_generation',b.pointer_generation)
        order by b.team_id),'[]'::jsonb)
    ) into saved_witness from training_load.source_provider_attempt_teams b where b.attempt_id=saved.id;
    for selected_team in select team_id from training_load.source_provider_attempt_teams
      where attempt_id=saved.id order by team_id loop
      if not pg_try_advisory_xact_lock(hashtextextended('gpexe-import-team:' || selected_team::text,21)) then
        return 'busy';
      end if;
      perform from public.teams where id=selected_team for share nowait;
      if not found then
        within_scope := false;
        exit;
      end if;
    end loop;
    if within_scope then
      current_witness := training_load.source_provider_claim_witness(p_connection,p_club,p_target,p_pair);
    end if;
  end if;
  -- Time can advance while a row lock is queued even when its owner, session
  -- and preference remain locked. Recheck before any dispatch or success.
  if within_scope then
    within_scope := training_load.source_provider_claim_standing(p_actor,p_club,p_workspace,p_session);
  end if;
  stamp := clock_timestamp();
  if p_command='consume' then
    if within_scope and current_witness is not null and current_witness=saved_witness
      and saved.expires_at>stamp+(p_deadline_ms*interval '1 millisecond') then
      update training_load.source_provider_attempts set state='dispatching',dispatched_at=stamp where id=saved.id;
      return 'dispatching';
    end if;
    final_state := 'not_sent';
  else
    final_state := case when within_scope and current_witness is not null and current_witness=saved_witness
      and saved.expires_at>stamp then p_outcome else 'unknown' end;
  end if;
  update training_load.source_provider_attempts set state=final_state,settled_at=stamp,
    counted=(final_state<>'not_sent' and not (final_state='succeeded' and saved.operation='bind'))
    where id=saved.id;
  return case when within_scope then final_state else 'missing' end;
exception when lock_not_available then
  -- This block's writes roll back automatically. Pending evidence remains in
  -- the original state until a fresh authorized retry or bounded expiry.
  return 'busy';
end
$command$;

do $privileges$
declare
  routine text;
  api_role text;
  extra_role text;
begin
  foreach routine in array array[
    'training_load.source_provider_claim_standing(uuid,uuid,text,uuid)',
    'training_load.source_provider_claim_witness(uuid,uuid,uuid,text)',
    'training_load.source_provider_claim_command(text,uuid,bytea,uuid,uuid,uuid,uuid,text,text,uuid,text,integer,integer,text)'
  ] loop
    execute format('revoke all on function %s from public',routine);
    for extra_role in
      select distinct r.rolname from pg_proc p
        cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        join pg_roles r on r.oid=a.grantee
      where p.oid=to_regprocedure(routine) and a.grantee<>p.proowner
    loop
      execute format('revoke all on function %s from %I',routine,extra_role);
    end loop;
    foreach api_role in array array['anon','authenticated','service_role'] loop
      if exists(select from pg_roles where rolname=api_role) then
        if has_function_privilege(api_role,to_regprocedure(routine),'EXECUTE') then
          raise exception 'Sources claim command inherited API execute';
        end if;
      end if;
    end loop;
  end loop;
end
$privileges$;
