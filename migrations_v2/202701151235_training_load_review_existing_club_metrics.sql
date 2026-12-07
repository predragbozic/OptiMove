-- Apply the review service's prevalidated bindings while preserving series identity.
create function training_load.confirm_existing_club_dashboard_metrics(
  p_dashboard uuid, p_club uuid, p_revision integer, p_bindings jsonb
) returns integer language plpgsql as $$
declare
  target training_load.dashboards%rowtype;
  target_page uuid;
  changed integer;
  total integer := 0;
begin
  select * into target from training_load.dashboards where id=p_dashboard for update;
  if not found or target.owner_scope='system' or target.data_workspace_type<>'club'
    or target.data_workspace_scope_id is distinct from p_club then
    raise exception 'notFound' using errcode='P0002';
  end if;
  perform training_load.assert_dashboard_writable(p_dashboard);
  if target.revision is distinct from p_revision then
    raise exception 'staleRevision' using errcode='40001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_bindings) item
    left join training_load.dashboard_widget_series s on s.id=(item->>'seriesId')::uuid
    left join training_load.dashboard_widgets w on w.id=s.widget_id
    where w.dashboard_id is distinct from p_dashboard or s.built_in_series_key is not null
      or (item->>'clubId')::uuid is distinct from p_club
      or item->>'scope' is distinct from s.data_scope_level
      or ((item->>'includeDerived')::boolean and not exists (
        select 1 from training_load.metric_definitions d where d.id=(item->>'selectedId')::uuid
          and d.owner_scope='system' and d.key='hmld_sum'
      ))
  ) then
    raise exception 'invalidRequest' using errcode='22023';
  end if;

  for target_page in
    select distinct w.page_id from training_load.dashboard_widgets w
    where w.dashboard_id=p_dashboard order by w.page_id
  loop
    perform set_config('optimove.dashboard_page',pg_current_xact_id()::text||':'||target_page::text,true);
    with changed_series as (
    update training_load.dashboard_widget_series s set
      metric_definition_id=(item->>'selectedId')::uuid,
      resolution_status='resolved',
      template_resolution_candidates=null,
      aggregation_role_policy=case when (item->>'includeDerived')::boolean then 'all_including_derived' else s.aggregation_role_policy end
    from training_load.dashboard_widgets w, jsonb_array_elements(p_bindings) item
    where w.id=s.widget_id and w.dashboard_id=p_dashboard and w.page_id=target_page
      and s.id=(item->>'seriesId')::uuid
      and (not exists (select 1 from training_load.dashboard_club_metric_proofs p
          where p.series_id=s.id and p.proof=(item - 'seriesId' - 'includeDerived'))
        or s.metric_definition_id is distinct from (item->>'selectedId')::uuid
        or ((item->>'includeDerived')::boolean and s.aggregation_role_policy<>'all_including_derived'))
    returning s.id, item - 'seriesId' - 'includeDerived' as proof
    )
    insert into training_load.dashboard_club_metric_proofs(series_id, proof)
    select id, proof from changed_series
    on conflict (series_id) do update set proof=excluded.proof;
    get diagnostics changed = row_count;
    total := total + changed;
  end loop;
  perform set_config('optimove.dashboard_page','',true);
  return total;
end;
$$;

revoke execute on function training_load.confirm_existing_club_dashboard_metrics(uuid,uuid,integer,jsonb) from public;
do $dashboard_confirmation_acl$
declare
  entry record;
begin
  for entry in
    select distinct a.grantee from pg_proc p
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid='training_load.confirm_existing_club_dashboard_metrics(uuid,uuid,integer,jsonb)'::regprocedure
      and a.grantee<>p.proowner
  loop
    execute format('revoke all on function training_load.confirm_existing_club_dashboard_metrics(uuid,uuid,integer,jsonb) from %s cascade',
      case when entry.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(entry.grantee)) end);
  end loop;
end
$dashboard_confirmation_acl$;
