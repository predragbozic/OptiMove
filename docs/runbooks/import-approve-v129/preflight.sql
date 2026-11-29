begin read only;
do $pin$ begin
if (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.lock_gpexe_import_approver(uuid,uuid)')) is distinct from '09b80cfea087b2c0e7aba47284010412'
  or (select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_import_approval()')) is distinct from 'febf8070345d1983e4c3bf1addec96c9'
  or not exists (select from pg_trigger where tgrelid='training_load.gpexe_import_approvals'::regclass and tgfoid=to_regprocedure('training_load.validate_gpexe_import_approval()') and tgenabled='O')
  or ((select md5(string_agg(pg_get_triggerdef(oid), E'\n' order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_import_approvals'::regclass)='a57ec50b5b0f5dd3fb99175d30275e6b') is distinct from true
  or ((select md5(prosrc) from pg_proc where oid=to_regprocedure('training_load.validate_gpexe_track_choice()'))='909c3c79b14b7bf95992240e2058c39f' and (select md5(string_agg(pg_get_triggerdef(oid)||':'||tgenabled::text,chr(10) order by tgname)) from pg_trigger where not tgisinternal and tgrelid='training_load.gpexe_track_choices'::regclass)='12e9382083be7ad54b443963f4de7394') is distinct from true
then raise exception 'Existing Imports authority catalog changed'; end if;
if ((exists (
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
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_import_approvals'::regclass))='c964a4de951693536ba8310f21b4c4e8') is true and
    (select md5(prosrc) from pg_proc where oid='training_load.validate_gpexe_track_choice()'::regprocedure)='909c3c79b14b7bf95992240e2058c39f'
    and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.gpexe_track_choices'::regclass))='12e9382083be7ad54b443963f4de7394') is distinct from true then
  raise exception 'Imports v129 requires its exact v128 catalog and a compatible migrator role';
end if;
end $pin$;
select exists(select from public.schema_migrations where migration_name='migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql' and checksum='b243f382ef3d189906693f215fda3fe25a7763725304bc1ed25759bc5b1fb8c6') and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_' and migration_name>'migrations_v2/202612301000_training_load_v128_import_check_link_bridge.sql') as exact_previous, not public.permission_word_honoured('import.approve') as permission_unstaged,
  to_regclass('training_load.import_approve_scope_witness') is null as witness_absent,
  to_regprocedure('training_load.import_approve_scope_track_right(uuid,uuid,text,boolean)') is null
    and to_regprocedure('training_load.import_approve_scope_track_inserted()') is null as track_helpers_absent;
commit;
