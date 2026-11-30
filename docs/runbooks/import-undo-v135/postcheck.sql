begin read only;
set local search_path=pg_catalog;

select
  exists (select from public.schema_migrations
    where migration_name='migrations_v2/202701061000_training_load_v135_import_undo_activation.sql'
      and checksum='ae69b538f132092bda3ebb6d0b31dff19a0794eaceff7120f8287362fb50644d') as exact_migration,
  exists (select from training_load.import_undo_activation_receipt where singleton
    and previous_live_build='330575fdba3036c913c6041c2f87c46d60be2125'
    and evidence_sha256='81796a6a7368a422f394c20a1767f0ee5fceade26b73576f20e072fdfb0b2945') as activation_receipt,
  exists (select from training_load.import_undo_cutover_state where singleton and phase='active' and retired_legacy)
    and exists (select from training_load.import_undo_scope_phase() where contract_version=1 and active)
    and exists (select from training_load.imports_club_policy_undo_stage() where contract_version=1 and management_ready and undo_active)
    as active_with_legacy_retired,
  public.permission_word_honoured('import.undo') and public.permission_word_honoured('import.approve') as both_words_active,
  (select count(*)=2 and bool_and(tgenabled='O') from pg_trigger
    where tgrelid='training_load.import_undo_activation_receipt'::regclass and not tgisinternal) as receipt_guards_enabled,
  (select count(*)=1 from training_load.import_undo_activation_seed where layer='role')
  and not exists (select from training_load.import_undo_activation_seed s where
    (s.layer='role' and not exists (select from public.permission_role_items i where i.role_id=s.id and i.permission_word='import.undo'))
    or (s.layer='version' and not exists (select from public.permission_club_role_version_items i where i.version_id=s.id and i.permission_word='import.undo'))
    or (s.layer='custom' and not exists (select from public.permission_custom_role_items i where i.custom_role_id=s.id and i.permission_word='import.undo'))) as exact_layers_seeded;
commit;
