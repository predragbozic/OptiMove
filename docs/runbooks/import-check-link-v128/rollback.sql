-- Only before bridge use and exposure. Drain the bridge and older writers first.
begin;
set local lock_timeout='5s';
do $$ begin
  if not pg_try_advisory_xact_lock(822026) then
    raise exception 'Imports bridge rollback refused: the migrator is running';
  end if;
end $$;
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
lock table training_load.import_check_link_bridge_use, public.permission_roles, public.permission_role_items, public.permission_role_changes,
  public.permission_club_role_versions, public.permission_club_role_version_items, public.permission_club_role_version_changes,
  public.permission_custom_roles, public.permission_custom_role_items, public.permission_custom_role_changes in share row exclusive mode;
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
do $$
declare v_applied timestamptz;
begin
  select applied_at into v_applied from public.schema_migrations where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql' and checksum='b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6';
  if v_applied is null or exists (select 1 from public.schema_migrations where migration_name<>'migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql' and migration_name ~ '^migrations_v2/[0-9]{12}_' and (applied_at>=v_applied or migration_name>'migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql')) then
    raise exception 'Imports bridge rollback refused: Imports bridge is missing, its checksum changed, or a later migration is recorded';
  end if;
  if (select count(*)=1 and bool_and(first_checked_write_at is null) from training_load.import_check_link_bridge_use) is distinct from true then
    raise exception 'Imports bridge rollback refuses checked Imports Check and Link writer use';
  end if;
  if ((select count(*)=2 from pg_trigger t
        where t.tgrelid='training_load.import_check_link_bridge_use'::regclass
          and t.tgname in ('import_check_link_keep_use','import_check_link_keep_use_truncate')
          and t.tgenabled='O'
          and t.tgfoid=to_regprocedure('training_load.keep_import_check_link_bridge_use()'))
       and (select md5(prosrc) from pg_proc
         where oid=to_regprocedure('training_load.keep_import_check_link_bridge_use()'))='4198c9ce164bbd1bb720304bc1cd9307') is distinct from true then
    raise exception 'Imports bridge rollback refused: first-use evidence guard changed';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.permission_word_honoured(text)')) is distinct from '439322da5e9d1c759f59cfbe90074fc6' then
    raise exception 'Imports bridge rollback refused: the permission body changed';
  end if;
  if exists (select 1 from (values
    ('public.permission_role_items','permission_role_items_guard'),
    ('public.permission_roles','permission_roles_guard'),
    ('public.permission_roles','permission_roles_complete'),
    ('public.permission_role_changes','permission_role_changes_append_only'),
    ('public.permission_club_role_version_items','permission_club_role_version_items_guard'),
    ('public.permission_club_role_versions','permission_club_role_versions_guard'),
    ('public.permission_club_role_versions','permission_club_role_versions_complete'),
    ('public.permission_club_role_version_changes','permission_club_role_version_changes_append_only'),
    ('public.permission_custom_role_items','permission_custom_role_items_guard'),
    ('public.permission_custom_roles','permission_custom_roles_guard'),
    ('public.permission_custom_roles','permission_custom_roles_complete'),
    ('public.permission_custom_role_changes','permission_custom_role_changes_append_only')
  ) x(tbl,name) left join pg_trigger t on t.tgrelid=to_regclass(x.tbl) and t.tgname=x.name where t.tgenabled is distinct from 'O') then
    raise exception 'Imports bridge rollback refused: an audited trigger is missing or disabled';
  end if;
  if exists (
    select 1 from training_load.import_check_link_seed s
    left join public.permission_roles r on s.layer='role' and r.id=s.id
    left join public.permission_club_role_versions v on s.layer='version' and v.id=s.id
    left join public.permission_custom_roles c on s.layer='custom' and c.id=s.id
    left join public.permission_roles vr on vr.id=v.system_role_id
    where coalesce(r.revision,v.revision,c.revision) is distinct from s.revision_before+1
       or (s.layer='version' and (v.ended_at is not null
           or v.based_on_revision is distinct from (case when s.based_before=vr.revision-1 then vr.revision else s.based_before end)
           or v.answered_revision is distinct from (case when s.answered_before=vr.revision-1 then vr.revision else s.answered_before end)))
       or (s.layer='custom' and c.ended_at is not null)
  ) then
    raise exception 'Imports bridge rollback refused: a seeded layer changed';
  end if;
  if exists (
    with expected as (select layer,id,unnest(words) as word from training_load.import_check_link_seed),
    actual as (
      select 'role' as layer,role_id as id,permission_word as word from public.permission_role_items
      union all select 'version',version_id,permission_word from public.permission_club_role_version_items
      union all select 'custom',custom_role_id,permission_word from public.permission_custom_role_items
    ), changes as (
      (select * from expected except select * from actual)
      union all
      (select * from actual where word in ('import.check','import.link') except select * from expected)
    ) select 1 from changes
  ) then
    raise exception 'Imports bridge rollback refused: Imports Check and Link permission grants changed';
  end if;
  if exists (
    select 1 from training_load.import_check_link_seed s
    full join (
      select 'role' as layer,role_id as id,revision_after,items_added from public.permission_role_changes where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
      union all select 'version',version_id,revision_after,items_added from public.permission_club_role_version_changes where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
      union all select 'custom',custom_role_id,revision_after,items_added from public.permission_custom_role_changes where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql'
    ) a using(layer,id)
    where a.revision_after is distinct from s.revision_before+1 or a.items_added is distinct from s.words
  ) then
    raise exception 'Imports bridge rollback refused: a staged audit entry changed';
  end if;
  -- Native membership and R4 assignment rows are independent of the staged permission items.
  -- Neither their grant nor their removal is reversed by this rollback.

end $$;

alter table public.permission_role_items disable trigger permission_role_items_guard;
alter table public.permission_roles disable trigger permission_roles_guard;
alter table public.permission_roles disable trigger permission_roles_complete;
alter table public.permission_role_changes disable trigger permission_role_changes_append_only;
alter table public.permission_club_role_version_items disable trigger permission_club_role_version_items_guard;
alter table public.permission_club_role_versions disable trigger permission_club_role_versions_guard;
alter table public.permission_club_role_versions disable trigger permission_club_role_versions_complete;
alter table public.permission_club_role_version_changes disable trigger permission_club_role_version_changes_append_only;
alter table public.permission_custom_role_items disable trigger permission_custom_role_items_guard;
alter table public.permission_custom_roles disable trigger permission_custom_roles_guard;
alter table public.permission_custom_roles disable trigger permission_custom_roles_complete;
alter table public.permission_custom_role_changes disable trigger permission_custom_role_changes_append_only;

delete from public.permission_role_items i using training_load.import_check_link_seed s
where s.layer='role' and i.role_id=s.id and i.permission_word=any(s.words);
delete from public.permission_club_role_version_items i using training_load.import_check_link_seed s
where s.layer='version' and i.version_id=s.id and i.permission_word=any(s.words);
delete from public.permission_custom_role_items i using training_load.import_check_link_seed s
where s.layer='custom' and i.custom_role_id=s.id and i.permission_word=any(s.words);

delete from public.permission_role_changes where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql';
delete from public.permission_club_role_version_changes where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql';
delete from public.permission_custom_role_changes where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql';

update public.permission_roles r set revision=s.revision_before,updated_at=s.updated_before
from training_load.import_check_link_seed s where s.layer='role' and r.id=s.id;
update public.permission_club_role_versions v set revision=s.revision_before,based_on_revision=s.based_before,answered_revision=s.answered_before
from training_load.import_check_link_seed s where s.layer='version' and v.id=s.id;
update public.permission_custom_roles c set revision=s.revision_before
from training_load.import_check_link_seed s where s.layer='custom' and c.id=s.id;
-- Run the remaining deferred invariant checks before re-enabling guards.
set constraints all immediate;

alter table public.permission_role_items enable trigger permission_role_items_guard;
alter table public.permission_roles enable trigger permission_roles_guard;
alter table public.permission_roles enable trigger permission_roles_complete;
alter table public.permission_role_changes enable trigger permission_role_changes_append_only;
alter table public.permission_club_role_version_items enable trigger permission_club_role_version_items_guard;
alter table public.permission_club_role_versions enable trigger permission_club_role_versions_guard;
alter table public.permission_club_role_versions enable trigger permission_club_role_versions_complete;
alter table public.permission_club_role_version_changes enable trigger permission_club_role_version_changes_append_only;
alter table public.permission_custom_role_items enable trigger permission_custom_role_items_guard;
alter table public.permission_custom_roles enable trigger permission_custom_roles_guard;
alter table public.permission_custom_roles enable trigger permission_custom_roles_complete;
alter table public.permission_custom_role_changes enable trigger permission_custom_role_changes_append_only;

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
                      'variables.view', 'calendar.events.manage', 'calendar.settings.manage', 'load.schedule.manage', 'load.roster.decide', 'load.estimates.manage', 'load.activities.manage', 'dashboards.manage', 'programs.rpe_settings', 'exercises.add', 'exercises.remove', 'programs.edit', 'programs.assign', 'programs.publish', 'tests.schedule.manage', 'variables.rename_archive', 'variables.manage', 'mappings.manage', 'sources.connect', 'messages.send')
  $function$
;

do $$ begin
  if exists (select 1 from (values
    ('public.permission_role_items','permission_role_items_guard'),
    ('public.permission_roles','permission_roles_guard'),
    ('public.permission_roles','permission_roles_complete'),
    ('public.permission_role_changes','permission_role_changes_append_only'),
    ('public.permission_club_role_version_items','permission_club_role_version_items_guard'),
    ('public.permission_club_role_versions','permission_club_role_versions_guard'),
    ('public.permission_club_role_versions','permission_club_role_versions_complete'),
    ('public.permission_club_role_version_changes','permission_club_role_version_changes_append_only'),
    ('public.permission_custom_role_items','permission_custom_role_items_guard'),
    ('public.permission_custom_roles','permission_custom_roles_guard'),
    ('public.permission_custom_roles','permission_custom_roles_complete'),
    ('public.permission_custom_role_changes','permission_custom_role_changes_append_only')
  ) x(tbl,name) left join pg_trigger t on t.tgrelid=to_regclass(x.tbl) and t.tgname=x.name where t.tgenabled is distinct from 'O') then
    raise exception 'Imports bridge rollback refused: an audited trigger was not restored';
  end if;
  if (select md5(prosrc) from pg_proc where oid = to_regprocedure('public.permission_word_honoured(text)')) is distinct from '31bede557dcc8efa2f27c04764083cc3' then
    raise exception 'Imports bridge rollback refused: original body restoration differs';
  end if;
end $$;
drop table training_load.import_check_link_bridge_use, training_load.import_check_link_seed;
drop function training_load.keep_import_check_link_bridge_use();
delete from public.schema_migrations where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql' and checksum='b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6';
commit;
