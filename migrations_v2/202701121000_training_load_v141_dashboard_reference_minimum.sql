alter table training_load.dashboard_reference_columns
  drop constraint dashboard_reference_columns_aggregation_check,
  add constraint dashboard_reference_columns_aggregation_check
    check (aggregation in ('sum','avg','min','max','last','none','ratio'));

create or replace function training_load.dashboard_reference_column_available(p_club uuid,p_definition uuid,p_unit text,p_aggregation text,p_level text)
returns boolean language sql stable as $$
 select exists(select 1 from training_load.metric_definitions d join training_load.metric_definition_versions dv on dv.id=d.current_version_id
 where d.id=p_definition and d.state='active' and dv.value_type='numeric' and dv.unit is not distinct from p_unit
 and (d.owner_scope='system' or d.owner_scope='club' and d.owner_club_id=p_club)
 and not exists(select 1 from training_load.metric_definition_club_hides h where h.metric_definition_id=d.id and h.club_id=p_club and h.shown_at is null)
 and exists(select 1 from training_load.metric_definition_scope_capabilities c where c.metric_definition_id=d.id and c.scope_level=p_level)
 and case when dv.calculation->>'kind'='ratio' then p_aggregation in ('ratio','max','last','none') else p_aggregation in ('sum','avg','min','max','last','none') end)
$$;
