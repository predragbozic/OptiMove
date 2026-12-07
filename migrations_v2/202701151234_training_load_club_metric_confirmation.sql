-- Refuse to overwrite a different deployed copy contract.
set local lock_timeout = '5s';

do $gate$
begin
  if exists (
    select from (values
      ('training_load.copy_dashboard_page_contents(uuid,uuid,uuid,uuid,uuid)', 'dc35259ba1bcb357cd70383829f27307'),
      ('training_load.copy_dashboard_page_widget(uuid,uuid,jsonb,uuid,text,uuid,uuid,integer,uuid,integer,timestamptz)', '7bc62841d5aa09e227538c83ced8ae7a')
    ) expected(signature, body)
    left join pg_catalog.pg_proc p on p.oid = pg_catalog.to_regprocedure(expected.signature)
    where pg_catalog.md5(p.prosrc) is distinct from expected.body
       or p.proowner is distinct from current_user::regrole::oid
       or p.prosecdef is distinct from false
  ) then
    raise exception 'Dashboard copy predecessor differs from the reviewed catalog' using errcode = '55000';
  end if;
end
$gate$;

-- Existing grants on dashboard_widget_series must never grant access to proof.
create table training_load.dashboard_club_metric_proofs (
  series_id uuid primary key references training_load.dashboard_widget_series(id) on delete cascade,
  proof jsonb not null,
  constraint dashboard_series_club_metric_confirmation_shape check ((
      jsonb_typeof(proof) = 'object'
      and proof->>'clubId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and proof->>'sourceId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and proof->>'selectedId' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and proof->>'scope' in ('day', 'session', 'component')
      and proof->>'proof' ~ '^[0-9a-f]{64}$'
    ) is true)
);

alter table training_load.dashboard_club_metric_proofs enable row level security;

-- Keep the confirmation with same-dashboard page and widget copies.
-- Called by the Page service in the same transaction as the sanctioned page create.
create or replace function training_load.copy_dashboard_page_contents(
  p_dashboard uuid, p_source uuid, p_destination uuid, p_actor uuid, p_request uuid
) returns void language plpgsql as $$
declare
  source_page training_load.dashboard_pages%rowtype;
  source_widget training_load.dashboard_widgets%rowtype;
  new_widget uuid;
  series_map jsonb;
begin
  perform training_load.assert_dashboard_writable(p_dashboard);
  if p_source = p_destination then
    raise exception 'invalidRequest' using errcode = '22023';
  end if;
  perform 1 from training_load.dashboard_page_requests
    where initiator_user_id = p_actor and request_id = p_request
      and dashboard_id = p_dashboard and operation = 'create'
      and receipt->>'pageId' = p_destination::text
      and xmin::text::bigint = (pg_current_xact_id()::text::numeric % 4294967296);
  if not found then raise exception 'notFound' using errcode = 'P0002'; end if;
  select * into strict source_page from training_load.dashboard_pages
    where id = p_source and dashboard_id = p_dashboard;
  perform 1 from training_load.dashboard_widget_series s
    join training_load.dashboard_widgets w on w.id = s.widget_id
    where w.dashboard_id = p_dashboard and w.page_id = p_source
    order by s.id for update of s;
  update training_load.dashboard_pages set
    default_filter = source_page.default_filter, period_config = source_page.period_config
    where id = p_destination and dashboard_id = p_dashboard and not is_home;
  if not found then raise exception 'notFound' using errcode = 'P0002'; end if;

  perform set_config('optimove.dashboard_page', pg_current_xact_id()::text || ':' || p_destination::text, true);
  for source_widget in select * from training_load.dashboard_widgets
    where dashboard_id = p_dashboard and page_id = p_source order by widget_order, id
  loop
    insert into training_load.dashboard_widgets (
      dashboard_id, page_id, widget_type, title, widget_order, x, y, width, height,
      mobile_order, group_by, state, display_config, local_filter_override
    ) values (
      p_dashboard, p_destination, source_widget.widget_type, source_widget.title,
      source_widget.widget_order, source_widget.x, source_widget.y, source_widget.width,
      source_widget.height, source_widget.mobile_order, source_widget.group_by,
      source_widget.state, source_widget.display_config, source_widget.local_filter_override
    ) returning id into new_widget;

    insert into training_load.dashboard_widget_series (
      widget_id, series_order, metric_definition_id, built_in_series_key, template_metric_key_hints,
      resolution_status, template_resolution_candidates, axis, source_policy, source_connection_id,
      data_scope_level, analytical_aggregation, aggregation_role_policy, coverage_policy,
      comparison_period, color, display_label, created_by_user_id
    )
    select new_widget, series_order, metric_definition_id, built_in_series_key, template_metric_key_hints,
      resolution_status, template_resolution_candidates, axis, source_policy, source_connection_id,
      data_scope_level, analytical_aggregation, aggregation_role_policy, coverage_policy,
      comparison_period, color, display_label, p_actor
    from training_load.dashboard_widget_series where widget_id = source_widget.id order by series_order;

    select jsonb_object_agg(src.id::text, dst.id::text) into series_map
    from training_load.dashboard_widget_series src
    join training_load.dashboard_widget_series dst
      on dst.widget_id = new_widget and dst.series_order = src.series_order
    where src.widget_id = source_widget.id;
    insert into training_load.dashboard_club_metric_proofs(series_id, proof)
    select destination::uuid, p.proof
    from jsonb_each_text(series_map) as ids(source, destination)
    join training_load.dashboard_club_metric_proofs p on p.series_id=ids.source::uuid;
    update training_load.dashboard_widgets
    set presentation_config = training_load.dashboard_chart_shape_remap(source_widget.presentation_config, series_map)
    where id = new_widget;
  end loop;
  perform set_config('optimove.dashboard_page', '', true);
end;
$$;

create or replace function training_load.copy_dashboard_page_widget(
 p_dashboard_id uuid,p_actor_id uuid,p_workspace jsonb,p_request_id uuid,p_payload_hash text,
 p_source_page_id uuid,p_widget_id uuid,p_expected_widget_revision integer,
 p_destination_page_id uuid,p_expected_page_revision integer,
 p_request_issued_at timestamptz
) returns jsonb language plpgsql as $$
declare source training_load.dashboard_widgets%rowtype; target training_load.dashboard_pages%rowtype;
 recorded training_load.dashboard_page_requests%rowtype; new_id uuid; result jsonb; next_y integer; next_order integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('dashboard-page:'||p_actor_id::text||':'||p_request_id::text,0));
 perform 1 from training_load.dashboards where id=p_dashboard_id for update;
 if not found then raise exception 'notFound' using errcode='P0002';end if;
 perform training_load.assert_dashboard_writable(p_dashboard_id);
 select * into recorded from training_load.dashboard_page_requests where initiator_user_id=p_actor_id and request_id=p_request_id;
 if found then
  if recorded.dashboard_id<>p_dashboard_id or recorded.workspace is distinct from p_workspace or recorded.payload_hash<>p_payload_hash or recorded.request_issued_at is distinct from p_request_issued_at or recorded.operation<>'copy' then
   raise exception 'idempotencyConflict' using errcode='S2C01';end if;
  if recorded.retain_until<=clock_timestamp() then raise exception 'requestExpired' using errcode='S2C06';end if;
  return recorded.receipt;
 end if;
 if p_request_issued_at is null or not isfinite(p_request_issued_at) or date_trunc('milliseconds',p_request_issued_at)<>p_request_issued_at or p_request_issued_at>clock_timestamp()+interval '1 second' then raise exception 'invalidRequest' using errcode='22023';end if;
 if p_request_issued_at<clock_timestamp()-interval '168 hours' then raise exception 'requestExpired' using errcode='S2C06';end if;
 if not coalesce((select enabled from training_load.dashboard_pages_activation where singleton),false) then
  raise exception 'dashboardPagesDisabled' using errcode='23514';end if;
 select * into target from training_load.dashboard_pages where dashboard_id=p_dashboard_id and id=p_destination_page_id;
 if not found then raise exception 'notFound' using errcode='P0002';end if;
 if target.revision<>p_expected_page_revision then raise exception 'staleRevision' using errcode='40001';end if;
 select * into source from training_load.dashboard_widgets where dashboard_id=p_dashboard_id and page_id=p_source_page_id and id=p_widget_id for update;
 if not found then raise exception 'notFound' using errcode='P0002';end if;
 if source.revision<>p_expected_widget_revision then raise exception 'staleRevision' using errcode='40001';end if;
 perform 1 from training_load.dashboard_widget_series where widget_id=p_widget_id order by id for update;
 select coalesce(max(y+height),0),coalesce(max(widget_order)+1,0) into next_y,next_order from training_load.dashboard_widgets where page_id=target.id;
 perform set_config('optimove.dashboard_page',pg_current_xact_id()::text||':'||target.id::text,true);
 insert into training_load.dashboard_widgets(dashboard_id,page_id,widget_type,title,widget_order,x,y,width,height,mobile_order,group_by,state,display_config,local_filter_override,presentation_config)
 values(p_dashboard_id,target.id,source.widget_type,source.title,next_order,0,next_y,source.width,source.height,next_order,source.group_by,source.state,source.display_config,source.local_filter_override,source.presentation_config)
 returning id into new_id;
 insert into training_load.dashboard_widget_series(widget_id,series_order,metric_definition_id,built_in_series_key,template_metric_key_hints,resolution_status,template_resolution_candidates,
 axis,source_policy,source_connection_id,data_scope_level,analytical_aggregation,aggregation_role_policy,coverage_policy,comparison_period,color,display_label,created_by_user_id)
 select new_id,series_order,metric_definition_id,built_in_series_key,template_metric_key_hints,resolution_status,template_resolution_candidates,
 axis,source_policy,source_connection_id,data_scope_level,analytical_aggregation,aggregation_role_policy,coverage_policy,comparison_period,color,display_label,p_actor_id
 from training_load.dashboard_widget_series where widget_id=p_widget_id order by series_order;

 insert into training_load.dashboard_club_metric_proofs(series_id, proof)
 select destination.id, p.proof
 from training_load.dashboard_widget_series source_series
 join training_load.dashboard_widget_series destination
   on destination.widget_id=new_id and destination.series_order=source_series.series_order
 join training_load.dashboard_club_metric_proofs p on p.series_id=source_series.id
 where source_series.widget_id=p_widget_id;

 update training_load.dashboard_widgets set presentation_config=training_load.dashboard_chart_shape_remap(source.presentation_config,
  (select jsonb_object_agg(old_series.id::text,new_series.id::text) from training_load.dashboard_widget_series old_series
   join training_load.dashboard_widget_series new_series on new_series.widget_id=new_id and new_series.series_order=old_series.series_order
   where old_series.widget_id=p_widget_id)) where id=new_id;
 perform set_config('optimove.dashboard_page','',true);
 result:=jsonb_build_object('dashboardId',p_dashboard_id,'pageId',target.id,'widgetId',new_id,'operation','copy');
 insert into training_load.dashboard_page_requests(initiator_user_id,request_id,dashboard_id,workspace,operation,payload_hash,receipt,request_issued_at,retain_until)
 values(p_actor_id,p_request_id,p_dashboard_id,p_workspace,'copy',p_payload_hash,result,p_request_issued_at,p_request_issued_at+interval '168 hours 10 minutes');
 return result;
end;
$$;

revoke all on table training_load.dashboard_club_metric_proofs from public;
revoke execute on function training_load.copy_dashboard_page_contents(uuid,uuid,uuid,uuid,uuid),
  training_load.copy_dashboard_page_widget(uuid,uuid,jsonb,uuid,text,uuid,uuid,integer,uuid,integer,timestamptz) from public;

-- CREATE OR REPLACE retains ACLs. Reset the proof table and both writers to
-- their owners even when default grants or predecessor grants are installed.
do $dashboard_proof_acl$
declare
  entry record;
  routine regprocedure;
begin
  for entry in
    select distinct a.grantee from pg_class c
    cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    where c.oid='training_load.dashboard_club_metric_proofs'::regclass and a.grantee<>c.relowner
  loop
    execute format('revoke all on table training_load.dashboard_club_metric_proofs from %s cascade',
      case when entry.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(entry.grantee)) end);
  end loop;
  foreach routine in array array[
    'training_load.copy_dashboard_page_contents(uuid,uuid,uuid,uuid,uuid)'::regprocedure,
    'training_load.copy_dashboard_page_widget(uuid,uuid,jsonb,uuid,text,uuid,uuid,integer,uuid,integer,timestamptz)'::regprocedure
  ] loop
    for entry in
      select distinct a.grantee from pg_proc p
      cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      where p.oid=routine and a.grantee<>p.proowner
    loop
      execute format('revoke all on function %s from %s cascade',routine,
        case when entry.grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(entry.grantee)) end);
    end loop;
  end loop;
end
$dashboard_proof_acl$;
