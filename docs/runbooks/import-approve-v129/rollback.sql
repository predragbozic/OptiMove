begin;
set local lock_timeout='5s';
do $migration$ begin
 if not pg_try_advisory_xact_lock(822026) then raise exception 'Migrator busy'; end if;
end $migration$;
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices in access exclusive mode nowait;
lock table training_load.import_approve_scope_use, training_load.import_approve_scope_witness in access exclusive mode nowait;
do $down$ begin
 if not ((select count(*)=1 from public.schema_migrations where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql' and checksum='b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e')) or exists(select from public.schema_migrations where migration_name<>'migrations_v2/202612311000_training_load_v129_import_approve_closed.sql' and migration_name ~ '^migrations_v2/[0-9]{12}_' and (migration_name>'migrations_v2/202612311000_training_load_v129_import_approve_closed.sql' or applied_at >= (select applied_at from public.schema_migrations where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql'))) then raise exception 'Imports rollback registry changed'; end if;
 if ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()'))='d194d06ce749ff65348b83cc9e2fb8b5') is distinct from true or ((select count(*)=1 and bool_and(first_scoped_write_at is null) from training_load.import_approve_scope_use) and not exists(select from training_load.import_approve_scope_witness)) is distinct from true or ((select count(*)=3 and bool_and(tgenabled='O') from pg_trigger where not tgisinternal and tgrelid in ('training_load.import_approve_scope_use'::regclass,'training_load.import_approve_scope_witness'::regclass))) is distinct from true or not (not public.permission_word_honoured('import.approve')) then raise exception 'Imports rollback requires untouched inactive scope'; end if;
 if ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='a11a2ab76528682aeafe610b003c86ff'
    and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname<>'gpexe_track_choices_scoped_use')='12e9382083be7ad54b443963f4de7394'
    and exists(select from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname='gpexe_track_choices_scoped_use' and tgtype=5 and tgenabled='O' and tgfoid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'))='48dc04d82138a322974e9382d4b8d8a3'
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='58bd0be2e3e5216f686addbc880c3fb8') is distinct from true then raise exception 'Imports track scope catalog changed'; end if;
if ((exists (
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
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_import_approvals'::regclass))='c964a4de951693536ba8310f21b4c4e8') is true
  and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass))='d5b2160668b437efcd19c85f0b5f0bc3'
  and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_track_choices'::regclass))='0e6f1cce5dd899d5a0e54d3051cf7409'
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text)') and md5(p.prosrc)='9c04913be8f081723fb36302c3c6a5cd')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_finish_command()') and md5(p.prosrc)='ef0c6abe8c541a202634357472177743')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)') and md5(p.prosrc)='72a23b0529cf45b272363563ee6f25a8')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_require_finish()') and md5(p.prosrc)='169c34c88467b64e1e27bb29341a3df1')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_immutable_use()') and md5(p.prosrc)='2a8303c0204cd9e142bb11174af90c3b')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)') and md5(p.prosrc)='48dc04d82138a322974e9382d4b8d8a3')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_track_inserted()') and md5(p.prosrc)='58bd0be2e3e5216f686addbc880c3fb8')) is distinct from true or (not exists (
  select from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
  where c.oid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass) and a.grantee<>c.relowner
) and not exists (
  select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid in ('training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure,'training_load.import_approve_scope_finish_command()'::regprocedure,'training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)'::regprocedure,'training_load.import_approve_scope_require_finish()'::regprocedure,'training_load.import_approve_scope_immutable_use()'::regprocedure,'training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'::regprocedure,'training_load.import_approve_scope_track_inserted()'::regprocedure) and a.grantee<>p.proowner
) and not exists (
  select from pg_attribute a where a.attrelid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass) and a.attnum>0 and a.attacl is not null
) and not exists (
  select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (
    exists(select from pg_class c where c.oid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass) and
     has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    or exists(select from pg_proc p where p.oid in ('training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure,'training_load.import_approve_scope_finish_command()'::regprocedure,'training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)'::regprocedure,'training_load.import_approve_scope_require_finish()'::regprocedure,'training_load.import_approve_scope_immutable_use()'::regprocedure,'training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'::regprocedure,'training_load.import_approve_scope_track_inserted()'::regprocedure) and has_function_privilege(r.oid,p.oid,'EXECUTE'))
  )
)) is distinct from true then
  raise exception 'Imports v129 catalog or private privileges changed';
end if;
end $down$;
drop trigger gpexe_track_choices_scoped_use on training_load.gpexe_track_choices;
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
  select r.basis, r.grant_id into v_right from training_load.lock_gpexe_import_approver(v_actor, new.owner_team_id) r limit 1;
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
  select * into right_row from training_load.lock_gpexe_import_approver(new.approved_by_user_id, new.owner_team_id);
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
do $pin$ begin
if (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.lock_gpexe_import_approver(uuid,uuid)')) is distinct from '09b80cfea087b2c0e7aba47284010412'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()')) is distinct from 'febf8070345d1983e4c3bf1addec96c9'
  or not exists (select from pg_trigger where tgrelid='training_load.gpexe_import_approvals'::regclass and tgfoid=to_regprocedure('training_load.validate_gpexe_import_approval()') and tgenabled='O')
  or ((select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='a57ec50b5b0f5dd3fb99175d30275e6b') is distinct from true
  or ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='909c3c79b14b7bf95992240e2058c39f' and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass)='12e9382083be7ad54b443963f4de7394') is distinct from true
then raise exception 'Existing Imports authority catalog changed'; end if;
if ((exists (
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
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_import_approvals'::regclass))='c964a4de951693536ba8310f21b4c4e8') is true and
    (select md5(prosrc) from pg_proc where oid='training_load.validate_gpexe_track_choice()'::regprocedure)='909c3c79b14b7bf95992240e2058c39f'
    and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_track_choices'::regclass))='12e9382083be7ad54b443963f4de7394') is distinct from true then
  raise exception 'Imports v129 original authority restoration differs';
end if;
end $pin$;
drop function training_load.import_approve_scope_track_inserted();
drop function training_load.import_approve_scope_track_right(uuid,uuid,text,boolean);
drop function training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean);
drop function training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text);
drop function training_load.import_approve_scope_finish_command();
drop table training_load.import_approve_scope_witness;
drop table training_load.import_approve_scope_use;
drop function training_load.import_approve_scope_require_finish();
drop function training_load.import_approve_scope_immutable_use();
delete from public.schema_migrations where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql' and checksum='b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e';
commit;
