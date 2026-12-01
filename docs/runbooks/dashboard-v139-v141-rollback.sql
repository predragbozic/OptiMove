begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog, public;
do $gate$
begin
  if not pg_try_advisory_xact_lock(822026) then
    raise exception 'Migration lock is already held';
  end if;
  lock table public.schema_migrations, training_load.dashboard_widget_series, training_load.dashboard_reference_versions,
    training_load.dashboard_reference_columns in access exclusive mode;
  if exists (select from (values
    ('migrations_v2/202701091000_messages_v138_admission_prepared.sql','fefebf8767bfd1cb5f36908de59af18867984059f2689a22a6a4cda0f9e4a0a5'),
    ('migrations_v2/202701101000_training_load_v139_dashboard_minimum.sql','9ef591f0ed43fb776f6eecb1a820087b78792d755c85eb219333ce1a5a7010b7'),
    ('migrations_v2/202701111000_training_load_v140_dashboard_fixed_thresholds.sql','172bb2810d0bfdfc4a749ac26c65a2b4ad87236135d1345d3e847b16fd2f626c'),
    ('migrations_v2/202701121000_training_load_v141_dashboard_reference_minimum.sql','71ff98c367bca921937ef452483d469a0806ba77a25458589ce10040f77fe0ea')
  ) expected(name, hash) left join public.schema_migrations actual on actual.migration_name=expected.name where actual.checksum is distinct from expected.hash)
    or (select count(*) from public.schema_migrations where migration_name >= 'migrations_v2/202701091000_messages_v138_admission_prepared.sql') <> 4 then
    raise exception 'Unexpected v138 through v141 migration suffix';
  end if;
  if not exists (select from information_schema.columns where table_schema='training_load' and table_name='dashboard_reference_versions'
    and column_name='fixed_thresholds' and udt_name='jsonb' and is_nullable='NO' and column_default='''{}''::jsonb') then
    raise exception 'Unexpected Dashboard fixed thresholds column';
  end if;
  if not exists (
    select from pg_constraint c
    where c.conrelid='training_load.dashboard_widget_series'::regclass
      and c.conname='dashboard_widget_series_analytical_aggregation_check' and c.contype='c' and c.convalidated and not c.connoinherit
      and regexp_replace(pg_get_constraintdef(c.oid), '::(character varying|text)(\[\])?|[()[:space:]]', '', 'g')
        = 'CHECKanalytical_aggregation=ANYARRAY[''sum'',''avg'',''min'',''max'',''last'',''none'',''ratio'']'
  ) then
    raise exception 'Unexpected Dashboard CHECK for analytical_aggregation';
  end if;
  if not exists (
    select from pg_constraint c
    where c.conrelid='training_load.dashboard_reference_columns'::regclass
      and c.conname='dashboard_reference_columns_aggregation_check' and c.contype='c' and c.convalidated and not c.connoinherit
      and regexp_replace(pg_get_constraintdef(c.oid), '::(character varying|text)(\[\])?|[()[:space:]]', '', 'g')
        = 'CHECKaggregation=ANYARRAY[''sum'',''avg'',''min'',''max'',''last'',''none'',''ratio'']'
  ) then
    raise exception 'Unexpected Dashboard CHECK for aggregation';
  end if;
  if not exists (
    select from pg_constraint c
    where c.conrelid='training_load.dashboard_reference_versions'::regclass
      and c.conname='dashboard_reference_versions_fixed_thresholds_check' and c.contype='c' and c.convalidated and not c.connoinherit
      and regexp_replace(pg_get_constraintdef(c.oid), '::(character varying|text)(\[\])?|[()[:space:]]', '', 'g')
        = 'CHECKjsonb_typeoffixed_thresholds=''object''ANDoctet_lengthfixed_thresholds<=60000'
  ) then
    raise exception 'Unexpected Dashboard CHECK for fixed_thresholds';
  end if;
  if not exists (
    select from pg_trigger t join pg_proc p on p.oid=t.tgfoid
    where t.tgrelid='training_load.dashboard_widget_series'::regclass
      and t.tgname='dashboard_widget_series_validate_aggregation_type_compat'
      and t.tgfoid=to_regprocedure('training_load.dashboard_widget_series_validate_aggregation_type_compat()')
      and t.tgenabled='O' and t.tgtype=23 and not t.tgisinternal and t.tgqual is null and t.tgnargs=0
      and t.tgattr::text=(
        select string_agg(a.attnum::text, ' ' order by cols.ordinality)
        from unnest(array['metric_definition_id','built_in_series_key','analytical_aggregation'])
          with ordinality as cols(name, ordinality)
        join pg_attribute a on a.attrelid=t.tgrelid and a.attname=cols.name and not a.attisdropped
      )
      and md5(p.prosrc)='259f15ee79a08434b0439ebd0a3daff4'
  ) then
    raise exception 'The dashboard numeric/type/ratio guard differs from the v79 contract';
  end if;
  if not exists (
    select from pg_proc p join pg_language l on l.oid=p.prolang
    where p.oid=to_regprocedure('training_load.mutate_dashboard_reference(uuid,uuid,uuid,text,uuid,integer,text,jsonb)')
      and l.lanname='plpgsql' and p.prorettype='jsonb'::regtype and p.provolatile='v'
      and not p.prosecdef and not p.proisstrict and p.proconfig is null
      and encode(sha256(convert_to(replace(p.prosrc, E'\r\n', E'\n'), 'UTF8')), 'hex')
        = '4de9801da987796ad11b12faa29ae04daae8cd463fe9e734fb8c009778d738b6'
  ) then
    raise exception 'Unexpected Dashboard function v140';
  end if;
  if not exists (
    select from pg_proc p join pg_language l on l.oid=p.prolang
    where p.oid=to_regprocedure('training_load.dashboard_reference_column_available(uuid,uuid,text,text,text)')
      and l.lanname='sql' and p.prorettype='boolean'::regtype and p.provolatile='s'
      and not p.prosecdef and not p.proisstrict and p.proconfig is null
      and encode(sha256(convert_to(replace(p.prosrc, E'\r\n', E'\n'), 'UTF8')), 'hex')
        = 'fde127feb7f360a07cc8e38447339092a244bf17e8164d9a60aab28af2181921'
  ) then
    raise exception 'Unexpected Dashboard function v141';
  end if;
  if exists(select from training_load.dashboard_reference_versions where fixed_thresholds <> '{}'::jsonb)
    or exists(select from training_load.dashboard_reference_columns where aggregation='min')
    or exists(select from training_load.dashboard_widget_series where analytical_aggregation='min') then
    raise exception 'Rollback refused: saved dashboard targets or Minimum';
  end if;
end;
$gate$;
create or replace function training_load.dashboard_reference_column_available(p_club uuid,p_definition uuid,p_unit text,p_aggregation text,p_level text) returns boolean language sql stable as $$
 select exists(select 1 from training_load.metric_definitions d join training_load.metric_definition_versions dv on dv.id=d.current_version_id
 where d.id=p_definition and d.state='active' and dv.value_type='numeric' and dv.unit is not distinct from p_unit
 and (d.owner_scope='system' or d.owner_scope='club' and d.owner_club_id=p_club)
 and not exists(select 1 from training_load.metric_definition_club_hides h where h.metric_definition_id=d.id and h.club_id=p_club and h.shown_at is null)
 and exists(select 1 from training_load.metric_definition_scope_capabilities c where c.metric_definition_id=d.id and c.scope_level=p_level)
 and case when dv.calculation->>'kind'='ratio' then p_aggregation in ('ratio','max','last','none') else p_aggregation in ('sum','avg','max','last','none') end)
$$;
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
  elsif p_action='publish' then
   if v is null or not exists(select 1 from training_load.dashboard_reference_cells where version_id=v) then raise exception using errcode='23514',message='referenceEmpty'; end if;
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
alter table training_load.dashboard_reference_columns drop constraint dashboard_reference_columns_aggregation_check,
  add constraint dashboard_reference_columns_aggregation_check check (aggregation in ('sum','avg','max','last','none','ratio'));
alter table training_load.dashboard_reference_versions drop column fixed_thresholds;
alter table training_load.dashboard_widget_series drop constraint dashboard_widget_series_analytical_aggregation_check,
  add constraint dashboard_widget_series_analytical_aggregation_check check (analytical_aggregation in ('sum','avg','max','last','none','ratio'));
delete from public.schema_migrations where migration_name in (
  'migrations_v2/202701101000_training_load_v139_dashboard_minimum.sql',
  'migrations_v2/202701111000_training_load_v140_dashboard_fixed_thresholds.sql',
  'migrations_v2/202701121000_training_load_v141_dashboard_reference_minimum.sql'
);
commit;
