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
  if not exists (select from information_schema.columns where table_schema='training_load' and table_name='dashboard_reference_versions' and column_name='fixed_thresholds' and udt_name='jsonb' and is_nullable='NO')
    or (select count(*) from pg_constraint where convalidated and pg_get_constraintdef(oid) like '%''min''%' and ((conrelid='training_load.dashboard_widget_series'::regclass and conname='dashboard_widget_series_analytical_aggregation_check') or (conrelid='training_load.dashboard_reference_columns'::regclass and conname='dashboard_reference_columns_aggregation_check'))) <> 2
    or not exists (select from pg_proc where oid=to_regprocedure('training_load.mutate_dashboard_reference(uuid,uuid,uuid,text,uuid,integer,text,jsonb)') and prosrc like '%referenceDraftNeedsRefresh%') then
    raise exception 'Unexpected Dashboard schema';
  end if;
end;
$gate$;
select true as dashboard_postcheck_ok;
commit;
