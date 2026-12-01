-- Run against the confirmed target before applying v139.
begin read only;
set local lock_timeout='5s';
set local statement_timeout='15s';
set local search_path=pg_catalog, public;
do $gate$
begin
  if not exists (select from public.schema_migrations
    where migration_name='migrations_v2/202701091000_messages_v138_admission_prepared.sql'
      and checksum='fefebf8767bfd1cb5f36908de59af18867984059f2689a22a6a4cda0f9e4a0a5') then
    raise exception 'The exact v138 predecessor is missing';
  end if;
  if exists (select from public.schema_migrations
    where migration_name>'migrations_v2/202701091000_messages_v138_admission_prepared.sql') then
    raise exception 'v138 must be the latest migration before v139';
  end if;
  if not exists (
    select from pg_constraint c
    where c.conrelid='training_load.dashboard_widget_series'::regclass
      and c.conname='dashboard_widget_series_analytical_aggregation_check'
      and c.contype='c' and c.convalidated and not c.connoinherit
      and regexp_replace(pg_get_constraintdef(c.oid), '::(character varying|text)(\[\])?|[()[:space:]]', '', 'g')
        = 'CHECKanalytical_aggregation=ANYARRAY[''sum'',''avg'',''max'',''last'',''none'',''ratio'']'
  ) then
    raise exception 'The dashboard analytical aggregation CHECK does not match the v138 predecessor';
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
end;
$gate$;
select true as v139_preflight_ok;
commit;
