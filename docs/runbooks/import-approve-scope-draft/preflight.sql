-- UNNUMBERED DRAFT. Resolve all @@ tokens against the actual previous build before any release.
begin read only;
do $pin$ begin
if (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.lock_gpexe_import_approver(uuid,uuid)')) is distinct from '@@PREVIOUS_RIGHT_MD5@@'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()')) is distinct from '@@PREVIOUS_AUDIT_MD5@@'
  or not exists (select from pg_trigger where tgrelid='training_load.gpexe_import_approvals'::regclass and tgfoid=to_regprocedure('training_load.validate_gpexe_import_approval()') and tgenabled='O')
  or ((select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='@@PREVIOUS_TRIGGER_CATALOG_MD5@@') is distinct from true
  or ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='@@PREVIOUS_TRACK_MD5@@' and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass)='@@PREVIOUS_TRACK_TRIGGER_CATALOG_MD5@@') is distinct from true
then raise exception 'Existing Imports authority catalog changed'; end if;
end $pin$;
select exists(select from public.schema_migrations where migration_name='@@PREVIOUS_NAME@@' and checksum='@@PREVIOUS_SHA256@@') and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'@@PREVIOUS_NAME@@') as exact_previous, not public.permission_word_honoured('import.approve') as permission_unstaged,
  to_regclass('training_load.import_approve_scope_witness') is null as witness_absent,
  to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)') is null
    and to_regprocedure('training_load.import_approve_scope_track_inserted()') is null as track_helpers_absent;
commit;
