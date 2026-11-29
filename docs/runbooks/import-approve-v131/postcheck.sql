select
  exists(select from public.schema_migrations where
    migration_name='migrations_v2/202701021000_training_load_v131_import_approve_closed_fence.sql'
    and checksum='8fef1bb3d7949ce86011e705e652576f10604ebc1d4fe253853147fc072fa175') as exact_installer,
  not public.permission_word_honoured('import.approve') and not public.permission_word_honoured('import.undo')
    and (select not management_ready and not approve_active from training_load.imports_club_policy_stage()) as permissions_closed,
  (select count(*)=1 and bool_and(singleton and revision=0 and not active and not legacy_retired)
   from training_load.imports_approve_phase_v131)
    and not exists(select from training_load.imports_approve_phase_requests_v131) as unused_closed_phase,
  to_regprocedure('training_load.apply_imports_approve_transition_v131(uuid,text,text,bigint,boolean)') is null
    and to_regprocedure('training_load.lock_imports_approve_transition_v131()') is null as no_callable_opener,
  not exists(select from pg_class c cross join lateral aclexplode(c.relacl) a
    where c.oid in ('training_load.imports_approve_phase_v131'::regclass,
      'training_load.imports_approve_phase_requests_v131'::regclass) and a.grantee<>c.relowner) as private_phase_and_audit,
  not exists(select from (values
    ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','5258cff795b00ad275e2c1bb84d2623e'),
    ('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','6fae1b315241e3c3069ed684ee6a05ce'),
    ('training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)','f1d16d3bb874b2e815bfe955f653b892'),
    ('training_load.imports_club_policy_stage()','732f199189637d23c32990e4192a23a9'),
    ('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)','d0aed80b373eccd487bd22637b3e667a'),
    ('training_load.lock_imports_approve_write_phase_v131()','c0a84372d95aade4dc08ff6e30ce4a4a'),
    ('training_load.guard_imports_approve_phase_v131()','474677aacd13c4695e1e86a473182284')
  ) pinned(signature,body) left join pg_proc fn on fn.oid=to_regprocedure(pinned.signature)
    where md5(fn.prosrc) is distinct from pinned.body or fn.proowner is distinct from current_user::regrole::oid) as exact_installed_functions,
  ((select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_import_approvals'::regclass)='c964a4de951693536ba8310f21b4c4e8'
and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid='training_load.gpexe_track_choices'::regclass)='0e6f1cce5dd899d5a0e54d3051cf7409'
and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='58bd0be2e3e5216f686addbc880c3fb8') as journal_triggers_exact,
  (exists(select from pg_proc p where p.oid=to_regprocedure('training_load.imports_club_policy_approval_status(uuid,text,uuid,uuid,text,uuid)')
  and p.proowner=current_user::regrole::oid and p.prosecdef and p.provolatile='v' and p.proconfig=array['search_path=pg_catalog']
  and not exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee<>p.proowner)
  and not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,p.oid,'EXECUTE')))) as status_private;
