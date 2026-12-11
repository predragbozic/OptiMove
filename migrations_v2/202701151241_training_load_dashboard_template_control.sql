alter table training_load.dashboard_template_links
  alter column source_dashboard_id drop not null,
  add column frozen_source jsonb,
  add constraint dashboard_template_links_source_or_snapshot
    check ((source_dashboard_id is not null) <> (frozen_source is not null));

alter table training_load.dashboard_deletion_log
  drop constraint dashboard_deletion_log_owner_scope_check,
  drop constraint dashboard_deletion_log_check,
  add constraint dashboard_deletion_log_owner_shape check (
    (owner_scope = 'user' and owner_user_id is not null and owner_club_id is null and owner_team_id is null) or
    (owner_scope = 'club' and owner_club_id is not null and owner_user_id is null and owner_team_id is null) or
    (owner_scope = 'team' and owner_team_id is not null and owner_user_id is null and owner_club_id is null) or
    (owner_scope = 'system' and authorized_via = 'platform_admin' and is_template
      and owner_user_id is null and owner_club_id is null and owner_team_id is null)
  );

create or replace function training_load.dashboards_protect_identity_once_created() returns trigger as $$
begin
  if new.created_by_user_id is distinct from old.created_by_user_id then
    raise exception 'Dashboard creator is immutable';
  end if;
  if new.cloned_from_dashboard_id is distinct from old.cloned_from_dashboard_id and not (
    new.cloned_from_dashboard_id is null and old.cloned_from_dashboard_id is not null
    and coalesce(current_setting('optimove.detach_dashboard_source', true) =
      pg_current_xact_id()::text || ':' || old.cloned_from_dashboard_id::text, false)
  ) then
    raise exception 'Dashboard clone provenance is immutable outside template deletion';
  end if;
  return new;
end;
$$ language plpgsql;

create function training_load.detach_dashboard_clone_provenance(p_source uuid) returns void as $$
begin
  perform 1 from training_load.dashboards
    where id = p_source and is_template and owner_scope in ('club', 'system') for update;
  if not found then
    raise exception 'Only club and system templates can be detached';
  end if;
  perform set_config('optimove.detach_dashboard_source', pg_current_xact_id()::text || ':' || p_source::text, true);
  update training_load.dashboards set cloned_from_dashboard_id = null where cloned_from_dashboard_id = p_source;
  perform set_config('optimove.detach_dashboard_source', '', true);
end;
$$ language plpgsql;

create or replace function training_load.dashboard_active_selection_validate_visibility() returns trigger as $$
declare
  selected training_load.dashboards%rowtype;
begin
  select * into selected from training_load.dashboards where id = new.dashboard_id for update;
  if selected.status is distinct from 'active' then
    raise exception 'Dashboard is not active and cannot be selected';
  end if;
  if (selected.data_workspace_type is distinct from new.workspace_type
      or selected.data_workspace_scope_id is distinct from new.scope_id)
    and not (selected.owner_scope = 'system' and selected.is_template and new.workspace_type in ('club', 'platform')) then
    raise exception 'Dashboard does not match the selection workspace';
  end if;
  return new;
end;
$$ language plpgsql;
