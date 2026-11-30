begin read only;
set local search_path=pg_catalog;
select exists (select from public.schema_migrations where migration_name='migrations_v2/202701051000_training_load_v134_import_undo_roles_closed.sql' and checksum='7b4292fb8b2eb8e7ed0fa19e1a001e1e9d23ca56301e6bdf89bcd846cc8c8311') as migration_recorded,
  not exists (
  select from (values
    ('public.permission_club_role_version_items_guard()','32a0db8fa72c81877e5eba6febe28ed0','708db9bcdb011aa90a82c54b0e1c2189'),
    ('public.permission_club_role_versions_complete()','ed5116fb88ee5c14622db5b9acc0b83b','f3cb08b031aa52a1e21fb4538e243be3'),
    ('public.permission_custom_role_items_guard()','83710ff8548f7c6b34223ee949dae46a','317a3a4f7470c4f18a06cb164fcbbf4f'),
    ('public.permission_custom_roles_complete()','8fc62b0b814d417f9e504b62333808b1','9e968bb77244641e83b09f8a56a5bf00'),
    ('public.permission_import_undo_protected_native_custom(uuid)','0edd2847cb37db09ba93df4cc9cb4f48','7ccae4195958da4679de583bd9a320b5'),
    ('public.permission_import_undo_protected_team_role(uuid)','706951ad434b2364f5a660d166c2cb81','803a43f0ae4d7eb28fa6fd8e89b9f19f'),
    ('training_load.import_undo_cutover_keep()','97a48f76a2b64f44866ebd080f95bece','44833ca626dda78c7977b2ff0b3b0d30'),
    ('training_load.import_undo_legacy_journal_fence(text)','03ead18f7d12e4cef223492af00d382d','64c42bc40ed81b870dd43dfe0533b18e'),
    ('training_load.import_undo_scope_audit_right(uuid,uuid,uuid)','96822cff29691d34d975b5eb5748b442','0230c4185b1415a34f8f8ee48bbfeda8'),
    ('training_load.import_undo_scope_authority(uuid,uuid,uuid,text,uuid,text)','eaae225c1d1a05e02131038f6082407e','5278f98f74752d373e8e8b57b7d4b475'),
    ('training_load.import_undo_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text)','c0adf69fde5d8d933e2737d8419617cf','a8a0a7381a2ad4e50cc6366f40d9efa2'),
    ('training_load.imports_club_policy_undo_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)','e3dae3792e812dc62e26916bd2c6cecf','b0cc056f30351d0f4e8eb802126594f1'),
    ('training_load.imports_club_policy_undo_projection(uuid,uuid,text)','667f08d0c6fc560dc4e99cbc40ee5b56','2121a37f0cb7a705a06010160107789d'),
    ('training_load.imports_club_policy_undo_proof(uuid,text,uuid,uuid,uuid,boolean)','a6c21c37cf975b51a2b99cf41764a42f','a6580883814c5a94e0b8963201467dfc'),
    ('training_load.imports_club_policy_undo_read(uuid,text,uuid,uuid,uuid,boolean)','aecd2a82db93a6e39bdac360570c0f4d','101a887341a38a9e66286fa5591f15e4'),
    ('training_load.imports_club_policy_undo_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)','c07c7fb62b48fe1c120504e3209b42c9','362fbe6491804cf9dfa7497bbc6d9a1b'),
    ('training_load.imports_club_policy_undo_stage()','88f7115b0905c6b9cbf075eca5e4588a','369a6d6d585937b1b6c1568cede7b208'),
    ('training_load.imports_club_policy_undo_status(uuid,text,uuid,uuid,text,uuid)','1371277ff43dab92d7a3fd8995eba713','8c7cbbf22f85cd939490239aaed78e1e'),
    ('training_load.imports_club_undo_allowed(uuid,uuid,uuid)','e4790f98b5e2d014e8f1c9d505da564f','e09612c391f450f593ce0e80afb6ecdb'),
    ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','ebf97a8d0fbb1c2eed28c87761820dea','d3044bafe1461456efe2c24cb2178891')
  ) expected(signature,body,ddl)
  left join pg_proc p on p.oid=to_regprocedure(expected.signature)
  where md5(p.prosrc) is distinct from expected.body
    or md5(pg_get_functiondef(p.oid)) is distinct from expected.ddl
    or p.proowner is distinct from current_user::regrole::oid
) as bodies_match,
  (exists (select from training_load.import_undo_cutover_state where singleton and phase='closed' and not retired_legacy)
  and exists (select from training_load.imports_club_policy_undo_stage() where not management_ready and not undo_active and contract_version=1)
  and exists (select from pg_constraint where conrelid='training_load.import_undo_cutover_state'::regclass and conname='import_undo_cutover_closed' and convalidated)
  and exists (select from pg_constraint where conrelid='training_load.imports_club_exception'::regclass and conname='imports_club_exception_undo_closed' and convalidated)
  and public.permission_word_honoured('import.approve')
  and not public.permission_word_honoured('import.undo')) is true as activation_closed,
  (select count(*)=2 and bool_and(tgenabled='O') from pg_trigger
    where tgrelid='training_load.import_undo_cutover_state'::regclass and not tgisinternal) as phase_guards_enabled,
  not exists (select from training_load.imports_club_exception where undo_denied)
    and not exists (select from training_load.imports_club_exception_audit where operation<>'approve')
    and not exists (select from training_load.imports_club_policy_requests where operation<>'approve') as undo_policy_unused;
commit;
