-- Read-only preview for the unnumbered, closed Messages schema draft.
begin read only;
set local statement_timeout='3s';
select to_regnamespace('messages_staff') is null as schema_absent,
  not exists(select from public.message_conversations where source_type='staff_scoped') as marker_absent;
commit;
