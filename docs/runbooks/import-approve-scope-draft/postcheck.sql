-- UNNUMBERED DRAFT. Resolve all @@ tokens against the actual previous build before any release.
begin read only;
select (select count(*)=1 from public.schema_migrations where migration_name='@@THIS_NAME@@' and checksum='@@THIS_SHA256@@') as exact_registry, (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()'))='@@SCOPED_AUDIT_MD5@@' as audit_exact,
  (select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='@@PREVIOUS_TRIGGER_CATALOG_MD5@@' as historical_trigger_catalog_exact,
  (select count(*)=1 and bool_and(first_scoped_write_at is null) from training_load.import_approve_scope_use) and not exists(select from training_load.import_approve_scope_witness) as no_scoped_use,
  (select count(*)=3 and bool_and(tgenabled='O') from pg_trigger where not tgisinternal and tgrelid in ('training_load.import_approve_scope_use'::regclass,'training_load.import_approve_scope_witness'::regclass)) as local_triggers_enabled,
  not public.permission_word_honoured('import.approve') as permission_unstaged,
  (select count(*)=2 and bool_and(relrowsecurity) from pg_class where oid in ('training_load.import_approve_scope_use'::regclass,'training_load.import_approve_scope_witness'::regclass)) as store_rls,
  not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (has_table_privilege(r.oid,'training_load.import_approve_scope_witness','SELECT,INSERT,UPDATE,DELETE') or has_function_privilege(r.oid,'training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','EXECUTE'))) as api_private,
  ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='@@SCOPED_TRACK_MD5@@'
    and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname<>'gpexe_track_choices_scoped_use')='@@PREVIOUS_TRACK_TRIGGER_CATALOG_MD5@@'
    and exists(select from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname='gpexe_track_choices_scoped_use' and tgtype=5 and tgenabled='O' and tgfoid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'))='@@TRACK_RIGHT_MD5@@'
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='@@TRACK_INSERTED_MD5@@') as track_exact,
  not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (has_function_privilege(r.oid,'training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','EXECUTE') or has_function_privilege(r.oid,'training_load.import_approve_scope_track_inserted()','EXECUTE'))) as track_private;
commit;
