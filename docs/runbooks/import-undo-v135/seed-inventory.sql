-- Read-only layer inventory for the future Undo activation review.
begin isolation level repeatable read read only;
set local search_path=pg_catalog;
set local timezone='UTC';
set local statement_timeout='5s';

with team_role as (
  select id,revision,updated_at from public.permission_roles
  where owner_scope='system' and basic_key='team_coach' and archived_at is null
    and assignable_team and not assignable_club
), role_layers as (
  select 'role' as kind,id,revision,null::integer as based_on_revision,null::integer as answered_revision,
    updated_at::text as provenance from team_role
  union all
  select 'version',v.id,v.revision,v.based_on_revision,v.answered_revision,v.club_id::text
  from public.permission_club_role_versions v join team_role r on r.id=v.system_role_id
  join public.clubs club on club.id=v.club_id
  where v.ended_at is null
  union all
  select 'custom',c.id,c.revision,null,null,
    c.holding_row_id::text||'|'||c.holding_row_version::text
  from public.permission_custom_roles c join team_role r on r.id=c.base_role_id
  join public.teams team on team.id=c.scope_id and team.club_id=c.club_id and coalesce(team.is_active,true)
  join public.user_team_roles holding on holding.id=c.holding_row_id and holding.updated_at=c.holding_row_version
    and holding.user_id=c.user_id and holding.team_id=team.id and holding.role='team_coach' and holding.is_active
  where c.ended_at is null and c.scope_type='team' and c.holding_assignment_id is null
    and c.holding_row_table='user_team_roles'
    and exists (select from public.permission_user_holdings(c.user_id) native
      where native.assignment_id is null and native.custom_role_id=c.id
        and native.role_id=c.base_role_id and native.scope_type='team'
        and native.scope_id=team.id and native.club_id=c.club_id)
)
select (select count(*)=1 from team_role) as canonical_team_role,
  count(*) filter (where kind='version') as club_versions,
  count(*) filter (where kind='custom') as native_team_customs,
  encode(sha256(convert_to(coalesce(string_agg(
    jsonb_build_array(kind,id,revision,based_on_revision,answered_revision,provenance)::text,chr(10)
    order by kind,id),''),'UTF8')),'hex') as layer_digest,
  not public.permission_word_honoured('import.undo') as undo_still_closed,
  public.permission_word_honoured('import.approve') as approve_still_active
from role_layers;
commit;
