begin read only;
select (select count(*)=1 from public.schema_migrations where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql' and checksum='b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e') as exact_registry, (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()'))='d194d06ce749ff65348b83cc9e2fb8b5' as audit_exact,
  (select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='a57ec50b5b0f5dd3fb99175d30275e6b' as historical_trigger_catalog_exact,
  (select count(*)=1 and bool_and(first_scoped_write_at is null) from training_load.import_approve_scope_use) and not exists(select from training_load.import_approve_scope_witness) as no_scoped_use,
  (select count(*)=3 and bool_and(tgenabled='O') from pg_trigger where not tgisinternal and tgrelid in ('training_load.import_approve_scope_use'::regclass,'training_load.import_approve_scope_witness'::regclass)) as local_triggers_enabled,
  not public.permission_word_honoured('import.approve') as permission_unstaged,
  (select count(*)=2 and bool_and(relrowsecurity) from pg_class where oid in ('training_load.import_approve_scope_use'::regclass,'training_load.import_approve_scope_witness'::regclass)) as store_rls,
  not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (has_table_privilege(r.oid,'training_load.import_approve_scope_witness','SELECT,INSERT,UPDATE,DELETE') or has_function_privilege(r.oid,'training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','EXECUTE'))) as api_private,
  ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='a11a2ab76528682aeafe610b003c86ff'
    and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname<>'gpexe_track_choices_scoped_use')='12e9382083be7ad54b443963f4de7394'
    and exists(select from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass and tgname='gpexe_track_choices_scoped_use' and tgtype=5 and tgenabled='O' and tgfoid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'))='48dc04d82138a322974e9382d4b8d8a3'
    and (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.import_approve_scope_track_inserted()'))='58bd0be2e3e5216f686addbc880c3fb8') as track_exact,
  not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (has_function_privilege(r.oid,'training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)','EXECUTE') or has_function_privilege(r.oid,'training_load.import_approve_scope_track_inserted()','EXECUTE'))) as track_private,
  ((exists (
  select from pg_proc p where p.oid=to_regprocedure('public.permission_word_honoured(text)') and md5(p.prosrc)='439322da5e9d1c759f59cfbe90074fc6')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('public.permission_club_module_closed(uuid,text)') and md5(p.prosrc)='1ddbaf5d0eca6e9ec8656cd9fb43067c')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)') and md5(p.prosrc)='50d042ff81721bf983da67521ee8f8bb')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('public.lock_club_ceiling(uuid[],text)') and md5(p.prosrc)='ee43ae057289f628c199efabf1160d27')
  and (select count(*)=2 and bool_and(not p.prosecdef and p.provolatile='v' and p.proconfig is null)
  from pg_proc p where p.oid in ('training_load.validate_gpexe_import_approval()'::regprocedure,'training_load.validate_gpexe_track_choice()'::regprocedure))
  and (select count(*)=2 and bool_and(p.proacl is null or not exists (
  select from aclexplode(p.proacl) a where a.grantee<>p.proowner and a.grantee<>0 and a.is_grantable))
  from pg_proc p where p.oid in ('training_load.validate_gpexe_import_approval()'::regprocedure,'training_load.validate_gpexe_track_choice()'::regprocedure))
  and exists (select from pg_roles where rolname=current_user and (rolsuper or not exists (
  select from pg_class c where c.oid in (
    'training_load.gpexe_import_approvals'::regclass,'training_load.gpexe_track_choices'::regclass)
    and not pg_has_role(current_user,c.relowner,'USAGE')) and not exists (
    select from pg_proc p where p.oid in ('training_load.validate_gpexe_import_approval()'::regprocedure,
      'training_load.validate_gpexe_track_choice()'::regprocedure) and not pg_has_role(current_user,p.proowner,'USAGE'))))
  and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_import_approvals'::regclass))='c964a4de951693536ba8310f21b4c4e8') is true
  and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass))='d5b2160668b437efcd19c85f0b5f0bc3'
  and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_track_choices'::regclass))='0e6f1cce5dd899d5a0e54d3051cf7409'
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text)') and md5(p.prosrc)='9c04913be8f081723fb36302c3c6a5cd')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_finish_command()') and md5(p.prosrc)='ef0c6abe8c541a202634357472177743')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)') and md5(p.prosrc)='72a23b0529cf45b272363563ee6f25a8')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_require_finish()') and md5(p.prosrc)='169c34c88467b64e1e27bb29341a3df1')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_immutable_use()') and md5(p.prosrc)='2a8303c0204cd9e142bb11174af90c3b')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)') and md5(p.prosrc)='48dc04d82138a322974e9382d4b8d8a3')
  and exists (
  select from pg_proc p where p.oid=to_regprocedure('training_load.import_approve_scope_track_inserted()') and md5(p.prosrc)='58bd0be2e3e5216f686addbc880c3fb8')) as exact_private_and_original_catalog,
  (not exists (
  select from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
  where c.oid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass) and a.grantee<>c.relowner
) and not exists (
  select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  where p.oid in ('training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure,'training_load.import_approve_scope_finish_command()'::regprocedure,'training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)'::regprocedure,'training_load.import_approve_scope_require_finish()'::regprocedure,'training_load.import_approve_scope_immutable_use()'::regprocedure,'training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'::regprocedure,'training_load.import_approve_scope_track_inserted()'::regprocedure) and a.grantee<>p.proowner
) and not exists (
  select from pg_attribute a where a.attrelid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass) and a.attnum>0 and a.attacl is not null
) and not exists (
  select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (
    exists(select from pg_class c where c.oid in ('training_load.import_approve_scope_witness'::regclass,'training_load.import_approve_scope_use'::regclass) and
     has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
    or exists(select from pg_proc p where p.oid in ('training_load.import_approve_scope_begin(uuid,uuid,uuid,uuid,text,uuid,text,text)'::regprocedure,'training_load.import_approve_scope_finish_command()'::regprocedure,'training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)'::regprocedure,'training_load.import_approve_scope_require_finish()'::regprocedure,'training_load.import_approve_scope_immutable_use()'::regprocedure,'training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)'::regprocedure,'training_load.import_approve_scope_track_inserted()'::regprocedure) and has_function_privilege(r.oid,p.oid,'EXECUTE'))
  )
)) as full_private_acl;
commit;
