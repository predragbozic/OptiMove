-- Fixed criteria share the reference version lifecycle and its immutable published snapshots.
alter table training_load.dashboard_reference_versions
  add column fixed_thresholds jsonb not null default '{}'::jsonb
    check (jsonb_typeof(fixed_thresholds)='object' and octet_length(fixed_thresholds::text)<=60000);

create or replace function training_load.mutate_dashboard_reference(p_actor uuid,p_club uuid,p_request uuid,p_hash text,p_table uuid,p_revision integer,p_action text,p_payload jsonb)
returns jsonb language plpgsql as $$
declare t training_load.dashboard_reference_tables; v uuid; receipt jsonb; prior training_load.dashboard_reference_requests;
 x jsonb; n integer; basis text;
begin
 perform pg_advisory_xact_lock(hashtextextended('dashboard-reference:'||p_actor::text||':'||p_request::text,0));
 basis=training_load.source_metric_actor_basis(p_actor,p_club);
 if basis is null or p_club is null then raise exception using errcode='42501',message='notFound'; end if;
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_request is null or p_action is null or p_action not in ('create','draft','publish','archive') or (p_action<>'create' and (p_revision is null or p_revision<1)) then raise exception using errcode='23514',message='invalidRequest'; end if;
 select * into prior from training_load.dashboard_reference_requests where actor_id=p_actor and request_id=p_request;
 if found then
  if prior.request_hash<>p_hash then raise exception using errcode='23514',message='requestIdReused'; end if;
  if prior.club_id<>p_club or not exists(select 1 from training_load.dashboard_reference_tables where id=prior.table_id and club_id=p_club) then raise exception using errcode='42501',message='notFound'; end if;
  return prior.receipt;
 end if;
 perform set_config('optimove.reference_writer',txid_current()::text,true);
 if p_action='create' then
  perform pg_advisory_xact_lock(hashtextextended('reference-club-limit:'||p_club::text,0));
  if (select count(*) from training_load.dashboard_reference_tables where club_id=p_club and not archived)>=100 then raise exception using errcode='23514',message='referenceTableLimit'; end if;
  insert into training_load.dashboard_reference_tables(club_id,name,created_by) values(p_club,p_payload->>'name',p_actor) returning * into t;
  insert into training_load.dashboard_reference_versions(table_id,version,created_by) values(t.id,1,p_actor) returning id into v;
 else
  select * into t from training_load.dashboard_reference_tables where id=p_table and club_id=p_club for update;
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
