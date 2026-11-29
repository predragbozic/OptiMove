-- UNNUMBERED DRAFT. Resolve all @@ tokens against the actual previous build before any release.
begin;
set local lock_timeout='5s';
do $migration$ begin
 if not pg_try_advisory_xact_lock(822026) then raise exception 'Migrator busy'; end if;
end $migration$;
lock table training_load.gpexe_import_approvals, training_load.gpexe_track_choices in access exclusive mode nowait;
lock table training_load.import_approve_scope_use, training_load.import_approve_scope_witness in access exclusive mode nowait;
do $down$ begin
 if not ((select count(*)=1 from public.schema_migrations where migration_name='@@THIS_NAME@@' and checksum='@@THIS_SHA256@@')) or exists(select from public.schema_migrations where migration_name<>'@@THIS_NAME@@' and migration_name ~ '^migrations_v2/[0-9]{12}_' and (migration_name>'@@THIS_NAME@@' or applied_at >= (select applied_at from public.schema_migrations where migration_name='@@THIS_NAME@@'))) then raise exception 'Imports rollback registry changed'; end if;
 if ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()'))='@@SCOPED_AUDIT_MD5@@') is distinct from true or ((select count(*)=1 and bool_and(first_scoped_write_at is null) from training_load.import_approve_scope_use) and not exists(select from training_load.import_approve_scope_witness)) is distinct from true or ((select count(*)=3 and bool_and(tgenabled='O') from pg_trigger where not tgisinternal and tgrelid in ('training_load.import_approve_scope_use'::regclass,'training_load.import_approve_scope_witness'::regclass))) is distinct from true or not (not public.permission_word_honoured('import.approve')) then raise exception 'Imports rollback requires untouched inactive scope'; end if;
 if ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='@@SCOPED_TRACK_MD5@@'
    and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname<>'gpexe_track_choices_scoped_use')='@@PREVIOUS_TRACK_TRIGGER_CATALOG_MD5@@'
    and exists(select from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname='gpexe_track_choices_scoped_use' and tgtype=5 and tgenabled='O' and tgfoid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'))='@@TRACK_RIGHT_MD5@@'
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='@@TRACK_INSERTED_MD5@@') is distinct from true then raise exception 'Imports track scope catalog changed'; end if;
end $down$;
drop trigger gpexe_track_choices_scoped_use on training_load.gpexe_track_choices;
@@PREVIOUS_TRACK_DDL@@
@@PREVIOUS_AUDIT_DDL@@
do $pin$ begin
if (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.lock_gpexe_import_approver(uuid,uuid)')) is distinct from '@@PREVIOUS_RIGHT_MD5@@'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()')) is distinct from '@@PREVIOUS_AUDIT_MD5@@'
  or not exists (select from pg_trigger where tgrelid='training_load.gpexe_import_approvals'::regclass and tgfoid=to_regprocedure('training_load.validate_gpexe_import_approval()') and tgenabled='O')
  or ((select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='@@PREVIOUS_TRIGGER_CATALOG_MD5@@') is distinct from true
  or ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='@@PREVIOUS_TRACK_MD5@@' and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass)='@@PREVIOUS_TRACK_TRIGGER_CATALOG_MD5@@') is distinct from true
then raise exception 'Existing Imports authority catalog changed'; end if;
end $pin$;
drop function training_load.import_approve_scope_track_inserted();
drop function training_load.import_approve_scope_track_right(uuid,uuid,text,boolean);
drop function training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean);
drop function training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text);
drop function training_load.import_approve_scope_finish_command();
drop table training_load.import_approve_scope_witness;
drop table training_load.import_approve_scope_use;
drop function training_load.import_approve_scope_require_finish();
drop function training_load.import_approve_scope_immutable_use();
delete from public.schema_migrations where migration_name='@@THIS_NAME@@' and checksum='@@THIS_SHA256@@';
commit;
