-- Team distribution points at published reference versions. Reference values stay in their original version.
alter table training_load.dashboard_reference_tables
  add column owner_team_id uuid references public.teams(id);

drop index training_load.dashboard_reference_table_name;
create unique index dashboard_reference_table_name on training_load.dashboard_reference_tables(club_id,lower(name))
  where not archived and owner_team_id is null;
create unique index dashboard_reference_team_table_name on training_load.dashboard_reference_tables(owner_team_id,lower(name))
  where not archived and owner_team_id is not null;

create table training_load.dashboard_reference_team_assignments (
  table_id uuid not null references training_load.dashboard_reference_tables(id),
  team_id uuid not null references public.teams(id),
  version_id uuid not null,
  primary key (table_id, team_id),
  foreign key (table_id, version_id) references training_load.dashboard_reference_versions(table_id,id)
);

create function training_load.reference_team_assignment_guard() returns trigger language plpgsql as $$
begin
  if current_setting('optimove.reference_assignment_writer',true) is distinct from txid_current()::text then
    raise exception using errcode='42501',message='referenceWriterRequired';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger reference_team_assignment_guard before insert or update or delete
  on training_load.dashboard_reference_team_assignments
  for each row execute function training_load.reference_team_assignment_guard();

create function training_load.set_reference_team_assignment(
  p_actor uuid, p_club uuid, p_table uuid, p_team uuid, p_version uuid, p_revision integer
) returns jsonb language plpgsql as $$
declare t training_load.dashboard_reference_tables;
begin
  if training_load.source_metric_actor_basis(p_actor,p_club) is null then
    raise exception using errcode='42501',message='notFound';
  end if;
  perform 1 from public.teams where id=p_team and club_id=p_club and (p_version is null or coalesce(is_active,true)) for share;
  if not found then raise exception using errcode='42501',message='notFound'; end if;
  select * into t from training_load.dashboard_reference_tables
    where id=p_table and club_id=p_club and owner_team_id is null for update;
  if not found then raise exception using errcode='42501',message='notFound'; end if;
  if t.archived and p_version is not null then raise exception using errcode='23514',message='referenceArchived'; end if;
  if (
    p_version is not null and exists(select 1 from training_load.dashboard_reference_team_assignments
      where table_id=p_table and team_id=p_team and version_id=p_version)
    or p_version is null and not exists(select 1 from training_load.dashboard_reference_team_assignments
      where table_id=p_table and team_id=p_team)
  ) then
    return jsonb_build_object('id', t.id, 'revision', t.revision);
  end if;
  if p_revision is distinct from t.revision then
    raise exception using errcode='23514',message='staleRevision';
  end if;
  if p_version is not null and (p_version is distinct from t.published_version_id
    or not exists(select 1 from training_load.dashboard_reference_versions
      where table_id=p_table and id=p_version and published)) then
    raise exception using errcode='23514',message='referenceVersionNotPublished';
  end if;
  perform set_config('optimove.reference_assignment_writer',txid_current()::text,true);
  if p_version is null then
    delete from training_load.dashboard_reference_team_assignments where table_id=p_table and team_id=p_team;
  else
    insert into training_load.dashboard_reference_team_assignments(table_id,team_id,version_id)
    values(p_table,p_team,p_version)
    on conflict (table_id,team_id) do update set version_id=excluded.version_id;
  end if;
  perform set_config('optimove.reference_writer',txid_current()::text,true);
  update training_load.dashboard_reference_tables
    set revision=revision+1, updated_at=now()
    where id=p_table returning * into t;
  return jsonb_build_object('id',t.id,'revision',t.revision);
end $$;


create table training_load.dashboard_reference_system_templates (
  id uuid primary key default gen_random_uuid(),
  source_version_id uuid not null unique references training_load.dashboard_reference_versions(id),
  name text not null check(training_load.source_metric_text_ok(name,80)),
  structure jsonb not null check(jsonb_typeof(structure)='object' and octet_length(structure::text)<=60000)
);

create trigger reference_system_template_guard before insert or update or delete
  on training_load.dashboard_reference_system_templates
  for each row execute function training_load.reference_team_assignment_guard();

create function training_load.publish_reference_system_template(
  p_actor uuid, p_club uuid, p_table uuid, p_version uuid
) returns uuid language plpgsql as $$
declare t training_load.dashboard_reference_tables; template_id uuid; payload jsonb;
begin
  if training_load.source_metric_actor_basis(p_actor,p_club) is distinct from 'platform_admin' then
    raise exception using errcode='42501',message='notFound';
  end if;
  select * into t from training_load.dashboard_reference_tables
    where id=p_table and club_id=p_club and owner_team_id is null and not archived for share;
  if not found then raise exception using errcode='42501',message='notFound'; end if;
  if p_version is distinct from t.published_version_id or not exists(
    select 1 from training_load.dashboard_reference_versions where id=p_version and table_id=t.id and published
  ) then raise exception using errcode='23514',message='referenceVersionNotPublished'; end if;
  select id into template_id from training_load.dashboard_reference_system_templates where source_version_id=p_version;
  if found then return template_id; end if;
  if exists(select 1 from training_load.dashboard_reference_columns c
    join training_load.metric_definitions d on d.id=c.definition_id
    where c.version_id=p_version and (d.owner_scope<>'system' or d.state<>'active'))
  or exists(select 1 from training_load.dashboard_reference_rows r
    join public.sport_positions p on p.id=r.position_id
    where r.version_id=p_version and (p.owner_scope<>'system' or p.archived_at is not null)) then
    raise exception using errcode='23514',message='referenceTemplateNotPortable';
  end if;
  select jsonb_build_object(
    'columns', coalesce((select jsonb_agg(jsonb_build_object('definitionId',definition_id,'unit',unit,
      'aggregation',aggregation,'dataLevel',data_level,'order',sort_order) order by sort_order)
      from training_load.dashboard_reference_columns where version_id=p_version),'[]'::jsonb),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('positionId',position_id,'order',sort_order) order by sort_order)
      from training_load.dashboard_reference_rows where version_id=p_version),'[]'::jsonb),
    'valueKinds', coalesce((select jsonb_agg(jsonb_build_object('key',key,'name',name,'order',sort_order) order by sort_order)
      from training_load.dashboard_reference_value_kinds where version_id=p_version and left(key,7)<>'fixed__'),'[]'::jsonb),
    'cells','[]'::jsonb,'fixedThresholds','{}'::jsonb
  ) into payload;
  perform set_config('optimove.reference_assignment_writer',txid_current()::text,true);
  insert into training_load.dashboard_reference_system_templates(source_version_id,name,structure)
    values(p_version,t.name,payload) on conflict(source_version_id) do nothing returning id into template_id;
  return coalesce(template_id,(select id from training_load.dashboard_reference_system_templates where source_version_id=p_version));
end $$;


create function training_load.mutate_scoped_dashboard_reference(p_actor uuid,p_club uuid,p_team uuid,p_request uuid,p_hash text,p_table uuid,p_revision integer,p_action text,p_payload jsonb)
returns jsonb language plpgsql as $$
declare t training_load.dashboard_reference_tables; v uuid; receipt jsonb; prior training_load.dashboard_reference_requests;
 x jsonb; n integer; basis text;
begin
 perform pg_advisory_xact_lock(hashtextextended('dashboard-reference:'||p_actor::text||':'||p_request::text,0));
 if p_team is null then
  basis=training_load.source_metric_actor_basis(p_actor,p_club);
 else
  perform 1 from public.teams where id=p_team and club_id=p_club and coalesce(is_active,true) for share;
  if found and public.permission_word_honoured('dashboards.manage')
   and public.user_has_permission(p_actor,'dashboards.view','team',p_team)
   and public.user_has_permission(p_actor,'dashboards.manage','team',p_team)
   and public.user_has_permission(p_actor,'variables.view','team',p_team) then
   basis='team_editor';
  end if;
 end if;
 if basis is null or p_club is null then raise exception using errcode='42501',message='notFound'; end if;
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_request is null or p_action is null or p_action not in ('create','draft','publish','archive') or (p_action<>'create' and (p_revision is null or p_revision<1)) then raise exception using errcode='23514',message='invalidRequest'; end if;
 select * into prior from training_load.dashboard_reference_requests where actor_id=p_actor and request_id=p_request;
 if found then
  if prior.request_hash<>p_hash then raise exception using errcode='23514',message='requestIdReused'; end if;
  if prior.club_id<>p_club or not exists(select 1 from training_load.dashboard_reference_tables where id=prior.table_id and club_id=p_club and owner_team_id is not distinct from p_team) then raise exception using errcode='42501',message='notFound'; end if;
  return prior.receipt;
 end if;
 perform set_config('optimove.reference_writer',txid_current()::text,true);
 if p_action='create' then
  perform pg_advisory_xact_lock(hashtextextended('reference-owner-limit:'||coalesce(p_team,p_club)::text,0));
  if (select count(*) from training_load.dashboard_reference_tables where club_id=p_club and owner_team_id is not distinct from p_team and not archived)>=100 then raise exception using errcode='23514',message='referenceTableLimit'; end if;
  insert into training_load.dashboard_reference_tables(club_id,owner_team_id,name,created_by) values(p_club,p_team,p_payload->>'name',p_actor) returning * into t;
  insert into training_load.dashboard_reference_versions(table_id,version,created_by) values(t.id,1,p_actor) returning id into v;
 else
  select * into t from training_load.dashboard_reference_tables where id=p_table and club_id=p_club and owner_team_id is not distinct from p_team for update;
  if not found then raise exception using errcode='42501',message='notFound'; end if;
  if t.revision<>p_revision then raise exception using errcode='23514',message='staleRevision'; end if;
  if t.archived then raise exception using errcode='23514',message='referenceArchived'; end if;
  select id into v from training_load.dashboard_reference_versions where table_id=t.id and not published for update;
  if p_action='draft' then
   -- A legacy client cannot round-trip target rules or their generated names.
   if not (p_payload ? 'fixedThresholds') and exists (
    select 1 from training_load.dashboard_reference_versions
    where id=coalesce(v,t.published_version_id) and fixed_thresholds<>'{}'::jsonb
   ) then raise exception using errcode='23514',message='referenceDraftNeedsRefresh'; end if;
   if v is null then
    select coalesce(max(version),0)+1 into n from training_load.dashboard_reference_versions where table_id=t.id;
    insert into training_load.dashboard_reference_versions(table_id,version,created_by) values(t.id,n,p_actor) returning id into v;
   end if;
   if jsonb_typeof(p_payload->'columns') is distinct from 'array' or jsonb_typeof(p_payload->'rows') is distinct from 'array' or jsonb_typeof(p_payload->'valueKinds') is distinct from 'array' or jsonb_typeof(p_payload->'cells') is distinct from 'array'
    or jsonb_array_length(p_payload->'columns')>20 or jsonb_array_length(p_payload->'rows')>100 or jsonb_array_length(p_payload->'valueKinds')>20 or jsonb_array_length(p_payload->'cells')>300 or octet_length(p_payload::text)>60000 then
    raise exception using errcode='23514',message='invalidRequest';
   end if;
   delete from training_load.dashboard_reference_cells where version_id=v;
   delete from training_load.dashboard_reference_columns where version_id=v;
   delete from training_load.dashboard_reference_rows where version_id=v;
   delete from training_load.dashboard_reference_value_kinds where version_id=v;
   for x in select value from jsonb_array_elements(p_payload->'columns') loop
    if not training_load.dashboard_reference_column_available(p_club,(x->>'definitionId')::uuid,x->>'unit',x->>'aggregation',x->>'dataLevel') then
     raise exception using errcode='23514',message='referenceMetricMismatch';end if;
    insert into training_load.dashboard_reference_columns values(v,(x->>'definitionId')::uuid,x->>'unit',x->>'aggregation',x->>'dataLevel',(x->>'order')::integer);
   end loop;
   for x in select value from jsonb_array_elements(p_payload->'rows') loop
    if not exists(select 1 from public.sport_positions p where p.id=(x->>'positionId')::uuid and p.archived_at is null and not exists(select 1 from public.club_position_overrides o where o.position_id=p.id and o.club_id=p_club and o.hidden) and (p.owner_scope='system' or p.owner_club_id=p_club)) then
     raise exception using errcode='42501',message='notFound'; end if;
    insert into training_load.dashboard_reference_rows values(v,(x->>'positionId')::uuid,(x->>'order')::integer);
   end loop;
   for x in select value from jsonb_array_elements(p_payload->'valueKinds') loop
    insert into training_load.dashboard_reference_value_kinds values(v,x->>'key',x->>'name',(x->>'order')::integer);
   end loop;
   for x in select value from jsonb_array_elements(p_payload->'cells') loop
    insert into training_load.dashboard_reference_cells values(v,(x->>'positionId')::uuid,(x->>'definitionId')::uuid,x->>'valueKey',(x->>'value')::numeric);
   end loop;
   update training_load.dashboard_reference_versions set fixed_thresholds=coalesce(p_payload->'fixedThresholds','{}'::jsonb) where id=v;
  elsif p_action='publish' then
   if v is null or (not exists(select 1 from training_load.dashboard_reference_cells where version_id=v)
    and not exists(select 1 from training_load.dashboard_reference_versions where id=v and fixed_thresholds<>'{}'::jsonb)) then raise exception using errcode='23514',message='referenceEmpty'; end if;
   if exists(select 1 from training_load.dashboard_reference_columns c where c.version_id=v and not training_load.dashboard_reference_column_available(p_club,c.definition_id,c.unit,c.aggregation,c.data_level))
    or exists(select 1 from training_load.dashboard_reference_rows r join public.sport_positions p on p.id=r.position_id where r.version_id=v and (p.archived_at is not null or p.owner_scope<>'system' and p.owner_club_id is distinct from p_club or exists(select 1 from public.club_position_overrides o where o.position_id=p.id and o.club_id=p_club and o.hidden))) then
    raise exception using errcode='23514',message='referenceMetricMismatch';end if;
   update training_load.dashboard_reference_versions set published=true,published_at=now() where id=v;
   update training_load.dashboard_reference_tables set published_version_id=v where id=t.id;
  elsif p_action='archive' then
   update training_load.dashboard_reference_tables set archived=true where id=t.id;
  else raise exception using errcode='23514',message='invalidRequest';
  end if;
  update training_load.dashboard_reference_tables set revision=revision+1,updated_at=now() where id=t.id returning * into t;
 end if;
 receipt=jsonb_build_object('id',t.id,'revision',t.revision,'publishedVersionId',t.published_version_id);
 insert into training_load.dashboard_reference_requests(actor_id,request_id,table_id,club_id,request_hash,receipt) values(p_actor,p_request,t.id,p_club,p_hash,receipt);
 -- Survives archive and draft deletion: rollback refuses after any real write.
 insert into training_load.dashboard_reference_usage(table_id) values(t.id) on conflict do nothing;
 return receipt;
end $$;

create or replace function training_load.mutate_dashboard_reference(p_actor uuid,p_club uuid,p_request uuid,p_hash text,p_table uuid,p_revision integer,p_action text,p_payload jsonb)
returns jsonb language plpgsql as $$
begin
 return training_load.mutate_scoped_dashboard_reference(p_actor,p_club,null,p_request,p_hash,p_table,p_revision,p_action,p_payload);
end $$;

-- Keep dashboard reference writers and their supporting data callable only by
-- the owning database role, even if an API role later gains schema USAGE.
do $reference_acl$
declare
  object_row record;
  grantee oid;
  recipient text;
begin
  for object_row in
    select p.oid::regprocedure::text signature,p.proowner owner_id,p.proacl acl,'f'::"char" kind
      from pg_proc p
      where p.oid in (
        'training_load.reference_team_assignment_guard()'::regprocedure,
        'training_load.set_reference_team_assignment(uuid,uuid,uuid,uuid,uuid,integer)'::regprocedure,
        'training_load.publish_reference_system_template(uuid,uuid,uuid,uuid)'::regprocedure,
        'training_load.mutate_scoped_dashboard_reference(uuid,uuid,uuid,uuid,text,uuid,integer,text,jsonb)'::regprocedure,
        'training_load.mutate_dashboard_reference(uuid,uuid,uuid,text,uuid,integer,text,jsonb)'::regprocedure
      )
    union all
    select c.oid::regclass::text,c.relowner,c.relacl,'r'::"char"
      from pg_class c
      where c.oid in (
        'training_load.dashboard_reference_team_assignments'::regclass,
        'training_load.dashboard_reference_system_templates'::regclass
      )
  loop
    for grantee in
      select distinct a.grantee from aclexplode(coalesce(object_row.acl,acldefault(object_row.kind,object_row.owner_id))) a
      where a.grantee<>object_row.owner_id
    loop
      recipient := case when grantee=0 then 'PUBLIC' else quote_ident(pg_get_userbyid(grantee)) end;
      execute format('revoke all on %s %s from %s',
        case when object_row.kind='f' then 'function' else 'table' end,object_row.signature,recipient);
    end loop;
  end loop;
end
$reference_acl$;
