-- Install the Imports Approve write fence in the closed state. The Approve
-- evaluator and role items remain unchanged. Undo is outside this migration.
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices
  in share row exclusive mode nowait;

do $preflight$
begin
  if not exists(select from public.schema_migrations
        where migration_name='migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql'
          and checksum='433865d4f50e9f1e41f1a988b86a5d3a32d3d7d437b6ceca48f122dba6848e83')
     or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
        and migration_name>'migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql')
     or ((select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_import_approvals'::regclass)='c964a4de951693536ba8310f21b4c4e8'
and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_track_choices'::regclass)='0e6f1cce5dd899d5a0e54d3051cf7409'
and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='58bd0be2e3e5216f686addbc880c3fb8') is distinct from true
     or public.permission_word_honoured('import.approve') is distinct from false
     or public.permission_word_honoured('import.undo') is distinct from false
     or (select approve_active from training_load.imports_club_policy_stage()) is distinct from false
     or exists(select from (values
       ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','72a23b0529cf45b272363563ee6f25a8'),
       ('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','48dc04d82138a322974e9382d4b8d8a3'),
       ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5'),
       ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff'),
       ('public.permission_word_honoured(text)','439322da5e9d1c759f59cfbe90074fc6')
     ) pinned(signature,body) left join pg_proc fn on fn.oid=to_regprocedure(pinned.signature)
       where md5(fn.prosrc) is distinct from pinned.body or fn.proowner is distinct from current_user::regrole::oid)
   then raise exception 'Imports Approve v131 prerequisite or owner changed' using errcode='23514'; end if;
end
$preflight$;

-- No activation routine is installed. Any transition requires a separate reviewed migration.
create table training_load.imports_approve_phase_v131 (
  singleton boolean primary key check (singleton),
  revision bigint not null check (revision >= 0),
  active boolean not null,
  legacy_retired boolean not null,
  check (legacy_retired or (revision = 0 and not active))
);
insert into training_load.imports_approve_phase_v131 values (true, 0, false, false);
alter table training_load.imports_approve_phase_v131 enable row level security;

create table training_load.imports_approve_phase_requests_v131 (
  request_id uuid primary key,
  operator_login name not null,
  predecessor_build text not null check (predecessor_build ~ '^[a-f0-9]{40}$'),
  deployment_evidence text not null check (deployment_evidence ~ '^[a-f0-9]{64}$'),
  expected_revision bigint not null check (expected_revision >= 0),
  active boolean not null,
  revision bigint not null unique check (revision = expected_revision + 1),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table training_load.imports_approve_phase_requests_v131 enable row level security;

create function training_load.guard_imports_approve_phase_v131()
returns trigger language plpgsql set search_path=pg_catalog as $guard$
begin
  if tg_table_name = 'imports_approve_phase_v131' and tg_op = 'UPDATE' then
    if new.singleton and new.legacy_retired and new.active <> old.active
       and new.revision = old.revision + 1 then return new; end if;
  end if;
  raise exception 'Imports Approve phase evidence is immutable' using errcode='55000';
end
$guard$;
create trigger imports_approve_phase_guard
before update or delete on training_load.imports_approve_phase_v131
for each row execute function training_load.guard_imports_approve_phase_v131();
create trigger imports_approve_phase_guard_truncate
before truncate on training_load.imports_approve_phase_v131
for each statement execute function training_load.guard_imports_approve_phase_v131();
create trigger imports_approve_phase_requests_guard
before update or delete on training_load.imports_approve_phase_requests_v131
for each row execute function training_load.guard_imports_approve_phase_v131();
create trigger imports_approve_phase_requests_guard_truncate
before truncate on training_load.imports_approve_phase_requests_v131
for each statement execute function training_load.guard_imports_approve_phase_v131();

create or replace function training_load.imports_club_policy_stage()
returns table(management_ready boolean, approve_active boolean, contract_version integer)
language sql stable security definer set search_path=pg_catalog as $stage$
  select coalesce((select active from training_load.imports_approve_phase_v131 where singleton),false),
         coalesce((select active from training_load.imports_approve_phase_v131 where singleton),false),
         1
$stage$;

create function training_load.lock_imports_approve_write_phase_v131()
returns table(active boolean, legacy_retired boolean)
language plpgsql security definer set search_path=pg_catalog as $phase$
begin
  return query select s.active, s.legacy_retired
    from training_load.imports_approve_phase_v131 s where s.singleton for share;
  if not found then
    raise exception 'Imports Approve phase unavailable' using errcode='42501';
  end if;
end
$phase$;

do $acl$
declare recipient text;
begin
  for recipient in
    select quote_ident(rolname) from pg_roles where rolname in ('anon','authenticated','service_role')
    union
    select quote_ident(r.rolname) from pg_class c
      cross join lateral aclexplode(c.relacl) acl join pg_roles r on r.oid=acl.grantee
      where c.oid in ('training_load.imports_approve_phase_v131'::regclass,
        'training_load.imports_approve_phase_requests_v131'::regclass) and r.oid<>c.relowner
    union
    select quote_ident(r.rolname) from pg_proc p
      cross join lateral aclexplode(p.proacl) acl join pg_roles r on r.oid=acl.grantee
      where p.oid in ('training_load.guard_imports_approve_phase_v131()'::regprocedure,
        'training_load.lock_imports_approve_write_phase_v131()'::regprocedure)
        and r.oid<>p.proowner
                  union all select 'PUBLIC' loop
    execute format('revoke all on training_load.imports_approve_phase_v131, training_load.imports_approve_phase_requests_v131 from %s', recipient);
    execute format('revoke all on function training_load.guard_imports_approve_phase_v131(), training_load.lock_imports_approve_write_phase_v131() from %s', recipient);
  end loop;
end
$acl$;

create or replace function training_load.import_approve_scope_right(p_actor uuid,p_team uuid,p_target uuid,p_audit boolean default false,p_command text default 'approve',p_replay boolean default false)
returns table(basis text,grant_id uuid) language plpgsql set search_path=pg_catalog as $right$
declare proof training_load.import_approve_scope_witness%rowtype; v_club uuid; v_scope_type text; v_scope_id uuid; sw record; phase_active boolean := false; legacy_retired boolean := false;
begin
 if p_audit then
   select f.active,f.legacy_retired into strict phase_active,legacy_retired from training_load.lock_imports_approve_write_phase_v131() f;
 end if;
 select * into proof from training_load.import_approve_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
 if not found then
  if p_audit and legacy_retired then
    return query select a.basis,a.grant_id
      from training_load.lock_gpexe_import_approver(p_actor,p_team) a where a.basis='platform_admin';
    if not found then raise exception 'Scoped Imports unavailable' using errcode='42501'; end if;
  else
    return query select a.basis,a.grant_id from training_load.lock_gpexe_import_approver(p_actor,p_team) a;
  end if;
  return;
 end if;
 if p_audit and legacy_retired and not phase_active then
   raise exception 'Scoped Imports unavailable' using errcode='42501';
 end if;
 if not public.permission_word_honoured('import.approve') or proof.command_kind is distinct from p_command or proof.actor_user_id is distinct from p_actor or proof.team_id is distinct from p_team or p_target is null or proof.target_id is distinct from p_target
   or not public.permission_club_lock_held(proof.club_id,'shared') then raise exception 'Scoped Imports unavailable' using errcode='42501'; end if;
 v_club:=proof.club_id; v_scope_type:=proof.scope_type; v_scope_id:=proof.scope_id;
  if (select public.lock_permission_actor(p_actor,v_scope_type,v_scope_id)) = 'platform_admin'
     or not exists (select from public.auth_sessions s where s.user_id=p_actor and s.token_hash=proof.session_hash
                    and s.expires_at>clock_timestamp() for share)
     or not exists (select from public.user_workspace_preferences w where w.user_id=p_actor and w.workspace_type=v_scope_type
                    and w.scope_id=v_scope_id for share)
     or public.permission_club_module_closed(v_club,'imports')
     or (v_scope_type='team' and not public.user_has_permission(p_actor,'import.' || 'approve',v_scope_type,v_scope_id)) then
    raise exception 'scoped import unavailable' using errcode='42501';
  end if;

  if v_scope_type='club' then
    if to_regprocedure('training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)') is null
       or not training_load.imports_club_exception_allowed(p_actor,v_club,p_team,
         case when p_replay is true and p_audit is false and p_command='track_choice'
              then 'approve_track_replay' else 'approve' end) then
      raise exception 'scoped import unavailable' using errcode='42501';
    end if;
    perform 1 from public.user_club_roles r join public.users u on u.id=r.user_id and u.is_active
      where r.user_id=p_actor and r.club_id=v_club and r.role='club_admin' and r.is_active for share of r;
    if not found then raise exception 'scoped import unavailable' using errcode='42501'; end if;
    basis := 'club_admin';
  else
    perform 1 from public.user_team_roles r join public.users u on u.id=r.user_id and u.is_active
      where r.user_id=p_actor and r.team_id=p_team and r.role='team_coach' and r.is_active for share of r;
    if not found then raise exception 'scoped import unavailable' using errcode='42501'; end if;
    select a.id into grant_id from training_load.gpexe_import_approvers a
      where a.user_id=p_actor and a.owner_team_id=p_team and a.revoked_at is null for share of a;
    basis := case when grant_id is null then 'team_coach' else 'team_grant' end;
  end if;

  select enabled, mode into sw from training_load.gpexe_team_import_switch where owner_team_id=p_team for share;
  if (basis in ('club_admin','team_coach') and (not found or sw.mode is distinct from 'team')) then
    raise exception 'scoped import unavailable' using errcode='42501';
  end if;
  if (p_command='approve' or p_replay is not true) and sw.enabled is not true then
    raise exception 'team_import_switch_off' using errcode='55000';
  end if;
  perform 1 from public.teams t where t.id=p_team and t.club_id=v_club and coalesce(t.is_active,true) for share;
  if not found then raise exception 'scoped import unavailable' using errcode='42501'; end if;
  perform 1 from public.clubs c where c.id=v_club and coalesce(c.is_active,true) for share;
  if not found then raise exception 'scoped import unavailable' using errcode='42501'; end if;
  if p_audit then
    update training_load.import_approve_scope_use set first_scoped_write_at=clock_timestamp() where singleton and first_scoped_write_at is null;
    if not exists(select from training_load.import_approve_scope_use where singleton) then raise exception 'Scoped Imports evidence missing'; end if;
  end if;
  return next;
end
$right$;

create or replace function training_load.import_approve_scope_track_right(
  p_actor uuid, p_team uuid, p_session text, p_written boolean
) returns table(basis text, grant_id uuid) language plpgsql set search_path=pg_catalog as $track_right$
declare v_target uuid; phase_active boolean := false; legacy_retired boolean := false;
begin
  if not p_written then
    select f.active,f.legacy_retired into strict phase_active,legacy_retired from training_load.lock_imports_approve_write_phase_v131() f;
  end if;
  select w.target_id into v_target from training_load.import_approve_scope_witness w
    where w.transaction_id=pg_current_xact_id_if_assigned();
  if not found then
    if not p_written then
      if legacy_retired then
        return query select r.basis,r.grant_id
          from training_load.lock_gpexe_import_approver(p_actor,p_team) r where r.basis='platform_admin';
        if not found then raise exception 'Scoped track choice unavailable' using errcode='42501'; end if;
      else
        return query select r.basis,r.grant_id from training_load.lock_gpexe_import_approver(p_actor,p_team) r;
      end if;
    end if;
    return;
  end if;
  if not p_written and legacy_retired and not phase_active then
    raise exception 'Scoped track choice unavailable' using errcode='42501';
  end if;
  if not exists (
    select from training_load.gpexe_import_candidates c
     where c.id=v_target and c.owner_team_id=p_team and c.gpexe_team_session_id=p_session
  ) then
    raise exception 'Scoped track choice unavailable' using errcode='42501';
  end if;
  return query select r.basis,r.grant_id
    from training_load.import_approve_scope_right(p_actor,p_team,v_target,p_written,'track_choice') r;
end
$track_right$;

create or replace function training_load.imports_club_exception_allowed(
  p_actor uuid, p_club uuid, p_team uuid, p_operation text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $allowed$
begin
  if p_operation is null or p_operation not in ('approve','approve_track_replay')
     or (p_operation='approve' and not (select approve_active from training_load.imports_club_policy_stage()))
     or not public.permission_word_honoured('import.approve') then return false; end if;
  if public.permission_club_lock_held(p_club,'shared') is distinct from true then
    raise exception 'Imports Club ceiling must be locked' using errcode='55000';
  end if;
  if not exists (select from training_load.import_approve_scope_witness w
    join public.auth_sessions s on s.user_id=w.actor_user_id and s.token_hash=w.session_hash and s.expires_at>clock_timestamp()
    where w.transaction_id=pg_current_xact_id_if_assigned() and w.actor_user_id=p_actor
      and w.team_id=p_team and w.club_id=p_club and w.scope_type='club' and w.scope_id=p_club
      and (p_operation='approve' or w.command_kind='track_choice')) then return false; end if;
  return not public.permission_club_module_closed(p_club,'imports') and exists (
    select from public.user_club_roles h
    join public.users u on u.id=h.user_id and u.is_active
    join public.clubs c on c.id=h.club_id and coalesce(c.is_active,true)
    join public.teams t on t.club_id=c.id and t.id=p_team and coalesce(t.is_active,true)
    left join training_load.imports_club_exception policy on policy.holding_id=h.id
    where h.user_id=p_actor and h.club_id=p_club and h.role='club_admin' and h.is_active
      and not coalesce(policy.approve_denied,false)
  );
end
$allowed$;

create function training_load.imports_club_policy_approval_status(
  p_actor uuid,p_session_hash text,p_club uuid,p_team uuid,p_scope_type text,p_scope_id uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $approval_status$
declare
  denied constant jsonb := '{"canApprove":false,"hasRight":false,"basis":null}'::jsonb;
  basis text;
  actor_basis text;
  session_id uuid;
  switch_on boolean;
  switch_mode text;
begin
  if not coalesce((select management_ready and approve_active and contract_version=1
       from training_load.imports_club_policy_stage()),false)
     or not public.permission_word_honoured('import.approve')
     or p_actor is null or p_club is null or p_team is null
     or (p_session_hash ~ '^[A-Za-z0-9_-]{43}$') is distinct from true
     or ((p_scope_type='platform' and p_scope_id is null)
      or (p_scope_type='club' and p_scope_id=p_club)
      or (p_scope_type='team' and p_scope_id=p_team)) is distinct from true then return denied; end if;

  perform public.lock_club_ceiling(array[p_club],'shared');
  if not exists(select from public.teams t join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true)
      where t.id=p_team and t.club_id=p_club and coalesce(t.is_active,true)) then return denied; end if;
  begin
    actor_basis := public.lock_permission_actor(p_actor,
      case when p_scope_type='team' then 'team' else 'club' end,
      case when p_scope_type='team' then p_team else p_club end);
  exception when object_not_in_prerequisite_state then
    if sqlerrm='permissions: the club lock must be taken before the first row lock' then return denied; end if;
    raise;
  end;
  perform 1 from public.user_workspace_preferences w where w.user_id=p_actor
    and w.workspace_type=p_scope_type and w.scope_id is not distinct from p_scope_id for share;
  if not found then return denied; end if;
  select s.id into session_id from public.auth_sessions s join public.users u on u.id=s.user_id and u.is_active
    where s.user_id=p_actor and s.token_hash=p_session_hash and s.expires_at>clock_timestamp() for share of s;
  if not found then return denied; end if;
  select s.enabled,s.mode into switch_on,switch_mode from training_load.gpexe_team_import_switch s
    where s.owner_team_id=p_team;

  if actor_basis='platform_admin' then
    basis := 'platform_admin';
  elsif p_scope_type='platform' or public.permission_club_module_closed(p_club,'imports') then
    return denied;
  elsif p_scope_type='club' and switch_mode='team' and exists(
    select from public.user_club_roles r
     left join training_load.imports_club_exception policy on policy.holding_id=r.id
    where r.user_id=p_actor and r.club_id=p_club and r.role='club_admin' and r.is_active
      and not coalesce(policy.approve_denied,false)
  ) then
    basis := 'club_admin';
  elsif p_scope_type='team' and public.user_has_permission(p_actor,'import.approve','team',p_team)
    and exists(select from public.user_team_roles r
      where r.user_id=p_actor and r.team_id=p_team and r.role='team_coach' and r.is_active) then
    if exists(select from training_load.gpexe_import_approvers g
        where g.user_id=p_actor and g.owner_team_id=p_team and g.revoked_at is null) then
      basis := 'team_grant';
    elsif switch_mode='team' then
      basis := 'team_coach';
    end if;
  end if;

  if not exists(select from public.auth_sessions s where s.id=session_id and s.expires_at>clock_timestamp())
     or not exists(select from public.teams t join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true)
      where t.id=p_team and t.club_id=p_club and coalesce(t.is_active,true)) then return denied; end if;
  return jsonb_build_object('canApprove',basis is not null and coalesce(switch_on,false),
    'hasRight',basis is not null,'basis',basis);
end
$approval_status$;
revoke all on function training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid) from public;

do $status_acl$
declare recipient name;
begin
  for recipient in
    select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    union
    select r.rolname from pg_proc p cross join lateral aclexplode(p.proacl) a
      join pg_roles r on r.oid=a.grantee
      where p.oid=to_regprocedure('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)')
        and a.grantee<>p.proowner
  loop
    execute format('revoke all on function training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid) from %I',recipient);
  end loop;
  if not (exists(select from pg_proc p where p.oid=to_regprocedure('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)')
  and p.proowner=current_user::regrole::oid and p.prosecdef and p.provolatile='v' and p.proconfig=array['search_path=pg_catalog']
  and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)
  and not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'EXECUTE')))) then
    raise exception 'Imports Approve v131 status privileges changed' using errcode='23514';
  end if;
end
$status_acl$;
