-- Closed native Undo database bridge. Existing public vocabulary and v88 ABI remain intact.
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
lock table training_load.import_deletion_log in access exclusive mode nowait;

do $pin$
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202701031000_training_load_v132_import_approve_activation.sql'
      and checksum='b01711aa828a087ee3a404d29f72af4875f6d48d367b5528bd4de4d3594f69f5')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202701031000_training_load_v132_import_approve_activation.sql')
    or exists (select from pg_proc where pronamespace='training_load'::regnamespace
      and starts_with(proname::text,'import_undo_scope_'))
    or public.permission_word_honoured('import.undo') is distinct from false
    or public.permission_word_honoured('import.approve') is distinct from true then
    raise exception 'Undo v133 predecessor or permission phase differs' using errcode='23514';
  end if;

  if exists (
    select from (values
      ('training_load.lock_gpexe_session_undo_right(uuid,uuid)','615ac75ce8c7add4094a35d0cf85f00a','393b146f691d57c5f9a0f8a2ba5b86d5',0),
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66','bbd8ab67934609b1f8cf16ff2904ceb6',3),
      ('training_load.validate_import_deletion_log_v60()','f00bd8533daef19560b07704c87fd4e2','73a3b48bc7bdb5396d25878d4fe56e6a',0)
    ) expected(signature,body,ddl,defaults)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where p.oid is null or md5(p.prosrc) is distinct from expected.body
       or md5(pg_get_functiondef(p.oid)) is distinct from expected.ddl
       or p.proowner is distinct from (select oid from pg_roles where rolname=current_user)
       or p.prosecdef or p.provolatile<>'v' or p.proconfig is not null or p.pronargdefaults<>expected.defaults
  ) or not exists (
    select from pg_proc where oid=to_regprocedure('public.permission_club_module_closed(uuid,text)')
      and md5(prosrc)='1ddbaf5d0eca6e9ec8656cd9fb43067c'
  ) or not exists (
    select from pg_trigger where tgrelid='training_load.import_deletion_log'::regclass and not tgisinternal
    having count(*)=3 and bool_and(tgenabled='O') and
      md5(string_agg(pg_get_triggerdef(oid)||'|'||tgenabled::text,chr(10) order by tgname))='660d8cdd733f55c798fc3ae49b77985f'
  ) then
    raise exception 'Undo v133 existing v76/v88 audit catalog differs' using errcode='23514';
  end if;
end
$pin$;

create function training_load.import_undo_scope_phase()
returns table(contract_version integer,active boolean)
language sql stable set search_path=pg_catalog
as $$ select 1,false $$;

create table training_load.import_undo_scope_witness (
  transaction_id xid8 primary key,
  actor_user_id uuid not null,
  team_id uuid not null,
  candidate_id uuid not null,
  club_id uuid not null,
  scope_type text not null check(scope_type in ('club','team')),
  scope_id uuid not null,
  session_hash text not null check(session_hash ~ '^[A-Za-z0-9_-]{43}$'),
  event_id uuid,
  check((scope_type='club' and scope_id=club_id) or (scope_type='team' and scope_id=team_id))
);

create table training_load.import_undo_scope_use (
  singleton boolean primary key default true check(singleton),
  first_scoped_write_at timestamptz
);
insert into training_load.import_undo_scope_use default values;
alter table training_load.import_undo_scope_witness enable row level security;
alter table training_load.import_undo_scope_use enable row level security;

create function training_load.import_undo_scope_require_finish() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if exists(select from training_load.import_undo_scope_witness where transaction_id=new.transaction_id) then
    raise exception 'Undo scope must be cleared before commit' using errcode='55000';
  end if;
  return null;
end
$$;
create constraint trigger import_undo_scope_finish after insert on training_load.import_undo_scope_witness
deferrable initially deferred for each row execute function training_load.import_undo_scope_require_finish();

create function training_load.import_undo_scope_keep_use() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op='UPDATE' and old.singleton and new.singleton
    and old.first_scoped_write_at is null and new.first_scoped_write_at is not null then
    return new;
  end if;
  raise exception 'Undo first use is immutable' using errcode='55000';
end
$$;
create trigger import_undo_scope_keep_use before update or delete on training_load.import_undo_scope_use
for each row execute function training_load.import_undo_scope_keep_use();
create trigger import_undo_scope_keep_truncate before truncate on training_load.import_undo_scope_use
for each statement execute function training_load.import_undo_scope_keep_use();

create function training_load.import_undo_scope_authority(
  p_actor uuid,p_team uuid,p_club uuid,p_scope text,p_scope_id uuid,p_session_hash text
) returns text language plpgsql set search_path=pg_catalog as $$
declare
  basis text;
  mode text;
begin
  if not exists (select from training_load.import_undo_scope_phase() where contract_version=1 and active)
    or public.permission_word_honoured('import.undo') is distinct from true
    or p_actor is null or p_team is null or p_club is null
    or (p_session_hash ~ '^[A-Za-z0-9_-]{43}$') is distinct from true
    or ((p_scope='club' and p_scope_id=p_club) or (p_scope='team' and p_scope_id=p_team)) is distinct from true then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;
  perform public.lock_club_ceiling(array[p_club],'shared');
  if public.lock_permission_actor(p_actor,p_scope,p_scope_id) = 'platform_admin'
    or not exists (select from public.users u where u.id=p_actor and u.is_active for share)
    or not exists (select from public.auth_sessions s where s.user_id=p_actor and s.token_hash=p_session_hash
      and s.expires_at>clock_timestamp() for share)
    or not exists (select from public.user_workspace_preferences w where w.user_id=p_actor
      and w.workspace_type=p_scope and w.scope_id=p_scope_id for share)
    or public.permission_club_module_closed(p_club,'imports')
    or (p_scope='team' and public.user_has_permission(p_actor,'import.undo',p_scope,p_scope_id) is distinct from true) then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;

  if p_scope='club' then
    perform 1 from public.user_club_roles r where r.user_id=p_actor and r.club_id=p_club
      and r.role='club_admin' and r.is_active for share;
    if found then basis:='club_admin'; end if;
  else
    perform 1 from public.user_team_roles r where r.user_id=p_actor and r.team_id=p_team
      and r.role='team_coach' and r.is_active for share;
    if found then
      perform 1 from training_load.gpexe_import_approvers a where a.user_id=p_actor
        and a.owner_team_id=p_team and a.revoked_at is null for share;
      basis:=case when found then 'team_grant' else 'team_coach' end;
    end if;
  end if;

  select s.mode into mode from training_load.gpexe_team_import_switch s where s.owner_team_id=p_team for share;
  if basis is null or (basis in ('club_admin','team_coach') and mode is distinct from 'team')
    or not exists (select from public.teams t where t.id=p_team and t.club_id=p_club and coalesce(t.is_active,true) for share)
    or not exists (select from public.clubs c where c.id=p_club and coalesce(c.is_active,true) for share)
    or not exists (select from public.auth_sessions s where s.user_id=p_actor and s.token_hash=p_session_hash
      and s.expires_at>clock_timestamp()) then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;
  return basis;
end
$$;

create function training_load.import_undo_scope_begin(
  p_actor uuid,p_team uuid,p_candidate uuid,p_club uuid,p_scope text,p_scope_id uuid,p_session_hash text
) returns void language plpgsql set search_path=pg_catalog as $$
begin
  if p_candidate is null then raise exception 'Scoped Undo unavailable' using errcode='42501'; end if;
  perform training_load.import_undo_scope_authority(p_actor,p_team,p_club,p_scope,p_scope_id,p_session_hash);
  insert into training_load.import_undo_scope_witness
    (transaction_id,actor_user_id,team_id,candidate_id,club_id,scope_type,scope_id,session_hash)
  values (pg_current_xact_id(),p_actor,p_team,p_candidate,p_club,p_scope,p_scope_id,p_session_hash);
end
$$;

create function training_load.import_undo_scope_right(p_actor uuid,p_team uuid,p_candidate uuid)
returns text language plpgsql set search_path=pg_catalog as $$
declare proof training_load.import_undo_scope_witness%rowtype;
begin
  select * into proof from training_load.import_undo_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
  if not found or proof.actor_user_id is distinct from p_actor or proof.team_id is distinct from p_team
    or proof.candidate_id is distinct from p_candidate
    or public.permission_club_lock_held(proof.club_id,'shared') is distinct from true then
    raise exception 'Scoped Undo unavailable' using errcode='42501';
  end if;
  return training_load.import_undo_scope_authority(p_actor,p_team,proof.club_id,proof.scope_type,proof.scope_id,proof.session_hash);
end
$$;

create function training_load.import_undo_scope_finish_command()
returns void language plpgsql set search_path=pg_catalog as $$
declare proof training_load.import_undo_scope_witness%rowtype;
begin
  select * into proof from training_load.import_undo_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
  if not found then raise exception 'Scoped Undo unavailable' using errcode='42501'; end if;
  perform training_load.import_undo_scope_right(proof.actor_user_id,proof.team_id,proof.candidate_id);
  delete from training_load.import_undo_scope_witness where transaction_id=proof.transaction_id;
end
$$;

create function training_load.import_undo_scope_arm_event(p_actor uuid,p_team uuid,p_candidate uuid,p_event uuid)
returns void language plpgsql set search_path=pg_catalog as $$
begin
  perform training_load.import_undo_scope_right(p_actor,p_team,p_candidate);
  if p_event is null or not exists (
    select from training_load.gpexe_import_approvals a join training_load.gpexe_import_candidates c on c.id=a.candidate_id
    where a.candidate_id=p_candidate and a.metric_event_id=p_event and c.owner_team_id=p_team
  ) then raise exception 'Scoped Undo target differs' using errcode='42501'; end if;
  update training_load.import_undo_scope_witness set event_id=p_event
    where transaction_id=pg_current_xact_id_if_assigned() and event_id is null;
  if not found then raise exception 'Scoped Undo already armed' using errcode='42501'; end if;
end
$$;

create function training_load.import_undo_scope_audit_right(p_actor uuid,p_team uuid,p_event uuid)
returns text language plpgsql set search_path=pg_catalog as $$
declare proof training_load.import_undo_scope_witness%rowtype; basis text;
begin
  select * into proof from training_load.import_undo_scope_witness where transaction_id=pg_current_xact_id_if_assigned();
  if not found then return training_load.lock_gpexe_session_undo_right(p_actor,p_team); end if;
  if proof.event_id is null or proof.event_id is distinct from p_event
    or exists(select from training_load.metric_events where id=p_event) then
    raise exception 'Scoped Undo audit target differs' using errcode='42501';
  end if;
  basis:=training_load.import_undo_scope_right(p_actor,p_team,proof.candidate_id);
  update training_load.import_undo_scope_use set first_scoped_write_at=clock_timestamp()
    where singleton and first_scoped_write_at is null;
  if not exists(select from training_load.import_undo_scope_use where singleton and first_scoped_write_at is not null) then
    raise exception 'Scoped Undo evidence missing' using errcode='55000';
  end if;
  return basis;
end
$$;

do $install$
declare definition text; seam text; target regprocedure;
begin
  target := 'training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure;
  select pg_get_functiondef(target) into strict definition;
  seam := 'FUNCTION training_load.undo_imported_session(';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Unexpected v88 declaration seam'; end if;
  definition := replace(definition,seam,'FUNCTION training_load.import_undo_scope_command(');
  seam := 'v_basis := training_load.lock_gpexe_session_undo_right(p_actor, p_team);';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Unexpected v88 authorization seam'; end if;
  definition := replace(definition,seam,'v_basis := training_load.import_undo_scope_right(p_actor,p_team,p_candidate);');
  seam := '  -- 3. A replay answers the saved outcome before any further lock.';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Unexpected v88 replay seam'; end if;
  definition := replace(definition,seam,'  perform training_load.import_undo_scope_right(p_actor,p_team,p_candidate);'||chr(10)||chr(10)||seam);
  seam := '  -- 7. The removal, in the CLI''s order, under the marker.';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Unexpected v88 mutation seam'; end if;
  definition := replace(definition,seam,'  perform training_load.import_undo_scope_arm_event(p_actor,p_team,p_candidate,v_event_id);'||chr(10)||chr(10)||seam);
  execute definition;

  target := 'training_load.validate_import_deletion_log_v60()'::regprocedure;
  select pg_get_functiondef(target) into strict definition;
  seam := 'training_load.lock_gpexe_session_undo_right(new.deleted_by_user_id, new.owner_team_id)';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Unexpected v60 authorization seam'; end if;
  execute replace(definition,seam,'training_load.import_undo_scope_audit_right(new.deleted_by_user_id,new.owner_team_id,new.event_id)');
end
$install$;

do $acl$
declare table_row record; function_row record; grant_row record; grantee_sql text;
begin
  for table_row in select c.oid,c.relowner,c.relacl from pg_class c where c.oid in (
    'training_load.import_undo_scope_witness'::regclass,'training_load.import_undo_scope_use'::regclass
  )
  loop
    for grant_row in
      select distinct a.grantee from aclexplode(coalesce(table_row.relacl,acldefault('r',table_row.relowner))) a
        where a.grantee<>table_row.relowner
    loop
      grantee_sql:=case when grant_row.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grant_row.grantee)) end;
      execute format('revoke all on table %s from %s',table_row.oid::regclass,grantee_sql);
    end loop;
  end loop;

  for function_row in
    select p.oid,p.proowner,p.proacl from pg_proc p where p.pronamespace='training_load'::regnamespace
      and starts_with(p.proname::text,'import_undo_scope_')
  loop
    for grant_row in
      select distinct a.grantee from aclexplode(coalesce(function_row.proacl,acldefault('f',function_row.proowner))) a
        where a.grantee<>function_row.proowner
    loop
      grantee_sql:=case when grant_row.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grant_row.grantee)) end;
      execute format('revoke all on function %s from %s',function_row.oid::regprocedure,grantee_sql);
    end loop;
  end loop;

  if exists (
    select from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    where c.oid in ('training_load.import_undo_scope_witness'::regclass,'training_load.import_undo_scope_use'::regclass)
      and a.grantee<>c.relowner
  ) or exists (
    select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.pronamespace='training_load'::regnamespace and starts_with(p.proname::text,'import_undo_scope_')
      and a.grantee<>p.proowner
  ) then
    raise exception 'Undo v133 scoped grants are not owner only' using errcode='23514';
  end if;
end
$acl$;
