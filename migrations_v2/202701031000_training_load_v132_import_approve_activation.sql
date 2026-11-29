-- Activate Imports Approve using the independently reviewed v131 acceptance record.
set local search_path=pg_catalog,public;
set local lock_timeout='3s';
set local statement_timeout='45s';

select public.lock_club_ceiling(array(select id from public.clubs order by id),'exclusive');
lock table public.permission_roles, public.permission_role_items, public.permission_role_changes,
  public.permission_club_role_versions, public.permission_club_role_version_items, public.permission_club_role_version_changes,
  public.permission_custom_roles, public.permission_custom_role_items, public.permission_custom_role_changes
  in share row exclusive mode nowait;
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices
  in share row exclusive mode nowait;
lock table training_load.imports_approve_phase_v131, training_load.imports_approve_phase_requests_v131
  in share row exclusive mode nowait;

do $activate_preflight$
begin
  if not exists(select from public.schema_migrations where
    migration_name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql'
    and checksum='8fef1bb3d7949ce86011e705e652576f10604ebc1d4fe253853147fc072fa175')
    or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name>'migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql')
    or exists(select from (values
      ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','5258cff795b00ad275e2c1bb84d2623e'),
      ('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','6fae1b315241e3c3069ed684ee6a05ce'),
      ('training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)','f1d16d3bb874b2e815bfe955f653b892'),
      ('training_load.imports_club_policy_stage()','732f199189637d23c32990e4192a23a9'),
      ('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)','d0aed80b373eccd487bd22637b3e667a'),
      ('training_load.lock_imports_approve_write_phase_v131()','c0a84372d95aade4dc08ff6e30ce4a4a'),
      ('public.permission_word_honoured(text)','439322da5e9d1c759f59cfbe90074fc6')
    ) pinned(signature,body) left join pg_proc fn on fn.oid=to_regprocedure(pinned.signature)
      where md5(fn.prosrc) is distinct from pinned.body or fn.proowner is distinct from current_user::regrole::oid)
    or (select count(*)=1 and bool_and(singleton and revision=0 and not active and not legacy_retired)
        from training_load.imports_approve_phase_v131) is distinct from true
    or exists(select from training_load.imports_approve_phase_requests_v131)
    or exists(select from training_load.import_approve_scope_use where first_scoped_write_at is not null)
    or (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
       from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_import_approvals'::regclass) is distinct from 'c964a4de951693536ba8310f21b4c4e8'
    or (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
       from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_track_choices'::regclass) is distinct from '0e6f1cce5dd899d5a0e54d3051cf7409'
    or (not exists(select from (values
  ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5',null::text[]),
  ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff',null::text[]),
  ('training_load.import_approve_scope_track_inserted()','58bd0be2e3e5216f686addbc880c3fb8',array['search_path=pg_catalog']),
  ('training_load.guard_imports_approve_phase_v131()','474677aacd13c4695e1e86a473182284',array['search_path=pg_catalog'])
) pinned(signature,body,config) left join pg_proc f on f.oid=to_regprocedure(pinned.signature)
  where md5(f.prosrc) is distinct from pinned.body or f.proowner is distinct from current_user::regrole::oid
  or f.proconfig is distinct from pinned.config or f.prosecdef is distinct from false or f.provolatile is distinct from 'v')
and (select count(*)=4 and bool_and(t.tgenabled='O' and t.tgfoid=to_regprocedure('training_load.guard_imports_approve_phase_v131()')
  and (t.tgrelid,t.tgname,t.tgtype) in (
    ('training_load.imports_approve_phase_v131'::regclass,'imports_approve_phase_guard',27),
    ('training_load.imports_approve_phase_v131'::regclass,'imports_approve_phase_guard_truncate',34),
    ('training_load.imports_approve_phase_requests_v131'::regclass,'imports_approve_phase_requests_guard',27),
    ('training_load.imports_approve_phase_requests_v131'::regclass,'imports_approve_phase_requests_guard_truncate',34)))
  from pg_trigger t where not t.tgisinternal and t.tgrelid in (
     'training_load.imports_approve_phase_v131'::regclass,'training_load.imports_approve_phase_requests_v131'::regclass))) is distinct from true
    or not exists(select from pg_proc p where p.oid=to_regprocedure('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)')
       and p.prosecdef and p.provolatile='v' and p.proconfig=array['search_path=pg_catalog']
       and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner))
    or (select count(*)=2 and bool_and(relrowsecurity and relowner=current_user::regrole::oid)
       from pg_class c where c.oid in
       ('training_load.imports_approve_phase_v131'::regclass,'training_load.imports_approve_phase_requests_v131'::regclass)) is distinct from true
    or exists(select from pg_class c cross join lateral aclexplode(c.relacl) a
       where c.oid in ('training_load.imports_approve_phase_v131'::regclass,'training_load.imports_approve_phase_requests_v131'::regclass)
         and a.grantee<>c.relowner)
    or public.permission_word_honoured('import.approve') is distinct from false
    or public.permission_word_honoured('import.undo') is distinct from false
    or (select count(*) from public.permission_roles
        where owner_scope='system' and basic_key='team_coach' and archived_at is null)<>1
    or exists(select from public.permission_role_items where permission_word='import.approve')
    or exists(select from public.permission_club_role_version_items where permission_word='import.approve')
    or exists(select from public.permission_custom_role_items where permission_word='import.approve')
  then raise exception 'Imports Approve activation prerequisites changed' using errcode='23514'; end if;
end
$activate_preflight$;

do $retention_prerequisites$
begin
  if exists(select from (values
    ('public.permission_club_role_version_items_guard()','bec037f372b4afb9334cd56f31916aa7'),
    ('public.permission_club_role_versions_complete()','b9c58f7a95deb48d89e1626700fe7e08'),
    ('public.permission_custom_role_items_guard()','1b2833cefe8e83ece62f039d8e122e49'),
    ('public.permission_custom_roles_complete()','d3f4777620765d2ea9270bddf82b6893')
  ) expected(signature,body) left join pg_proc f on f.oid=to_regprocedure(expected.signature)
    where md5(f.prosrc) is distinct from expected.body
       or f.proowner is distinct from current_user::regrole::oid
       or f.proconfig is distinct from array['search_path=pg_catalog, public']
       or f.prosecdef is distinct from false or f.provolatile is distinct from 'v')
  then raise exception 'Imports Approve role retention prerequisites changed' using errcode='23514'; end if;
  if not (not exists(select from (values
  ('public.permission_club_role_version_items',4,'4cd4e5f14d89fa25a8ebfc3931e84794'),
  ('public.permission_club_role_versions',5,'d65c278aae0a9c1c4dacfa6d8855ee50'),
  ('public.permission_custom_role_items',3,'57fbd470aebcf5dd807762eec841674a'),
  ('public.permission_custom_roles',4,'7c0f3c325ba59d01d34d7fe354d9682d')
) expected(relation,count,hash)
cross join lateral (select count(*) count,
  md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgname)) hash,
  bool_and(g.tgenabled='O') enabled
 from pg_trigger g where not g.tgisinternal and g.tgrelid=to_regclass(expected.relation)) actual
where actual.count<>expected.count or actual.hash is distinct from expected.hash or actual.enabled is distinct from true)) then
    raise exception 'Imports Approve role trigger catalog changed' using errcode='23514';
  end if;
end
$retention_prerequisites$;

-- Retain an inherited Team Approve item during unrelated authorized role edits.
create function public.permission_import_approve_protected_team_role(p_role uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $role$
  select public.permission_word_honoured('import.approve') and exists(
    select from public.permission_roles r where r.id=p_role and r.owner_scope='system' and r.basic_key='team_coach'
      and r.archived_at is null and r.assignable_team and not r.assignable_club)
$role$;
create function public.permission_import_approve_protected_native_custom(p_custom uuid) returns boolean
language sql stable set search_path=pg_catalog,public as $custom$
  select exists(select from public.permission_custom_roles c
    join public.teams t on t.id=c.scope_id and t.club_id=c.club_id
    join public.user_team_roles h on h.id=c.holding_row_id and h.updated_at=c.holding_row_version
      and h.team_id=t.id and h.user_id=c.user_id and h.role='team_coach' and h.is_active
    where c.id=p_custom and c.scope_type='team' and c.holding_assignment_id is null
      and c.holding_row_table='user_team_roles'
      and public.permission_import_approve_protected_team_role(c.base_role_id))
$custom$;
revoke all on function public.permission_import_approve_protected_team_role(uuid),
  public.permission_import_approve_protected_native_custom(uuid) from public;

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
      if exists(select from public.permission_club_role_version_items i
          where i.version_id=v.id and not public.permission_actor_holds_in_club(actor,i.permission_word,v.club_id)
            and not (i.permission_word='import.approve' and public.permission_import_approve_protected_team_role(v.system_role_id))) then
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
      if c.ended_at is null and exists(select from public.permission_custom_role_items i
          where i.custom_role_id=c.id and not public.permission_actor_holds_in_club(actor,i.permission_word,c.club_id)
            and not (i.permission_word='import.approve' and public.permission_import_approve_protected_native_custom(c.id))) then
        raise exception 'permission custom role: the acting user does not hold every permission of this custom role' using errcode='42501';
      end if;
    end if;
  end if;
  return null;
end;
$$ language plpgsql set search_path = pg_catalog, public;

do $retention_acl$
declare grantee name;
begin
  for grantee in select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    union select r.rolname from pg_proc p cross join lateral aclexplode(p.proacl) acl
      join pg_roles r on r.oid=acl.grantee
      where p.oid in ('public.permission_import_approve_protected_team_role(uuid)'::regprocedure,
        'public.permission_import_approve_protected_native_custom(uuid)'::regprocedure) and r.oid<>p.proowner
  loop
    execute format('revoke all on function public.permission_import_approve_protected_team_role(uuid), public.permission_import_approve_protected_native_custom(uuid) from %I',grantee);
  end loop;
end
$retention_acl$;

CREATE OR REPLACE FUNCTION public.permission_word_honoured(p_word text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
    select p_word in ('org.view', 'org.teams.manage', 'org.club.edit', 'athletes.manage', 'athletes.remove',
                      'staff.assign', 'roles.manage',
                      'athletes.view', 'programs.view', 'exercises.use', 'presets.use', 'calendar.view',
                      'load.view.team', 'load.view.athlete', 'dashboards.view', 'tests.view', 'tests.results.view',
                      'variables.view', 'calendar.events.manage', 'calendar.settings.manage', 'load.schedule.manage', 'load.roster.decide', 'load.estimates.manage', 'load.activities.manage', 'dashboards.manage', 'programs.rpe_settings', 'exercises.add', 'exercises.remove', 'programs.edit', 'programs.assign', 'programs.publish', 'tests.schedule.manage', 'variables.rename_archive', 'variables.manage', 'mappings.manage', 'sources.connect', 'import.check', 'import.link', 'messages.send', 'import.approve')
  $function$
;

create table training_load.import_approve_v132_seed (
  layer text not null check (layer in ('role','version','custom')),
  id uuid not null,
  revision_before integer not null,
  based_before integer,
  answered_before integer,
  updated_before timestamptz,
  words text[] not null,
  check (words = array['import.approve']),
  primary key (layer,id)
);
alter table training_load.import_approve_v132_seed enable row level security;
revoke all on training_load.import_approve_v132_seed from public;



insert into training_load.import_approve_v132_seed (layer,id,revision_before,updated_before,words)
select 'role',id,revision,updated_at,array['import.approve']
from public.permission_roles r where owner_scope='system' and basic_key='team_coach' and archived_at is null;

insert into training_load.import_approve_v132_seed (layer,id,revision_before,based_before,answered_before,words)
select 'version',v.id,v.revision,v.based_on_revision,v.answered_revision,s.words
from public.permission_club_role_versions v
join training_load.import_approve_v132_seed s on s.layer='role' and s.id=v.system_role_id
join public.clubs club on club.id=v.club_id
where v.ended_at is null;

insert into training_load.import_approve_v132_seed (layer,id,revision_before,words)
select 'custom',c.id,c.revision,s.words
from public.permission_custom_roles c
join training_load.import_approve_v132_seed s on s.layer='role' and s.id=c.base_role_id
join public.teams team on team.id=c.scope_id and team.club_id=c.club_id and coalesce(team.is_active,true)
where c.ended_at is null and c.scope_type='team' and c.holding_assignment_id is null
  and c.holding_row_table='user_team_roles'
  and exists (select from public.user_team_roles holding
    where holding.id=c.holding_row_id and holding.updated_at=c.holding_row_version
      and holding.user_id=c.user_id and holding.team_id=team.id
      and holding.role='team_coach' and holding.is_active)
  and exists (select from public.permission_user_holdings(c.user_id) native
    where native.assignment_id is null and native.custom_role_id=c.id
      and native.role_id=c.base_role_id and native.scope_type='team'
      and native.scope_id=team.id and native.club_id=c.club_id);

update public.permission_roles r set revision=r.revision+1,updated_at=now()
from training_load.import_approve_v132_seed s where s.layer='role' and s.id=r.id;
insert into public.permission_role_changes (role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202701031000_training_load_v132_import_approve_activation.sql',words
from training_load.import_approve_v132_seed where layer='role';
insert into public.permission_role_items (role_id,permission_word)
select id,unnest(words) from training_load.import_approve_v132_seed where layer='role';

update public.permission_club_role_versions v set revision=v.revision+1,
  based_on_revision=case when s.based_before=r.revision-1 then r.revision else s.based_before end,
  answered_revision=case when s.answered_before=r.revision-1 then r.revision else s.answered_before end
from training_load.import_approve_v132_seed s,public.permission_roles r
where s.layer='version' and s.id=v.id and r.id=v.system_role_id;
insert into public.permission_club_role_version_changes (version_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202701031000_training_load_v132_import_approve_activation.sql',words
from training_load.import_approve_v132_seed where layer='version';
insert into public.permission_club_role_version_items (version_id,permission_word)
select id,unnest(words) from training_load.import_approve_v132_seed where layer='version';

update public.permission_custom_roles c set revision=c.revision+1
from training_load.import_approve_v132_seed s where s.layer='custom' and s.id=c.id;
insert into public.permission_custom_role_changes (custom_role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202701031000_training_load_v132_import_approve_activation.sql',words
from training_load.import_approve_v132_seed where layer='custom';
insert into public.permission_custom_role_items (custom_role_id,permission_word)
select id,unnest(words) from training_load.import_approve_v132_seed where layer='custom';

do $seed_privacy$
declare recipient name;
begin
  for recipient in
    select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    union
    select r.rolname from pg_class c cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid=a.grantee
      where c.oid='training_load.import_approve_v132_seed'::regclass and r.oid<>c.relowner
  loop
    execute format('revoke all on training_load.import_approve_v132_seed from %I',recipient);
  end loop;
  if exists(select from pg_class c cross join lateral aclexplode(c.relacl) a
      where c.oid='training_load.import_approve_v132_seed'::regclass and a.grantee<>c.relowner)
  then raise exception 'Imports Approve activation seed is not private' using errcode='23514'; end if;
end
$seed_privacy$;
do $commit_phase$
declare
  -- Both markers must be bound to the reviewed live v131 before activation.
  prior_build constant text := '3311a3715cc6614566e7955558494fe0b6d1c0bb';
  acceptance_digest constant text := 'd240433f202721bd8fc363c1d511cf2d166279f5fa35bd0e64d400526bb5514a';
begin
  if prior_build !~ '^[0-9a-f]{40}$' or acceptance_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'Imports Approve activation commit lacks acceptance evidence' using errcode='23514';
  end if;
  update training_load.imports_approve_phase_v131
    set revision=1,active=true,legacy_retired=true
    where singleton and revision=0 and not active and not legacy_retired;
  if not found then raise exception 'Imports Approve phase changed' using errcode='40001'; end if;
  insert into training_load.imports_approve_phase_requests_v131
    (request_id,operator_login,predecessor_build,deployment_evidence,expected_revision,active,revision)
    values('005b48fb-68a7-4722-a0aa-7c1b9f641132',session_user,prior_build,acceptance_digest,0,true,1);
end
$commit_phase$;
