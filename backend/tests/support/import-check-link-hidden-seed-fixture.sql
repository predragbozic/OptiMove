-- Disposable-only model of the hidden Imports Check/Link seed, no official slot.
do $fixture$
begin
  if current_database() !~ '^optimove_tests_[a-z0-9_]+$' then
    raise exception 'Imports seed fixture requires a disposable database';
  end if;
end
$fixture$;

select public.lock_club_ceiling(array(select id from public.clubs order by id),'exclusive');
lock table public.permission_roles, public.permission_role_items, public.permission_role_changes,
  public.permission_club_role_versions, public.permission_club_role_version_items, public.permission_club_role_version_changes,
  public.permission_custom_roles, public.permission_custom_role_items, public.permission_custom_role_changes in share row exclusive mode;

do $evaluator$
declare original text; staged text;
begin
  select pg_get_functiondef('public.permission_word_honoured(text)'::regprocedure) into original;
  if strpos(original, '''import.check''') > 0 or strpos(original, '''import.link''') > 0 then
    raise exception 'Imports fixture words are already staged';
  end if;
  staged := replace(original, '''variables.view''', '''variables.view'', ''import.check'', ''import.link''');
  if staged = original then raise exception 'Imports fixture evaluator anchor missing'; end if;
  execute staged;
end
$evaluator$;

create table training_load.import_check_link_bridge_use (singleton boolean primary key check (singleton), first_checked_write_at timestamptz);
insert into training_load.import_check_link_bridge_use(singleton) values (true);

create temp table imports_check_link_fixture_seed (
  layer text not null, id uuid not null, revision_before int not null,
  based_before int, answered_before int, primary key(layer,id)
) on commit drop;

insert into imports_check_link_fixture_seed(layer,id,revision_before)
select 'role',r.id,r.revision from public.permission_roles r
where r.owner_scope='system' and r.basic_key in ('club_admin','team_coach') and r.archived_at is null;

insert into imports_check_link_fixture_seed(layer,id,revision_before,based_before,answered_before)
select 'version',v.id,v.revision,v.based_on_revision,v.answered_revision
from public.permission_club_role_versions v
join public.clubs c on c.id=v.club_id and coalesce(c.is_active,true)
join imports_check_link_fixture_seed s on s.layer='role' and s.id=v.system_role_id
where v.ended_at is null;

insert into imports_check_link_fixture_seed(layer,id,revision_before)
select 'custom',r.id,r.revision from public.permission_custom_roles r
join imports_check_link_fixture_seed s on s.layer='role' and s.id=r.base_role_id
join public.clubs c on c.id=r.club_id and coalesce(c.is_active,true)
where r.ended_at is null
and (r.scope_type='club' or exists (
  select from public.teams t where t.id=r.scope_id and t.club_id=r.club_id and coalesce(t.is_active,true)
))
and exists (
  select from public.permission_user_holdings(r.user_id) h
  where h.custom_role_id=r.id and h.assignment_id is null and h.scope_type=r.scope_type and h.scope_id=r.scope_id
);

update public.permission_roles r set revision=r.revision+1,updated_at=now()
from imports_check_link_fixture_seed s where s.layer='role' and s.id=r.id;
insert into public.permission_role_changes(role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','fixtures/imports-check-link-hidden.sql',array['import.check','import.link']
from imports_check_link_fixture_seed where layer='role';
insert into public.permission_role_items(role_id,permission_word)
select id,unnest(array['import.check','import.link']) from imports_check_link_fixture_seed where layer='role';

update public.permission_club_role_versions v set revision=v.revision+1,
  based_on_revision=case when s.based_before=r.revision-1 then r.revision else s.based_before end,
  answered_revision=case when s.answered_before=r.revision-1 then r.revision else s.answered_before end
from imports_check_link_fixture_seed s, public.permission_roles r
where s.layer='version' and s.id=v.id and r.id=v.system_role_id;
insert into public.permission_club_role_version_changes(version_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','fixtures/imports-check-link-hidden.sql',array['import.check','import.link']
from imports_check_link_fixture_seed where layer='version';
insert into public.permission_club_role_version_items(version_id,permission_word)
select id,unnest(array['import.check','import.link']) from imports_check_link_fixture_seed where layer='version';

update public.permission_custom_roles r set revision=r.revision+1
from imports_check_link_fixture_seed s where s.layer='custom' and s.id=r.id;
insert into public.permission_custom_role_changes(custom_role_id,revision_after,kind,migration_name,items_added)
select id,revision_before+1,'migration','fixtures/imports-check-link-hidden.sql',array['import.check','import.link']
from imports_check_link_fixture_seed where layer='custom';
insert into public.permission_custom_role_items(custom_role_id,permission_word)
select id,unnest(array['import.check','import.link']) from imports_check_link_fixture_seed where layer='custom';

insert into public.schema_migrations(migration_name,checksum,runner_version)
values ('fixtures/imports-check-link-hidden.sql',repeat('0',64),'fixture');
set constraints all immediate;
