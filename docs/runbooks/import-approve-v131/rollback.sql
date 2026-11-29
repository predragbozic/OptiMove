begin;
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
do $lock$
begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Migrator busy' using errcode='55P03'; end if;
end
$lock$;
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices
  in share row exclusive mode nowait;
lock table training_load.imports_approve_phase_v131, training_load.imports_approve_phase_requests_v131
  in access exclusive mode nowait;
do $guard$
begin
  if not exists(select from public.schema_migrations where migration_name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql' and checksum='8fef1bb3d7949ce86011e705e652576f10604ebc1d4fe253853147fc072fa175')
     or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
       and migration_name<>'migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql'
       and (migration_name>'migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql' or applied_at>=(select applied_at from public.schema_migrations where migration_name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql')))
     or exists(select from (values
    ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','5258cff795b00ad275e2c1bb84d2623e'),
    ('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','6fae1b315241e3c3069ed684ee6a05ce'),
    ('training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)','f1d16d3bb874b2e815bfe955f653b892'),
    ('training_load.imports_club_policy_stage()','732f199189637d23c32990e4192a23a9'),
    ('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)','d0aed80b373eccd487bd22637b3e667a'),
    ('training_load.lock_imports_approve_write_phase_v131()','c0a84372d95aade4dc08ff6e30ce4a4a'),
    ('training_load.guard_imports_approve_phase_v131()','474677aacd13c4695e1e86a473182284')
  ) pinned(signature,body) left join pg_proc fn on fn.oid=to_regprocedure(pinned.signature)
    where md5(fn.prosrc) is distinct from pinned.body or fn.proowner is distinct from current_user::regrole::oid)
     or ((select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_import_approvals'::regclass)='c964a4de951693536ba8310f21b4c4e8'
and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_track_choices'::regclass)='0e6f1cce5dd899d5a0e54d3051cf7409'
and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='58bd0be2e3e5216f686addbc880c3fb8') is distinct from true
     or not (exists(select from pg_proc p where p.oid=to_regprocedure('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)')
  and p.proowner=current_user::regrole::oid and p.prosecdef and p.provolatile='v' and p.proconfig=array['search_path=pg_catalog']
  and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)
  and not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'EXECUTE'))))
     or public.permission_word_honoured('import.approve') is distinct from false
     or not exists(select from training_load.imports_approve_phase_v131
       where singleton and revision=0 and not active and not legacy_retired)
     or exists(select from training_load.imports_approve_phase_requests_v131)
     or exists(select from training_load.import_approve_scope_use where first_scoped_write_at is not null)
  then raise exception 'Imports Approve v131 rollback refused after use or registry advance' using errcode='55000'; end if;
end
$guard$;
create or replace function training_load.import_approve_scope_right(p_actor uuid,p_team uuid,p_target uuid,p_audit boolean default false,p_command text default 'approve',p_replay boolean default false)
returns table(basis text,grant_id uuid) language plpgsql set search_path=pg_catalog as $right$
declare proof training_load.import_approve_scope_witness%rowtype; v_club uuid; v_scope_type text; v_scope_id uuid; sw record;
begin
 select * into proof from training_load.import_approve_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
 if not found then
  return query select a.basis,a.grant_id from training_load.lock_gpexe_import_approver(p_actor,p_team) a;
  return;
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
       or not training_load.imports_club_exception_allowed(p_actor,v_club,p_team,'approve') then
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
declare v_target uuid;
begin
  select w.target_id into v_target from training_load.import_approve_scope_witness w
    where w.transaction_id=pg_current_xact_id_if_assigned();
  if not found then
    if not p_written then
      return query select r.basis,r.grant_id from training_load.lock_gpexe_import_approver(p_actor,p_team) r;
    end if;
    return;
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

create or replace function training_load.imports_club_policy_stage()
returns table(management_ready boolean, approve_active boolean, contract_version integer)
language sql immutable set search_path=pg_catalog as $stage$
  select false, false, 1
$stage$;

create or replace function training_load.imports_club_exception_allowed(
  p_actor uuid, p_club uuid, p_team uuid, p_operation text
) returns boolean language plpgsql security definer set search_path=pg_catalog as $allowed$
begin
  if p_operation is distinct from 'approve'
     or not (select approve_active from training_load.imports_club_policy_stage())
     or not public.permission_word_honoured('import.approve') then return false; end if;
  if public.permission_club_lock_held(p_club,'shared') is distinct from true then
    raise exception 'Imports Club ceiling must be locked' using errcode='55000';
  end if;
  if not exists (select from training_load.import_approve_scope_witness w
    join public.auth_sessions s on s.user_id=w.actor_user_id and s.token_hash=w.session_hash and s.expires_at>clock_timestamp()
    where w.transaction_id=pg_current_xact_id_if_assigned() and w.actor_user_id=p_actor
      and w.team_id=p_team and w.club_id=p_club and w.scope_type='club' and w.scope_id=p_club) then return false; end if;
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
drop function training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid);
drop function training_load.lock_imports_approve_write_phase_v131();
drop table training_load.imports_approve_phase_requests_v131;
drop table training_load.imports_approve_phase_v131;
drop function training_load.guard_imports_approve_phase_v131();
delete from public.schema_migrations where migration_name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql' and checksum='8fef1bb3d7949ce86011e705e652576f10604ebc1d4fe253853147fc072fa175';
commit;
