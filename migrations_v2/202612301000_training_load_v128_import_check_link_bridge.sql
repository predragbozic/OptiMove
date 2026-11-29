-- Stage Imports Check and Link for historically eligible native Club-admin and Team-coach layers for local writers.
set local lock_timeout='5s';
select pg_advisory_xact_lock(hashtextextended('import-check-link-bridge',0));
do $standing$
begin
  if exists (
    select from (values
      ('public.lock_club_ceiling(uuid[],text)','ee43ae057289f628c199efabf1160d27'),
      ('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)','50d042ff81721bf983da67521ee8f8bb'),
      ('public.user_has_permission(uuid,text,text,uuid)','6f3ae322a169fe73fb1dcb336e1b768d')
    ) expected(signature,body_md5)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where md5(p.prosrc) is distinct from expected.body_md5
  ) then raise exception 'Imports Check and Link standing functions changed'; end if;
end $standing$;
select public.lock_club_ceiling(array(select id from public.clubs order by id),'exclusive');
lock table public.permission_roles, public.permission_role_items, public.permission_role_changes,
  public.permission_club_role_versions, public.permission_club_role_version_items, public.permission_club_role_version_changes,
  public.permission_custom_roles, public.permission_custom_role_items, public.permission_custom_role_changes in share row exclusive mode;

do $$ begin
  if not exists (select 1 from public.schema_migrations where migration_name='migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql' and checksum='68c4e3df45fcef5a913431525491b0c34f31cb4a199448a547c3617ec5dd3367') or exists (select 1 from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name > 'migrations_v2/202612291000_training_load_v127_sources_raw_team_participants.sql') then
    raise exception 'Imports bridge expects the exact registry predecessor';
  end if;
  if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.permission_word_honoured(text)')) is distinct from '31bede557dcc8efa2f27c04764083cc3' then
    raise exception 'Imports bridge expects the approved permission evaluator';
  end if;
  if to_regclass('plans.program_manage_v109_use') is null
     or to_regclass('plans.program_assign_publish_v110_use') is null
     or to_regclass('tests.schedule_manage_bridge_use') is null
     or to_regclass('training_load.variable_rename_archive_v112_use') is null
     or to_regclass('training_load.variables_manage_v113_use') is null
     or to_regclass('training_load.mappings_manage_bridge_use') is null then
    raise exception 'Imports bridge expects the existing Programs, Tests, Variables and Mappings staging evidence';
  end if;
  if (select count(*) from public.permission_roles r where owner_scope='system' and basic_key in ('club_admin','team_coach') and archived_at is null) <> 2
     or (exists (select 1 from public.permission_role_items where permission_word in ('import.check','import.link'))
    or exists (select 1 from public.permission_club_role_version_items where permission_word in ('import.check','import.link'))
    or exists (select 1 from public.permission_custom_role_items where permission_word in ('import.check','import.link'))) then
    raise exception 'Imports bridge found an unexpected Imports Check and Link staging or built-in role set';
  end if;
end $$;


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
                      'variables.view', 'calendar.events.manage', 'calendar.settings.manage', 'load.schedule.manage', 'load.roster.decide', 'load.estimates.manage', 'load.activities.manage', 'dashboards.manage', 'programs.rpe_settings', 'exercises.add', 'exercises.remove', 'programs.edit', 'programs.assign', 'programs.publish', 'tests.schedule.manage', 'variables.rename_archive', 'variables.manage', 'mappings.manage', 'sources.connect', 'import.check', 'import.link', 'messages.send')
  $function$
;

create table training_load.import_check_link_bridge_use (
  singleton boolean primary key default true check (singleton),
  first_checked_write_at timestamptz
);
insert into training_load.import_check_link_bridge_use (singleton) values (true);
alter table training_load.import_check_link_bridge_use enable row level security;
revoke all on training_load.import_check_link_bridge_use from public;

create function training_load.keep_import_check_link_bridge_use() returns trigger
language plpgsql set search_path=pg_catalog,training_load as $import_check_link_use_guard$
begin
  if tg_op = 'UPDATE' then
    if old.singleton and new.singleton
       and old.first_checked_write_at is null and new.first_checked_write_at is not null then
      return new;
    end if;
  end if;
  raise exception 'Imports Check and Link first-use evidence is immutable';
end
$import_check_link_use_guard$;
revoke all on function training_load.keep_import_check_link_bridge_use() from public;
create trigger import_check_link_keep_use
before update or delete on training_load.import_check_link_bridge_use
for each row execute function training_load.keep_import_check_link_bridge_use();
create trigger import_check_link_keep_use_truncate
before truncate on training_load.import_check_link_bridge_use
for each statement execute function training_load.keep_import_check_link_bridge_use();

create table training_load.import_check_link_seed (
  layer text not null check (layer in ('role','version','custom')),
  id uuid not null,
  revision_before integer not null,
  based_before integer,
  answered_before integer,
  updated_before timestamptz,
  words text[] not null,
  check (words = array['import.check','import.link']),
  primary key (layer,id)
);
alter table training_load.import_check_link_seed enable row level security;
revoke all on training_load.import_check_link_seed from public;



insert into training_load.import_check_link_seed (layer,id,revision_before,updated_before,words)
select 'role',id,revision,updated_at,array['import.check','import.link']
from public.permission_roles r where owner_scope='system' and basic_key in ('club_admin','team_coach') and archived_at is null;

insert into training_load.import_check_link_seed (layer,id,revision_before,based_before,answered_before,words)
select 'version',v.id,v.revision,v.based_on_revision,v.answered_revision,s.words
from public.permission_club_role_versions v
join training_load.import_check_link_seed s on s.layer='role' and s.id=v.system_role_id
join public.clubs club on club.id=v.club_id and coalesce(club.is_active,true)
where v.ended_at is null;

insert into training_load.import_check_link_seed (layer,id,revision_before,words)
select 'custom',c.id,c.revision,s.words
from public.permission_custom_roles c
join training_load.import_check_link_seed s on s.layer='role' and s.id=c.base_role_id
join public.clubs club on club.id=c.club_id and coalesce(club.is_active,true)
where c.ended_at is null
  and (c.scope_type='club' or exists (
    select from public.teams t where t.id=c.scope_id and t.club_id=c.club_id and coalesce(t.is_active,true)
  ))
  and exists (
    select 1 from public.permission_user_holdings(c.user_id) h
    where h.custom_role_id=c.id and h.assignment_id is null and h.scope_type=c.scope_type and h.scope_id=c.scope_id
  );

update public.permission_roles r set revision=r.revision+1,updated_at=now()
from training_load.import_check_link_seed s where s.layer='role' and s.id=r.id;
insert into public.permission_role_changes (role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql',words
from training_load.import_check_link_seed where layer='role';
insert into public.permission_role_items (role_id,permission_word)
select id,unnest(words) from training_load.import_check_link_seed where layer='role';

update public.permission_club_role_versions v set revision=v.revision+1,
  based_on_revision=case when s.based_before=r.revision-1 then r.revision else s.based_before end,
  answered_revision=case when s.answered_before=r.revision-1 then r.revision else s.answered_before end
from training_load.import_check_link_seed s,public.permission_roles r
where s.layer='version' and s.id=v.id and r.id=v.system_role_id;
insert into public.permission_club_role_version_changes (version_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql',words
from training_load.import_check_link_seed where layer='version';
insert into public.permission_club_role_version_items (version_id,permission_word)
select id,unnest(words) from training_load.import_check_link_seed where layer='version';

update public.permission_custom_roles c set revision=c.revision+1
from training_load.import_check_link_seed s where s.layer='custom' and s.id=c.id;
insert into public.permission_custom_role_changes (custom_role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql',words
from training_load.import_check_link_seed where layer='custom';
insert into public.permission_custom_role_items (custom_role_id,permission_word)
select id,unnest(words) from training_load.import_check_link_seed where layer='custom';

do $$
declare api_role text;
begin
  for api_role in
    select rolname from pg_roles where rolname in ('anon','authenticated','service_role')
    union select r.rolname from pg_class c cross join lateral aclexplode(c.relacl) a join pg_roles r on r.oid=a.grantee
      where c.oid in ('training_load.import_check_link_seed'::regclass,'training_load.import_check_link_bridge_use'::regclass) and a.grantee<>c.relowner
    union select r.rolname from pg_proc p cross join lateral aclexplode(p.proacl) a join pg_roles r on r.oid=a.grantee
      where p.oid=to_regprocedure('training_load.keep_import_check_link_bridge_use()') and a.grantee<>p.proowner
  loop
    if exists(select 1 from pg_roles where rolname=api_role) then
      execute format('revoke all on training_load.import_check_link_bridge_use, training_load.import_check_link_seed from %I',api_role);
      execute format('revoke all on function training_load.keep_import_check_link_bridge_use() from %I',api_role);
    end if;
  end loop;
end $$;
do $privacy$
begin
  if exists (
    select from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid in ('training_load.import_check_link_seed'::regclass,'training_load.import_check_link_bridge_use'::regclass)
      and a.grantee<>c.relowner
  ) or exists (
    select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid=to_regprocedure('training_load.keep_import_check_link_bridge_use()') and a.grantee<>p.proowner
  ) or exists (
    select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and
      (has_table_privilege(r.oid,'training_load.import_check_link_seed','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or has_table_privilege(r.oid,'training_load.import_check_link_bridge_use','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       or has_function_privilege(r.oid,'training_load.keep_import_check_link_bridge_use()','EXECUTE'))
  ) then raise exception 'Imports Check and Link private ACLs changed'; end if;
end $privacy$;
