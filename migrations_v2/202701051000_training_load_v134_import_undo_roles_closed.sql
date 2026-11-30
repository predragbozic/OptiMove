-- Install the closed Imports Undo policy and preserve existing Approve behavior.

-- Legacy journal fence
set local search_path=pg_catalog,public;
set local lock_timeout='5s';
lock table training_load.import_deletion_log in access exclusive mode nowait;

do $pin$
begin
  if not exists (
    select from public.schema_migrations
    where migration_name='migrations_v2/202701041000_training_load_v133_import_undo_closed.sql'
      and checksum='3f7ac8883aeeca6c1061da30cd2d244b448b3362dd6e06d775f463086bd8a685'
  ) or exists (
    select from public.schema_migrations
    where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202701041000_training_load_v133_import_undo_closed.sql'
  ) or public.permission_word_honoured('import.approve') is distinct from true
    or public.permission_word_honoured('import.undo') is distinct from false
    or not exists (select from training_load.import_undo_scope_use where singleton and first_scoped_write_at is null)
    or exists (select from training_load.import_undo_scope_witness)
    or to_regclass('training_load.import_undo_cutover_state') is not null
    or to_regprocedure('training_load.import_undo_legacy_journal_fence(text)') is not null then
    raise exception 'Undo closed fence prerequisite differs' using errcode='23514';
  end if;
  if exists (
    select from (values
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66','bbd8ab67934609b1f8cf16ff2904ceb6',3,false),
      ('training_load.import_undo_scope_audit_right(uuid,uuid,uuid)','0d3e3dae7e53473391aef8b564140e32','6de656af660e36b5bed6c83450f3a0dc',0,true),
      ('training_load.validate_import_deletion_log_v60()','17832f6d150e4e794395658aae9ca7b9','2387f82b57100cec337201934af2bae1',0,false),
      ('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)','747d83c95e3ed24113df39744b3c109e','ac5bf8bd0669cf357f4e2276dab9ad6e',0,true)
    ) expected(signature,body,ddl,defaults,fixed_path)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where p.oid is null or md5(p.prosrc) is distinct from expected.body
      or md5(pg_get_functiondef(p.oid)) is distinct from expected.ddl
      or p.proowner is distinct from (select oid from pg_roles where rolname=current_user)
      or p.prosecdef or p.provolatile<>'v' or p.pronargdefaults<>expected.defaults
      or p.proconfig is distinct from case when expected.fixed_path then array['search_path=pg_catalog'] end
  ) or not exists (
    select from pg_trigger where tgrelid='training_load.import_deletion_log'::regclass and not tgisinternal
    having count(*)=3 and bool_and(tgenabled='O') and
      md5(string_agg(pg_get_triggerdef(oid)||'|'||tgenabled::text,chr(10) order by tgname))='660d8cdd733f55c798fc3ae49b77985f'
  ) then
    raise exception 'Undo closed fence legacy journal catalog differs' using errcode='23514';
  end if;
end
$pin$;

create table training_load.import_undo_cutover_state (
  singleton boolean primary key default true check(singleton),
  phase text not null check(phase in ('closed','active','paused')),
  retired_legacy boolean not null,
  constraint import_undo_cutover_closed check(phase='closed' and not retired_legacy),
  check(retired_legacy=(phase in ('active','paused')))
);
insert into training_load.import_undo_cutover_state(phase,retired_legacy) values('closed',false);
alter table training_load.import_undo_cutover_state enable row level security;

create function training_load.import_undo_cutover_keep() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  if tg_op<>'UPDATE' or not exists (
    select from pg_locks where locktype='relation' and pid=pg_backend_pid() and granted
      and relation='training_load.import_deletion_log'::regclass and mode='AccessExclusiveLock'
  ) then
    raise exception 'Undo phase transition requires the exclusive journal lock' using errcode='55000';
  end if;
  if old.singleton is distinct from new.singleton or not (
    (old.phase='closed' and not old.retired_legacy and new.phase='active' and new.retired_legacy)
    or (old.phase='active' and old.retired_legacy and new.phase='paused' and new.retired_legacy)
  ) then
    raise exception 'Undo phase transition is not monotonic' using errcode='55000';
  end if;
  return new;
end
$$;
create trigger import_undo_cutover_keep_rows before update or delete on training_load.import_undo_cutover_state
for each row execute function training_load.import_undo_cutover_keep();
create trigger import_undo_cutover_no_truncate before truncate on training_load.import_undo_cutover_state
for each statement execute function training_load.import_undo_cutover_keep();

create function training_load.import_undo_legacy_journal_fence(p_basis text)
returns void language plpgsql set search_path=pg_catalog as $$
declare retired boolean;
begin
  -- The journal is the common fence for the legacy command and audit trigger.
  -- The exclusive operator lock is acquired before any phase transition.
  lock table training_load.import_deletion_log in row exclusive mode;
  -- A snapshot taken before retirement must fail if the cutover row changed.
  select retired_legacy into strict retired from training_load.import_undo_cutover_state where singleton for share;
  if retired and p_basis is distinct from 'platform_admin' then
    raise exception 'Legacy Undo is retired' using errcode='42501';
  end if;
end
$$;

do $install$
declare definition text; seam text;
begin
  select pg_get_functiondef('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure) into strict definition;
  seam:='v_basis := training_load.lock_gpexe_session_undo_right(p_actor, p_team);';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Ambiguous legacy pre-effect seam'; end if;
  execute replace(definition,seam,seam||chr(10)||'  perform training_load.import_undo_legacy_journal_fence(v_basis);');

  select pg_get_functiondef('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)'::regprocedure) into strict definition;
  seam:='perform training_load.import_undo_scope_authority(p_actor,p_team,p_club,p_scope,p_scope_id,p_session_hash);';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Ambiguous scoped phase seam'; end if;
  execute replace(definition,seam,seam||chr(10)||'  lock table training_load.import_deletion_log in row exclusive mode;'
    ||chr(10)||'  '||seam);

  select pg_get_functiondef('training_load.import_undo_scope_audit_right(uuid,uuid,uuid)'::regprocedure) into strict definition;
  seam:='if not found then return training_load.lock_gpexe_session_undo_right(p_actor,p_team); end if;';
  if cardinality(string_to_array(definition,seam))<>2 then raise exception 'Ambiguous legacy audit seam'; end if;
  execute replace(definition,seam,$fence$
  if not found then
    basis:=training_load.lock_gpexe_session_undo_right(p_actor,p_team);
    perform training_load.import_undo_legacy_journal_fence(basis);
    return basis;
  end if;$fence$);
end
$install$;

do $acl$
declare grantee_id oid; grantee_sql text;
begin
  for grantee_id in
    select a.grantee from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where c.oid='training_load.import_undo_cutover_state'::regclass and a.grantee<>c.relowner
    union
    select a.grantee from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid in ('training_load.import_undo_legacy_journal_fence(text)'::regprocedure,'training_load.import_undo_cutover_keep()'::regprocedure) and a.grantee<>p.proowner
  loop
    grantee_sql:=case when grantee_id=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grantee_id)) end;
    execute format('revoke all on training_load.import_undo_cutover_state from %s',grantee_sql);
    execute format('revoke all on function training_load.import_undo_legacy_journal_fence(text),training_load.import_undo_cutover_keep() from %s',grantee_sql);
  end loop;
end
$acl$;

-- Retained Team rights
set local search_path=pg_catalog,public;
do $pin$
begin
  if public.permission_word_honoured('import.approve') is distinct from true
    or public.permission_word_honoured('import.undo') is distinct from false
    or exists (
      select from (values
        ('public.permission_club_role_version_items_guard()','83a84ef861b0d36e7414199c621a17d8'),
        ('public.permission_club_role_versions_complete()','be76e47899bbfe63ed97910b3ac4c382'),
        ('public.permission_custom_role_items_guard()','d5292bd85372d5f1f49ecb156f5df95c'),
        ('public.permission_custom_roles_complete()','f72283de511b3bcce3cb4aa68f1df423')
      ) expected(signature,body)
      left join pg_proc p on p.oid=to_regprocedure(expected.signature)
      where p.oid is null or md5(p.prosrc) is distinct from expected.body
        or p.prosecdef or p.provolatile<>'v'
        or p.proconfig is distinct from array['search_path=pg_catalog, public']
        or p.proowner is distinct from (select oid from pg_roles where rolname=current_user)
    )
    or exists (
      select from (values
        ('public.permission_club_role_version_items',4,'4cd4e5f14d89fa25a8ebfc3931e84794'),
        ('public.permission_club_role_versions',5,'d65c278aae0a9c1c4dacfa6d8855ee50'),
        ('public.permission_custom_role_items',3,'57fbd470aebcf5dd807762eec841674a'),
        ('public.permission_custom_roles',4,'7c0f3c325ba59d01d34d7fe354d9682d')
      ) expected(relation,guard_count,guard_hash)
      cross join lateral (
        select count(*) as count,bool_and(tgenabled='O') as enabled,
          md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) as hash
        from pg_trigger where tgrelid=to_regclass(expected.relation) and not tgisinternal
      ) actual
      where actual.count<>expected.guard_count or actual.enabled is distinct from true
        or actual.hash is distinct from expected.guard_hash
    )
  then
    raise exception 'Retained Team role predecessor catalog differs' using errcode='23514';
  end if;
end
$pin$;

create function public.permission_import_undo_protected_team_role(p_role uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $role$
  select public.permission_word_honoured('import.undo') and exists(
    select from public.permission_roles r where r.id=p_role and r.owner_scope='system' and r.basic_key='team_coach'
      and r.archived_at is null and r.assignable_team and not r.assignable_club)
$role$;
create function public.permission_import_undo_protected_native_custom(p_custom uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $custom$
  select exists(select from public.permission_custom_roles c
    join public.teams t on t.id=c.scope_id and t.club_id=c.club_id
    join public.user_team_roles h on h.id=c.holding_row_id and h.updated_at=c.holding_row_version
      and h.team_id=t.id and h.user_id=c.user_id and h.role='team_coach' and h.is_active
    where c.id=p_custom and c.scope_type='team' and c.holding_assignment_id is null
      and c.holding_row_table='user_team_roles'
      and public.permission_import_undo_protected_team_role(c.base_role_id))
$custom$;
revoke all on function public.permission_import_undo_protected_team_role(uuid),
  public.permission_import_undo_protected_native_custom(uuid) from public;

create or replace function public.permission_club_role_version_items_guard() returns trigger as $$
declare
  v public.permission_club_role_versions;
  r public.permission_roles;
  w public.permissions;
  actor uuid;
  rec record := case when tg_op = 'DELETE' then old else new end;
begin
  select * into v from public.permission_club_role_versions where id = rec.version_id;
  if not found or v.xmin::text::bigint <> public.permission_current_xmin() or v.ended_at is not null then
    raise exception 'permission club version item: the acting user may not write this version' using errcode = '42501';
  end if;
  if not public.permission_club_lock_held(v.club_id, 'exclusive') then
    raise exception 'permissions: the club lock must be taken before the first row lock' using errcode = '55000';
  end if;
  if public.permission_actor_absent() then
    if not exists (select 1 from public.permission_club_role_version_changes c
                    where c.version_id = v.id and c.revision_after = v.revision and c.kind = 'migration'
                      and c.xmin::text::bigint = public.permission_current_xmin()) then
      raise exception 'permission club version item: the acting user may not write this version' using errcode = '42501';
    end if;
    actor := null;
  else
    actor := public.permission_context_actor();
    if not public.permission_version_actor_may(actor, v.club_id, v.system_role_id) then
      raise exception 'permission club version item: the acting user may not write this version' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' and actor is not null and rec.permission_word='import.approve'
     and public.permission_word_honoured('import.approve') and not public.permission_is_platform_admin(actor) then
    raise exception 'permission club version item: Approve is protected' using errcode='42501';
  end if;
  if tg_op = 'DELETE' and actor is not null and rec.permission_word='import.undo'
     and public.permission_word_honoured('import.undo') and not public.permission_is_platform_admin(actor) then
    raise exception 'permission club version item: Undo is protected' using errcode='42501';
  end if;
  if tg_op = 'INSERT' then
    select * into r from public.permission_roles where id = v.system_role_id;
    select * into w from public.permissions where word = new.permission_word;
    if w.platform_only then
      raise exception 'permission club version item: a platform-only permission belongs to no role' using errcode = '23514';
    end if;
    if w.system_role_only and r.basic_key is distinct from 'club_admin' then
      raise exception 'permission club version item: this permission exists only in the Club admin role' using errcode = '23514';
    end if;
    if not public.permission_word_honoured(new.permission_word) then
      raise exception 'permission club version item: no route checks this permission yet' using errcode = '23514';
    end if;
    if (r.assignable_club and not exists (select 1 from public.permission_scope_types s where s.permission_word = new.permission_word and s.scope_type = 'club'))
       or (r.assignable_team and not exists (select 1 from public.permission_scope_types s where s.permission_word = new.permission_word and s.scope_type = 'team')) then
      raise exception 'permission club version item: the permission does not cover the role''s scope types' using errcode = '23514';
    end if;
    if actor is not null and not public.permission_is_platform_admin(actor)
       and (case when new.permission_word='import.approve' then not (public.permission_import_approve_protected_team_role(v.system_role_id) and v.revision=1
           and exists(select from public.permission_role_items base where base.role_id=v.system_role_id and base.permission_word='import.approve'))
            when new.permission_word='import.undo' then not (public.permission_import_undo_protected_team_role(v.system_role_id) and v.revision=1
           and exists(select from public.permission_role_items base where base.role_id=v.system_role_id and base.permission_word='import.undo'))
            else not public.permission_actor_holds_in_club(actor, new.permission_word, v.club_id) end) then
      raise exception 'permission club version item: the acting user does not hold this permission' using errcode = '42501';
    end if;
  end if;
  return rec;
end;
$$ language plpgsql set search_path = pg_catalog, public;

create or replace function public.permission_club_role_versions_complete() returns trigger as $$
declare
  v public.permission_club_role_versions;
  actor uuid;
begin
  select * into v from public.permission_club_role_versions where id = new.id;
  if not exists (select 1 from public.permission_club_role_version_changes c
                  where c.version_id = v.id and c.revision_after = v.revision
                    and c.xmin::text::bigint = public.permission_current_xmin()) then
    raise exception 'permission club version: the change has no change record' using errcode = '23514';
  end if;
  if v.ended_at is null and (select basic_key from public.permission_roles where id = v.system_role_id) = 'club_admin'
     and (not exists (select 1 from public.permission_club_role_version_items i where i.version_id = v.id and i.permission_word = 'staff.assign')
          or not exists (select 1 from public.permission_club_role_version_items i where i.version_id = v.id and i.permission_word = 'roles.manage')) then
    raise exception 'permission club version: the Club admin role must hold this permission' using errcode = '23514';
  end if;
  if not public.permission_actor_absent() then
    actor := public.permission_context_actor();
    if not public.permission_is_platform_admin(actor) then
      if public.permission_import_approve_protected_team_role(v.system_role_id)
        and (tg_op='INSERT' or v.ended_at is not null)
        and exists(select from public.permission_club_role_version_items where version_id=v.id and permission_word='import.approve')
          is distinct from exists(select from public.permission_role_items where role_id=v.system_role_id and permission_word='import.approve') then
        raise exception 'permission club version: Approve is protected' using errcode='42501';
      end if;
      if public.permission_import_undo_protected_team_role(v.system_role_id)
        and (tg_op='INSERT' or v.ended_at is not null)
        and exists(select from public.permission_club_role_version_items where version_id=v.id and permission_word='import.undo')
          is distinct from exists(select from public.permission_role_items where role_id=v.system_role_id and permission_word='import.undo') then
        raise exception 'permission club version: Undo is protected' using errcode='42501';
      end if;
      if exists(select from public.permission_club_role_version_items i
          where i.version_id=v.id and not public.permission_actor_holds_in_club(actor,i.permission_word,v.club_id)
            and not (i.permission_word='import.approve' and public.permission_import_approve_protected_team_role(v.system_role_id))
            and not (i.permission_word='import.undo' and public.permission_import_undo_protected_team_role(v.system_role_id))) then
        raise exception 'permission club version: the acting user does not hold every permission of this version' using errcode='42501';
      end if;
    end if;
  end if;
  return null;
end;
$$ language plpgsql set search_path = pg_catalog, public;

create or replace function public.permission_custom_role_items_guard() returns trigger as $$
declare
  c public.permission_custom_roles;
  r public.permission_roles;
  w public.permissions;
  actor uuid;
  rec record := case when tg_op = 'DELETE' then old else new end;
begin
  select * into c from public.permission_custom_roles where id = rec.custom_role_id;
  if not found or c.xmin::text::bigint <> public.permission_current_xmin() or c.ended_at is not null then
    raise exception 'permission custom role item: the acting user may not write this custom role' using errcode = '42501';
  end if;
  if not public.permission_club_lock_held(c.club_id, 'shared') then
    raise exception 'permissions: the club lock must be taken before the first row lock' using errcode = '55000';
  end if;
  if public.permission_actor_absent() then
    if not exists (select 1 from public.permission_custom_role_changes x
                    where x.custom_role_id = c.id and x.revision_after = c.revision and x.kind = 'migration'
                      and x.xmin::text::bigint = public.permission_current_xmin()) then
      raise exception 'permission custom role item: the acting user may not write this custom role' using errcode = '42501';
    end if;
    actor := null;
  else
    actor := public.permission_context_actor();
    if not public.permission_custom_actor_may(actor, c.club_id, c.base_role_id) then
      raise exception 'permission custom role item: the acting user may not write this custom role' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'DELETE' and actor is not null and rec.permission_word='import.approve'
     and public.permission_word_honoured('import.approve') and not public.permission_is_platform_admin(actor) then
    raise exception 'permission custom role item: Approve is protected' using errcode='42501';
  end if;
  if tg_op = 'DELETE' and actor is not null and rec.permission_word='import.undo'
     and public.permission_word_honoured('import.undo') and not public.permission_is_platform_admin(actor) then
    raise exception 'permission custom role item: Undo is protected' using errcode='42501';
  end if;
  if tg_op = 'INSERT' then
    select * into r from public.permission_roles where id = c.base_role_id;
    select * into w from public.permissions where word = new.permission_word;
    if w.platform_only then
      raise exception 'permission custom role item: a platform-only permission belongs to no role' using errcode = '23514';
    end if;
    if w.system_role_only and r.basic_key is distinct from 'club_admin' then
      raise exception 'permission custom role item: this permission exists only in the Club admin role' using errcode = '23514';
    end if;
    if not public.permission_word_honoured(new.permission_word) then
      raise exception 'permission custom role item: no route checks this permission yet' using errcode = '23514';
    end if;
    if not exists (select 1 from public.permission_scope_types s where s.permission_word = new.permission_word and s.scope_type = c.scope_type) then
      raise exception 'permission custom role item: the permission does not cover the role''s scope types' using errcode = '23514';
    end if;
    if actor is not null and not public.permission_is_platform_admin(actor)
       and (case when new.permission_word='import.approve' then not (public.permission_import_approve_protected_native_custom(c.id) and c.revision=1
           and 'import.approve'=any(public.permission_role_club_items(c.base_role_id,c.club_id)))
            when new.permission_word='import.undo' then not (public.permission_import_undo_protected_native_custom(c.id) and c.revision=1
           and 'import.undo'=any(public.permission_role_club_items(c.base_role_id,c.club_id)))
            else not public.permission_actor_holds_in_club(actor, new.permission_word, c.club_id) end) then
      raise exception 'permission custom role item: the acting user does not hold this permission' using errcode = '42501';
    end if;
  end if;
  return rec;
end;
$$ language plpgsql set search_path = pg_catalog, public;

create or replace function public.permission_custom_roles_complete() returns trigger as $$
declare
  c public.permission_custom_roles;
  actor uuid;
begin
  select * into c from public.permission_custom_roles where id = new.id;
  if not exists (select 1 from public.permission_custom_role_changes x
                  where x.custom_role_id = c.id and x.revision_after = c.revision
                    and x.xmin::text::bigint = public.permission_current_xmin()) then
    raise exception 'permission custom role: the change has no change record' using errcode = '23514';
  end if;
  if c.ended_at is null and (select basic_key from public.permission_roles where id = c.base_role_id) = 'club_admin'
     and (not exists (select 1 from public.permission_custom_role_items i where i.custom_role_id = c.id and i.permission_word = 'staff.assign')
          or not exists (select 1 from public.permission_custom_role_items i where i.custom_role_id = c.id and i.permission_word = 'roles.manage')) then
    raise exception 'permission custom role: the Club admin role must hold this permission' using errcode = '23514';
  end if;
  if not public.permission_actor_absent() then
    actor := public.permission_context_actor();
    if not public.permission_is_platform_admin(actor) then
      if public.permission_import_approve_protected_native_custom(c.id)
        and (tg_op='INSERT' or c.ended_at is not null)
        and exists(select from public.permission_custom_role_items where custom_role_id=c.id and permission_word='import.approve')
          is distinct from ('import.approve'=any(public.permission_role_club_items(c.base_role_id,c.club_id))) then
        raise exception 'permission custom role: Approve is protected' using errcode='42501';
      end if;
      if public.permission_import_undo_protected_native_custom(c.id)
        and (tg_op='INSERT' or c.ended_at is not null)
        and exists(select from public.permission_custom_role_items where custom_role_id=c.id and permission_word='import.undo')
          is distinct from ('import.undo'=any(public.permission_role_club_items(c.base_role_id,c.club_id))) then
        raise exception 'permission custom role: Undo is protected' using errcode='42501';
      end if;
      if c.ended_at is null and exists(select from public.permission_custom_role_items i
          where i.custom_role_id=c.id and not public.permission_actor_holds_in_club(actor,i.permission_word,c.club_id)
            and not (i.permission_word='import.approve' and public.permission_import_approve_protected_native_custom(c.id))
            and not (i.permission_word='import.undo' and public.permission_import_undo_protected_native_custom(c.id))) then
        raise exception 'permission custom role: the acting user does not hold every permission of this custom role' using errcode='42501';
      end if;
    end if;
  end if;
  return null;
end;
$$ language plpgsql set search_path = pg_catalog, public;

-- Native Club Undo policy
set local search_path=pg_catalog;
set local lock_timeout='5s';
do $pin$
begin
 if not exists(select from public.schema_migrations where migration_name='migrations_v2/202701041000_training_load_v133_import_undo_closed.sql' and checksum='3f7ac8883aeeca6c1061da30cd2d244b448b3362dd6e06d775f463086bd8a685')
  or to_regprocedure('training_load.imports_club_policy_undo_stage()') is not null
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)')) is distinct from '4304a8f8c697f665343674f21b556dd7'
  or (select proowner from pg_proc where oid=to_regprocedure('training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)')) is distinct from current_user::regrole::oid
  or public.permission_word_honoured('import.undo') is distinct from false then raise exception 'Undo policy predecessor differs' using errcode='23514';end if;
end
$pin$;
alter table training_load.imports_club_exception_audit add column operation text not null default 'approve' check(operation in ('approve','undo'));
alter table training_load.imports_club_policy_requests add column operation text not null default 'approve' check(operation in ('approve','undo'));
create function training_load.imports_club_policy_undo_stage()
returns table(management_ready boolean,undo_active boolean,contract_version integer)
language sql stable set search_path=pg_catalog as $$ select false,false,1 $$;

create function training_load.imports_club_policy_undo_proof(
  p_actor uuid, p_session_hash text, p_club uuid, p_target uuid, p_holding uuid, p_for_write boolean
) returns table(holding_version text, session_id uuid)
language plpgsql set search_path=pg_catalog as $proof$
begin
  if (select management_ready from training_load.imports_club_policy_undo_stage()) is distinct from true
     or p_actor is null or p_club is null or p_target is null or p_holding is null or p_actor=p_target
     or p_for_write is null or (p_session_hash ~ '^[A-Za-z0-9_-]{43}$') is distinct from true then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  perform public.lock_club_ceiling(array[p_club],case when p_for_write then 'exclusive' else 'shared' end);
  perform 1 from public.users where id in (p_actor,p_target) and is_active order by id for share;
  select h.updated_at::text into holding_version
    from public.user_club_roles h join public.users u on u.id=h.user_id and u.is_active
   where h.id=p_holding and h.user_id=p_target and h.club_id=p_club and h.role='club_admin' and h.is_active
   for share of h;
  if not found or public.lock_permission_actor(p_actor,'club',p_club) is distinct from 'platform_admin' then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  perform 1 from public.clubs where id=p_club and coalesce(is_active,true) for share;
  if not found then raise exception 'Imports Club policy unavailable' using errcode='42501'; end if;
  select s.id into session_id from public.auth_sessions s join public.users u on u.id=s.user_id and u.is_active
    where s.user_id=p_actor and s.token_hash=p_session_hash and s.expires_at>clock_timestamp() for share of s;
  if not found then raise exception 'Imports Club policy unavailable' using errcode='42501'; end if;
  return next;
end
$proof$;

create function training_load.imports_club_policy_undo_projection(p_club uuid,p_holding uuid,p_version text)
returns jsonb language sql set search_path=pg_catalog as $$
 select training_load.imports_club_policy_projection(p_club,p_holding,p_version)
   || jsonb_build_object('undoAllowed',not coalesce(policy.undo_denied,false))
 from (select true) base left join training_load.imports_club_exception policy on policy.holding_id=p_holding
$$;

create function training_load.imports_club_policy_undo_read(
  p_actor uuid,p_session_hash text,p_club uuid,p_target uuid,p_holding uuid,p_for_write boolean default false
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $read$
declare scoped record; projection jsonb;
begin
  select * into strict scoped from training_load.imports_club_policy_undo_proof(p_actor,p_session_hash,p_club,p_target,p_holding,p_for_write);
  projection := training_load.imports_club_policy_undo_projection(p_club,p_holding,scoped.holding_version);
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  return projection;
end
$read$;

create function training_load.imports_club_policy_undo_change(
  p_actor uuid,p_session_hash text,p_club uuid,p_target uuid,p_holding uuid,p_request_key uuid,p_request_hash text,
  p_expected_holding_version text,p_expected_revision integer,p_allowed boolean,p_reason text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $change$
declare scoped record;
        prior training_load.imports_club_policy_requests%rowtype;
        policy training_load.imports_club_exception%rowtype;
        before_allowed boolean; next_revision integer; projection jsonb;
begin
  if (select management_ready from training_load.imports_club_policy_undo_stage()) is distinct from true then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  if p_actor is not null and p_request_key is not null then
    perform pg_advisory_xact_lock(hashtextextended('imports_club_policy:'||p_actor::text||':'||p_request_key::text,0));
  end if;
  select * into strict scoped from training_load.imports_club_policy_undo_proof(p_actor,p_session_hash,p_club,p_target,p_holding,true);
  if p_request_key is null or (p_request_hash ~ '^[0-9a-f]{64}$') is distinct from true
     or coalesce(p_expected_revision,-1)<0 or p_allowed is null
     or char_length(coalesce(btrim(p_reason),'')) not between 1 and 1000
     or p_expected_holding_version is null or char_length(p_expected_holding_version) not between 1 and 100 then
    raise exception 'Imports Club policy invalid request' using errcode='22023';
  end if;
  select * into prior from training_load.imports_club_policy_requests
    where actor_id=p_actor and request_key=p_request_key;
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  if prior.actor_id is not null and (prior.operation<>'undo' or prior.holding_id<>p_holding or prior.request_hash<>p_request_hash) then
    raise exception 'imports_club_policy:request_key_reused' using errcode='22000';
  end if;
  if scoped.holding_version is distinct from p_expected_holding_version then
    raise exception 'imports_club_policy:stale_holding' using errcode='22000';
  end if;
  if prior.actor_id is not null then return prior.result||jsonb_build_object('replayed',true); end if;
  select * into policy from training_load.imports_club_exception where holding_id=p_holding;
  if coalesce(policy.revision,0) is distinct from p_expected_revision then
    raise exception 'Imports Club policy revision changed' using errcode='40001';
  end if;
  before_allowed := not coalesce(policy.undo_denied,false);
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  if before_allowed is distinct from p_allowed then
    next_revision := p_expected_revision+1;
    insert into training_load.imports_club_exception(holding_id,revision,undo_denied,approve_denied)
      values(p_holding,next_revision,not p_allowed,coalesce(policy.approve_denied,false))
      on conflict(holding_id) do update set revision=excluded.revision,undo_denied=excluded.undo_denied;
    insert into training_load.imports_club_exception_audit(holding_id,revision,platform_actor_id,previous_allowed,allowed,reason,operation)
      values(p_holding,next_revision,p_actor,before_allowed,p_allowed,btrim(p_reason),'undo');
  end if;
  projection := training_load.imports_club_policy_undo_projection(p_club,p_holding,scoped.holding_version);
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  insert into training_load.imports_club_policy_requests(actor_id,request_key,request_hash,holding_id,result,operation)
    values(p_actor,p_request_key,p_request_hash,p_holding,projection,'undo');
  return projection||jsonb_build_object('replayed',false);
end
$change$;

create function training_load.imports_club_policy_undo_receipt(
  p_actor uuid,p_session_hash text,p_club uuid,p_target uuid,p_holding uuid,p_request_key uuid,p_request_hash text,
  p_expected_holding_version text
) returns jsonb language plpgsql security definer set search_path=pg_catalog set timezone='UTC' as $receipt$
declare scoped record; projection jsonb;
begin
  select * into strict scoped from training_load.imports_club_policy_undo_proof(p_actor,p_session_hash,p_club,p_target,p_holding,false);
  if scoped.holding_version is distinct from p_expected_holding_version then
    raise exception 'Imports Club policy unavailable' using errcode='42501';
  end if;
  select result into projection from training_load.imports_club_policy_requests
    where actor_id=p_actor and request_key=p_request_key and request_hash=p_request_hash and holding_id=p_holding and operation='undo';
  perform training_load.imports_club_policy_live_session(scoped.session_id);
  return projection;
end
$receipt$;

create function training_load.imports_club_undo_allowed(p_actor uuid,p_club uuid,p_team uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
 if not exists(select from training_load.imports_club_policy_undo_stage() where undo_active and contract_version=1)
   or public.permission_word_honoured('import.undo') is distinct from true then return false;end if;
 if public.permission_club_lock_held(p_club,'shared') is distinct from true then raise exception 'Undo Club ceiling must be locked' using errcode='55000';end if;
 return not public.permission_club_module_closed(p_club,'imports') and exists(
  select from public.user_club_roles h join public.users u on u.id=h.user_id and u.is_active
   join public.clubs c on c.id=h.club_id and coalesce(c.is_active,true)
   join public.teams t on t.club_id=c.id and t.id=p_team and coalesce(t.is_active,true)
   left join training_load.imports_club_exception policy on policy.holding_id=h.id
  where h.user_id=p_actor and h.club_id=p_club and h.role='club_admin' and h.is_active and not coalesce(policy.undo_denied,false)
 );
end
$$;

create or replace function training_load.import_undo_scope_authority(
  p_actor uuid,p_team uuid,p_club uuid,p_scope text,p_scope_id uuid,p_session_hash text
) returns text language plpgsql set search_path=pg_catalog as $$
declare
  basis text;
  mode text;
begin
  if not exists (select from training_load.import_undo_scope_phase() where contract_version=1 and active)
    or not exists(select from training_load.imports_club_policy_undo_stage() where undo_active and contract_version=1)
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
    if found and training_load.imports_club_undo_allowed(p_actor,p_club,p_team) then basis:='club_admin'; end if;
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

create function training_load.imports_club_policy_undo_status(
 p_actor uuid,p_session_hash text,p_club uuid,p_team uuid,p_scope text,p_scope_id uuid
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare denied constant jsonb:='{"canUndo":false,"hasRight":false,"basis":null}'::jsonb; basis text; sid uuid;
begin
 if p_actor is null or p_club is null or p_team is null or (p_session_hash ~ '^[A-Za-z0-9_-]{43}$') is distinct from true
  or ((p_scope='platform' and p_scope_id is null) or (p_scope='club' and p_scope_id=p_club) or (p_scope='team' and p_scope_id=p_team)) is distinct from true then return denied;end if;
 perform public.lock_club_ceiling(array[p_club],'shared');
 if not exists(select from public.teams t join public.clubs c on c.id=t.club_id and coalesce(c.is_active,true) where t.id=p_team and t.club_id=p_club and coalesce(t.is_active,true)) then return denied;end if;
 basis:=public.lock_permission_actor(p_actor,case when p_scope='team' then 'team' else 'club' end,case when p_scope='team' then p_team else p_club end);
 perform 1 from public.user_workspace_preferences w where w.user_id=p_actor and w.workspace_type=p_scope and w.scope_id is not distinct from p_scope_id for share;
 if not found then return denied;end if;
 select a.id into sid from public.auth_sessions a join public.users u on u.id=a.user_id and u.is_active where a.user_id=p_actor and a.token_hash=p_session_hash and a.expires_at>clock_timestamp() for share of a;
 if not found then return denied;end if;
 if basis is distinct from 'platform_admin' then
  if p_scope='platform' then return denied;end if;
  begin basis:=training_load.import_undo_scope_authority(p_actor,p_team,p_club,p_scope,p_scope_id,p_session_hash);
  exception when insufficient_privilege then return denied;end;
 end if;
 if not exists(select from public.auth_sessions a where a.id=sid and a.expires_at>clock_timestamp()) then return denied;end if;
 return jsonb_build_object('canUndo',basis is not null,'hasRight',basis is not null,'basis',basis);
end
$$;

do $acl$
declare proc record; recipient text;
begin
 for proc in select p.oid,p.proowner,p.oid::regprocedure::text as signature from pg_proc p where p.pronamespace='training_load'::regnamespace
  and (starts_with(p.proname,'imports_club_policy_undo_') or p.proname='imports_club_undo_allowed') loop
  for recipient in select distinct quote_ident(r.rolname) from pg_proc p cross join lateral aclexplode(p.proacl) a join pg_roles r on r.oid=a.grantee where p.oid=proc.oid and a.grantee<>p.proowner
    union all select 'PUBLIC' loop
   execute format('revoke all on function %s from %s',proc.signature,recipient);
  end loop;
  if exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=proc.oid and a.grantee<>p.proowner) then raise exception 'Undo policy effective grants differ' using errcode='23514';end if;
 end loop;
end
$acl$;
