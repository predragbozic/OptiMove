set local search_path=pg_catalog,public;
select
  exists(select from public.schema_migrations
    where migration_name='migrations_v2/202701031000_training_load_v132_import_approve_activation.sql'
      and checksum='b01711aa828a087ee3a404d29f72af4875f6d48d367b5528bd4de4d3594f69f5')
  and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
    and migration_name>'migrations_v2/202701031000_training_load_v132_import_approve_activation.sql') as registry_exact,
  public.permission_word_honoured('import.undo') is false and public.permission_word_honoured('import.approve') is true
    and not exists(select from pg_proc where pronamespace='training_load'::regnamespace
      and starts_with(proname::text,'import_undo_scope_'))
    and to_regclass('training_load.import_undo_scope_use') is null
    and to_regclass('training_load.import_undo_scope_witness') is null as undo_closed_uninstalled,
  not exists (
    select from (values
      ('training_load.lock_gpexe_session_undo_right(uuid,uuid)','615ac75ce8c7add4094a35d0cf85f00a','393b146f691d57c5f9a0f8a2ba5b86d5',0),
      ('training_load.undo_imported_session(uuid,uuid,uuid,uuid,text,uuid,text,text)','d37e017839814a1c95531dbba35cfd66','bbd8ab67934609b1f8cf16ff2904ceb6',3),
      ('training_load.validate_import_deletion_log_v60()','f00bd8533daef19560b07704c87fd4e2','73a3b48bc7bdb5396d25878d4fe56e6a',0)
    ) expected(signature,body,ddl,defaults)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature)
    where p.oid is null or md5(p.prosrc) is distinct from expected.body
       or md5(pg_get_functiondef(p.oid)) is distinct from expected.ddl
       or p.proowner is distinct from (select oid from pg_roles where rolname=current_user)
       or p.prosecdef or p.provolatile<>'v' or p.proconfig is not null or p.pronargdefaults<>expected.defaults
  ) as exact_legacy_functions_and_owner,
  exists(select from pg_proc where oid=to_regprocedure('public.permission_club_module_closed(uuid,text)')
    and md5(prosrc)='1ddbaf5d0eca6e9ec8656cd9fb43067c') as effective_ceiling_exact,
  exists (
    select from pg_trigger where tgrelid='training_load.import_deletion_log'::regclass and not tgisinternal
    having count(*)=3 and bool_and(tgenabled='O') and
    md5(string_agg(pg_get_triggerdef(oid)||'|'||tgenabled::text,chr(10) order by tgname))='660d8cdd733f55c798fc3ae49b77985f'
  ) as exact_legacy_guards;
