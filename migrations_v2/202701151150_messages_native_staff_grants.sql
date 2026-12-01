-- This change prepares the two native role defaults while admission is closed.
set local search_path = pg_catalog;
set local lock_timeout = '5s';
set local statement_timeout = '30s';
lock table public.permission_roles, public.permission_role_items,
  public.permission_role_changes, public.permission_club_role_versions,
  public.permission_club_role_version_items, public.permission_custom_roles,
  public.permission_custom_role_items in share row exclusive mode;
lock table messages_staff.admission in share mode;

do $guard$
begin
  if not public.permission_word_honoured('messages.send')
    or not exists(select from messages_staff.admission where singleton and not enabled and epoch=0)
    or (select count(*) from public.permission_roles where owner_scope='system' and is_basic
      and archived_at is null and basic_key in ('club_admin','team_coach'))<>2
    or exists(select from public.permission_role_items where permission_word='messages.send')
    or exists(select from public.permission_club_role_versions where ended_at is null)
    or exists(select from public.permission_custom_roles where ended_at is null)
    or exists(select from public.permission_club_role_version_items where permission_word='messages.send')
    or exists(select from public.permission_custom_role_items where permission_word='messages.send')
  then raise exception 'Messages native staff grants require the reviewed closed baseline' using errcode='55000';
  end if;
end
$guard$;

with changed as (
  update public.permission_roles set revision=revision+1, updated_at=now()
  where owner_scope='system' and is_basic and archived_at is null
    and basic_key in ('club_admin','team_coach')
  returning id,revision
)
insert into public.permission_role_changes (role_id,revision_after,kind,migration_name,items_added)
select id,revision,'migration','migrations_v2/202701151150_messages_native_staff_grants.sql',
  array['messages.send']::text[] from changed;

insert into public.permission_role_items (role_id,permission_word)
select id,'messages.send' from public.permission_roles
where owner_scope='system' and is_basic and archived_at is null
  and basic_key in ('club_admin','team_coach');
