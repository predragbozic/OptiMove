begin read only;
set local lock_timeout='5s';
set local statement_timeout='30s';
set local search_path=pg_catalog, public;
do $gate$
begin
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
end;
$gate$;
select true as dashboard_postcheck_ok;
commit;
