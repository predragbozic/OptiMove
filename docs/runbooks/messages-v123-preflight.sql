-- Read-only preview for the unnumbered, closed Messages schema draft.
begin read only;
set local statement_timeout='3s';
do $registry$
begin
  if not exists (select from public.schema_migrations where
    migration_name='migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql'
    and checksum='5305f20ae0c33aef85fe5defef8853735b3117faefb6f13d0c49d18f5dd3421d')
    or exists (select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name > 'migrations_v2/202612241000_training_load_v122_sources_provider_platform_basis.sql')
  then raise exception 'Closed Messages scope requires the exact v122 registry'; end if;
end
$registry$;
select to_regnamespace('messages_staff') is null as schema_absent,
  (select count(*)=0 from pg_trigger where not tgisinternal and tgrelid='public.message_conversations'::regclass) as conversation_triggers_exact,
  not exists(select from public.message_conversations where source_type='staff_scoped') as marker_absent;
commit;
