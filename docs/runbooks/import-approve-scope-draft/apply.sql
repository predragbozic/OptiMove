-- UNNUMBERED DRAFT. Resolve all @@ tokens against the actual previous build before any release.
set local lock_timeout='5s';
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices in access exclusive mode nowait;
do $pin$ begin
if (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.lock_gpexe_import_approver(uuid,uuid)')) is distinct from '@@PREVIOUS_RIGHT_MD5@@'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()')) is distinct from '@@PREVIOUS_AUDIT_MD5@@'
  or not exists (select from pg_trigger where tgrelid='training_load.gpexe_import_approvals'::regclass and tgfoid=to_regprocedure('training_load.validate_gpexe_import_approval()') and tgenabled='O')
  or ((select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='@@PREVIOUS_TRIGGER_CATALOG_MD5@@') is distinct from true
  or ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='@@PREVIOUS_TRACK_MD5@@' and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass)='@@PREVIOUS_TRACK_TRIGGER_CATALOG_MD5@@') is distinct from true
then raise exception 'Existing Imports authority catalog changed'; end if;
if not (exists(select from public.schema_migrations where migration_name='@@PREVIOUS_NAME@@' and checksum='@@PREVIOUS_SHA256@@') and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'@@PREVIOUS_NAME@@')) or not (not public.permission_word_honoured('import.approve')) then raise exception 'Unexpected Imports predecessor or phase'; end if;
end $pin$;
create table training_load.import_approve_scope_witness (
 transaction_id xid8 primary key,
 actor_user_id uuid not null,
 team_id uuid not null,
 target_id uuid not null,
 club_id uuid not null,
 scope_type text not null check(scope_type in ('club','team')),
 scope_id uuid not null,
 session_hash text not null,
 command_kind text not null check(command_kind in ('approve','track_choice'))
);
create table training_load.import_approve_scope_use (
 singleton boolean primary key default true check(singleton),
 first_scoped_write_at timestamptz
);
insert into training_load.import_approve_scope_use default values;
alter table training_load.import_approve_scope_witness enable row level security;
alter table training_load.import_approve_scope_use enable row level security;
create function training_load.import_approve_scope_require_finish() returns trigger language plpgsql set search_path=pg_catalog as $finish$
begin
 if exists(select from training_load.import_approve_scope_witness where transaction_id=new.transaction_id) then
  raise exception 'Scoped Imports witness must be cleared before commit' using errcode='55000';
 end if;
 return null;
end
$finish$;
create constraint trigger import_approve_scope_finish after insert on training_load.import_approve_scope_witness deferrable initially deferred for each row execute function training_load.import_approve_scope_require_finish();
create function training_load.import_approve_scope_immutable_use() returns trigger language plpgsql set search_path=pg_catalog as $use$
begin
 if tg_op='UPDATE' then
  if old.singleton and new.singleton and old.first_scoped_write_at is null and new.first_scoped_write_at is not null then return new; end if;
 end if;
 raise exception 'Scoped Imports first use is immutable' using errcode='55000';
end
$use$;
create trigger import_approve_scope_keep_use before update or delete on training_load.import_approve_scope_use for each row execute function training_load.import_approve_scope_immutable_use();
create trigger import_approve_scope_keep_truncate before truncate on training_load.import_approve_scope_use for each statement execute function training_load.import_approve_scope_immutable_use();
create function training_load.import_approve_scope_begin(p_actor uuid,p_team uuid,p_target uuid,p_club uuid,p_scope text,p_scope_id uuid,p_session_hash text,p_command text default 'approve') returns void
language plpgsql set search_path=pg_catalog as $begin_scope$
begin
 if p_command not in ('approve','track_choice') or p_command is null or not public.permission_word_honoured('import.approve') or p_target is null or p_session_hash !~ '^[A-Za-z0-9_-]{43}$' or p_club is null
    or ((p_scope='club' and p_scope_id=p_club) or (p_scope='team' and p_scope_id=p_team)) is distinct from true then
  raise exception 'Scoped Imports unavailable' using errcode='42501';
 end if;
 perform public.lock_club_ceiling(array[p_club],'shared');
 insert into training_load.import_approve_scope_witness values(pg_current_xact_id(),p_actor,p_team,p_target,p_club,p_scope,p_scope_id,p_session_hash,p_command);
end
$begin_scope$;
create function training_load.import_approve_scope_finish_command() returns void language sql set search_path=pg_catalog as $finish_command$
 delete from training_load.import_approve_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
$finish_command$;
create function training_load.import_approve_scope_right(p_actor uuid,p_team uuid,p_target uuid,p_audit boolean default false,p_command text default 'approve',p_replay boolean default false)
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
@@SCOPED_AUDIT_DDL@@

-- v67 receipts stay keyed by source session/athlete. Bind the exact existing
-- candidate in the same transaction without introducing a receipt column.
create function training_load.import_approve_scope_track_right(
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
@@SCOPED_TRACK_DDL@@

-- BEFORE INSERT can execute for a discarded/conflicting row. Stamp only from
-- the successful AFTER INSERT trigger in the same write transaction.
create function training_load.import_approve_scope_track_inserted() returns trigger
language plpgsql set search_path=pg_catalog as $track_inserted$
begin
  perform training_load.import_approve_scope_track_right(new.chosen_by_user_id,new.owner_team_id,new.gpexe_team_session_id,true);
  return null;
end
$track_inserted$;
create trigger gpexe_track_choices_scoped_use after insert on training_load.gpexe_track_choices
  for each row execute function training_load.import_approve_scope_track_inserted();

do $acl$ declare r text; begin
 for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
  union all select 'PUBLIC' loop
   execute format('revoke all on training_load.import_approve_scope_witness, training_load.import_approve_scope_use from %s',case when r='PUBLIC' then r else quote_ident(r) end);
   execute format('revoke all on function training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text), training_load.import_approve_scope_finish_command(), training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean), training_load.import_approve_scope_require_finish(), training_load.import_approve_scope_immutable_use(), training_load.import_approve_scope_track_right(uuid,uuid,text,boolean), training_load.import_approve_scope_track_inserted() from %s',case when r='PUBLIC' then r else quote_ident(r) end);
 end loop; end $acl$;
