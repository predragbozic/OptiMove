-- Installs the closed Imports Approve/track journal authority bridge.
-- The existing binaries and role evaluator keep their legacy path until a later release.
set local lock_timeout='5s';
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices in access exclusive mode nowait;
do $pin$ begin
if (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.lock_gpexe_import_approver(uuid,uuid)')) is distinct from '09b80cfea087b2c0e7aba47284010412'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()')) is distinct from 'febf8070345d1983e4c3bf1addec96c9'
  or not exists (select from pg_trigger where tgrelid='training_load.gpexe_import_approvals'::regclass and tgfoid=to_regprocedure('training_load.validate_gpexe_import_approval()') and tgenabled='O')
  or ((select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='a57ec50b5b0f5dd3fb99175d30275e6b') is distinct from true
  or ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='909c3c79b14b7bf95992240e2058c39f' and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass)='12e9382083be7ad54b443963f4de7394') is distinct from true
then raise exception 'Existing Imports authority catalog changed'; end if;
if not (exists(select from public.schema_migrations where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql' and checksum='b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6') and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql')) or not (not public.permission_word_honoured('import.approve')) then raise exception 'Unexpected Imports predecessor or phase'; end if;
if (exists (
  select from pg_proc p where p.oid=to_regprocedure('public.permission_word_honoured(text)') and md5(p.prosrc)='439322da5e9d1c759f59cfbe90074fc6')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('public.permission_club_module_closed(uuid,text)') and md5(p.prosrc)='1ddbaf5d0eca6e9ec8656cd9fb43067c')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)') and md5(p.prosrc)='50d042ff81721bf983da67521ee8f8bb')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('public.lock_club_ceiling(uuid[],text)') and md5(p.prosrc)='ee43ae057289f628c199efabf1160d27')
  and (select count(*)=2 and bool_and(not p.prosecdef and p.provolatile='v' and p.proconfig is null)
  from pg_proc p where p.oid in ('training_load.validate_gpexe_import_approval()'::regprocedure,'training_load.validate_gpexe_track_choice()'::regprocedure))
  and (select count(*)=2 and bool_and(p.proacl is null or not exists (
  select from aclexplode(p.proacl) a where a.grantee<>p.proowner and a.grantee<>0 and a.is_grantable))
  from pg_proc p where p.oid in ('training_load.validate_gpexe_import_approval()'::regprocedure,'training_load.validate_gpexe_track_choice()'::regprocedure))
  and exists (select from pg_roles where rolname=current_user and (rolsuper or not exists (
  select from pg_class c where c.oid in (
    'training_load.gpexe_import_approvals'::regclass,'training_load.gpexe_track_choices'::regclass)
    and not pg_has_role(current_user,c.relowner,'USAGE')) and not exists (
    select from pg_proc p where p.oid in ('training_load.validate_gpexe_import_approval()'::regprocedure,
      'training_load.validate_gpexe_track_choice()'::regprocedure) and not pg_has_role(current_user,p.proowner,'USAGE'))))
  and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_import_approvals'::regclass))='c964a4de951693536ba8310f21b4c4e8') is distinct from true then
  raise exception 'Imports v129 requires its exact v128 catalog and a compatible migrator role';
end if;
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
CREATE OR REPLACE FUNCTION training_load.validate_gpexe_import_approval()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  right_row record;
  cand record;
  seen_status text;
begin
  if tg_op <> 'INSERT' then
    raise exception 'gpexe_import_approvals is append-only (% refused)', tg_op;
  end if;
  -- Roles before the candidate: the lock order above.
  select * into right_row from training_load.import_approve_scope_right(new.approved_by_user_id,new.owner_team_id,new.candidate_id,true);
  if right_row.basis is distinct from new.approval_basis or right_row.grant_id is distinct from new.approver_grant_id then
    raise exception 'gpexe_import_approvals: the recorded basis does not match the approver''s current right'
      using errcode = 'insufficient_privilege';
  end if;
  select owner_team_id, gpexe_team_session_id, bundle_hash, preview_hash, status, raw_bundle is not null as has_snapshot, raw_expires_at,
         coalesce(jsonb_array_length(preview -> 'changesToImported'), 0) as changes_to_imported,
         last_seen_check_id, drill_parameter_effect
    into cand
    from training_load.gpexe_import_candidates
   where id = new.candidate_id
   for update;
  if not found or cand.owner_team_id is distinct from new.owner_team_id then
    raise exception 'gpexe_import_approvals: candidate % does not belong to team %', new.candidate_id, new.owner_team_id;
  end if;
  if cand.status <> 'pending' then
    raise exception 'gpexe_import_approvals: candidate % is %, not pending', new.candidate_id, cand.status;
  end if;
  if not cand.has_snapshot or cand.raw_expires_at <= now() then
    raise exception 'gpexe_import_approvals: the snapshot of candidate % has expired', new.candidate_id;
  end if;
  if cand.gpexe_team_session_id is distinct from new.gpexe_team_session_id
     or cand.bundle_hash is distinct from new.bundle_hash
     or cand.preview_hash is distinct from new.preview_hash then
    raise exception 'gpexe_import_approvals: the approval does not match the candidate''s content and preview';
  end if;
  -- The accepted changes are the ones the preview lists, not a number the
  -- writer chose (the CHECK then requires them accepted when there are any).
  if new.changes_to_imported is distinct from cand.changes_to_imported then
    raise exception 'gpexe_import_approvals: changes_to_imported does not match the candidate''s preview';
  end if;
  -- v33: only a candidate whose last sighting is a check of its team that
  -- atomically succeeded is actionable, and a session with two or more drills
  -- only with a confirmed drill-parameter effect.
  select status into seen_status from training_load.gpexe_import_checks where id = cand.last_seen_check_id and owner_team_id = cand.owner_team_id;
  if seen_status is distinct from 'succeeded' then
    raise exception 'gpexe_import_approvals: candidate % is not confirmed by a succeeded check', new.candidate_id;
  end if;
  if cand.drill_parameter_effect is null or cand.drill_parameter_effect not in ('not_required', 'confirmed') then
    raise exception 'gpexe_import_approvals: candidate % has no confirmed drill-parameter effect', new.candidate_id;
  end if;
  -- v59: the set of athletes left out is a canonical, sorted, unique list of GPEXE ids. (The size and the pairing with
  -- subset_hash are the table's own CHECKs.) That the set and the hash match a preview is the application's step 12.
  if cardinality(new.excluded_athlete_ids) > 0 then
    if array_ndims(new.excluded_athlete_ids) is distinct from 1
       or exists (select 1 from unnest(new.excluded_athlete_ids) as x where x is null or x !~ '^(0|[1-9][0-9]{0,11})$') then
      raise exception 'gpexe_import_approvals: excluded_athlete_ids must be canonical GPEXE athlete ids' using errcode = '23514';
    end if;
    if new.excluded_athlete_ids is distinct from (select array_agg(x order by x::bigint) from unnest(new.excluded_athlete_ids) as x)
       or (select count(distinct x) from unnest(new.excluded_athlete_ids) as x) <> cardinality(new.excluded_athlete_ids) then
      raise exception 'gpexe_import_approvals: excluded_athlete_ids must be sorted numerically and unique' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$function$
;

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
CREATE OR REPLACE FUNCTION training_load.validate_gpexe_track_choice()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
declare
  v_actor uuid := training_load.track_choice_context_actor();
  v_right record;
  v_prior record;
begin
  if new.chosen_by_user_id is distinct from v_actor then
    raise exception 'track choice: the author must be the acting user' using errcode = '42501';
  end if;
  -- The approval's own right, under its locks (42501 when none; 55000 when the team's switch is off or in pilot mode).
  select r.basis, r.grant_id into v_right from training_load.import_approve_scope_track_right(v_actor,new.owner_team_id,new.gpexe_team_session_id,false) r limit 1;
  if v_right.basis is distinct from new.chosen_basis or v_right.grant_id is distinct from new.chosen_grant_id then
    raise exception 'track choice: the basis must be the acting user''s right' using errcode = '42501';
  end if;
  if new.choice = 'track' and position(';' || new.chosen_track_id || ':' in ';' || new.track_set_fingerprint) = 0 then
    raise exception 'track choice: the chosen track is one of the athlete''s tracks' using errcode = '23514';
  end if;
  if new.supersedes_choice_id is null then
    if new.choice = 'cleared' then
      raise exception 'track choice: there is no choice to clear' using errcode = '23514';
    end if;
    if exists (select 1 from training_load.gpexe_track_choices c
                where c.owner_team_id = new.owner_team_id and c.gpexe_team_session_id = new.gpexe_team_session_id
                  and c.gpexe_athlete_id = new.gpexe_athlete_id) then
      raise exception 'track choice: a later choice supersedes the athlete''s current one' using errcode = '23514';
    end if;
    return new;
  end if;
  select c.owner_team_id, c.gpexe_team_session_id, c.gpexe_athlete_id, c.choice into v_prior
    from training_load.gpexe_track_choices c where c.id = new.supersedes_choice_id for update;
  if not found or v_prior.owner_team_id is distinct from new.owner_team_id
     or v_prior.gpexe_team_session_id is distinct from new.gpexe_team_session_id
     or v_prior.gpexe_athlete_id is distinct from new.gpexe_athlete_id then
    raise exception 'track choice: a choice supersedes a choice of the same athlete of the same session' using errcode = '23514';
  end if;
  if exists (select 1 from training_load.gpexe_track_choices c where c.supersedes_choice_id = new.supersedes_choice_id) then
    raise exception 'track choice: the superseded choice is not the current one' using errcode = '23514';
  end if;
  if new.choice = 'cleared' and v_prior.choice = 'cleared' then
    raise exception 'track choice: there is no choice to clear' using errcode = '23514';
  end if;
  return new;
end;
$function$
;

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
