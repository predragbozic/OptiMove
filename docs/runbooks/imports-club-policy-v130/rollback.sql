begin;
set local search_path=pg_catalog, public;
set local lock_timeout='5s';
do $lock$ begin
  if not pg_try_advisory_xact_lock(822026) then raise exception 'Migrator busy'; end if;
end $lock$;
lock table training_load.imports_club_exception, training_load.imports_club_exception_audit, training_load.imports_club_policy_requests in access exclusive mode nowait;
do $verify$ begin
  if ((select count(*)=1 from public.schema_migrations where migration_name='migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql' and checksum='433865d4f50e9f1e41f1a988b86a5d3a32d3d7d437b6ceca48f122dba6848e83')
   and not exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
      and migration_name<>'migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql' and (migration_name>'migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql' or applied_at>=(select applied_at from public.schema_migrations where migration_name='migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql')))) is distinct from true then
    raise exception 'Club Imports v130 rollback refused: registry changed';
  end if;
  if ((select md5(string_agg(p.oid::regprocedure::text||':'||md5(pg_get_functiondef(p.oid)),chr(10) order by p.oid::regprocedure::text))
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='training_load'
    and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_')))='82d80f30cc4aa2389c26943f0259481c'
   and (select md5(string_agg(pg_get_triggerdef(g.oid)||':'||g.tgenabled::text,chr(10) order by g.tgrelid::regclass::text,g.tgname))
  from pg_trigger g where not g.tgisinternal and g.tgrelid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass))='700a9c40f0eba9dc89bf1288808f7e2c'
   and (select md5(string_agg(c.conname||':'||pg_get_constraintdef(c.oid)||':'||c.convalidated::text,chr(10) order by c.conrelid::regclass::text,c.conname))
  from pg_constraint c where c.conrelid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass))='bd7562247af138a92c91311bcd41d000'
   and (select md5(string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull::text||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),chr(10) order by a.attrelid::regclass::text,a.attnum))
  from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
  where a.attnum>0 and not a.attisdropped and a.attrelid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass))='6812d0eff2634383e12205cbf41d2ebe') is distinct from true or ((select count(*)=3 and bool_and(relrowsecurity and pg_get_userbyid(relowner)=current_user) from pg_class where oid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass))
   and (select count(*)=9 and bool_and(pg_get_userbyid(proowner)=current_user) from pg_proc where oid in ('training_load.imports_club_policy_stage()'::regprocedure,'training_load.imports_club_exception_keep_audit()'::regprocedure,'training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)'::regprocedure,'training_load.imports_club_policy_proof(uuid,text,uuid,uuid,uuid,boolean)'::regprocedure,'training_load.imports_club_policy_live_session(uuid)'::regprocedure,'training_load.imports_club_policy_projection(uuid,uuid,text)'::regprocedure,'training_load.imports_club_policy_read(uuid,text,uuid,uuid,uuid,boolean)'::regprocedure,'training_load.imports_club_policy_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)'::regprocedure,'training_load.imports_club_policy_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)'::regprocedure))
   and not exists(select from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    where c.oid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass) and a.grantee<>c.relowner)
   and not exists(select from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid in ('training_load.imports_club_policy_stage()'::regprocedure,'training_load.imports_club_exception_keep_audit()'::regprocedure,'training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)'::regprocedure,'training_load.imports_club_policy_proof(uuid,text,uuid,uuid,uuid,boolean)'::regprocedure,'training_load.imports_club_policy_live_session(uuid)'::regprocedure,'training_load.imports_club_policy_projection(uuid,uuid,text)'::regprocedure,'training_load.imports_club_policy_read(uuid,text,uuid,uuid,uuid,boolean)'::regprocedure,'training_load.imports_club_policy_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)'::regprocedure,'training_load.imports_club_policy_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)'::regprocedure) and a.grantee<>p.proowner)
   and not exists(select from pg_attribute a where a.attnum>0 and a.attrelid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass) and a.attacl is not null)
   and not exists(select from pg_roles r where r.rolname in ('anon','authenticated','service_role')
    and (r.rolsuper or pg_has_role(r.oid,current_user,'MEMBER')
      or exists(select from pg_class c where c.oid in ('training_load.imports_club_exception'::regclass,'training_load.imports_club_exception_audit'::regclass,'training_load.imports_club_policy_requests'::regclass) and has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
      or exists(select from pg_proc p where p.oid in ('training_load.imports_club_policy_stage()'::regprocedure,'training_load.imports_club_exception_keep_audit()'::regprocedure,'training_load.imports_club_exception_allowed(uuid,uuid,uuid,text)'::regprocedure,'training_load.imports_club_policy_proof(uuid,text,uuid,uuid,uuid,boolean)'::regprocedure,'training_load.imports_club_policy_live_session(uuid)'::regprocedure,'training_load.imports_club_policy_projection(uuid,uuid,text)'::regprocedure,'training_load.imports_club_policy_read(uuid,text,uuid,uuid,uuid,boolean)'::regprocedure,'training_load.imports_club_policy_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text)'::regprocedure,'training_load.imports_club_policy_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text)'::regprocedure) and has_function_privilege(r.oid,p.oid,'EXECUTE'))))) is distinct from true then
    raise exception 'Club Imports v130 rollback refused: catalog or effective privileges changed';
  end if;
  if ((select not management_ready and not approve_active and contract_version=1 from training_load.imports_club_policy_stage())
   and not public.permission_word_honoured('import.approve') and not public.permission_word_honoured('import.undo')) is distinct from true or (not exists(select from training_load.imports_club_exception)
   and not exists(select from training_load.imports_club_exception_audit)
   and not exists(select from training_load.imports_club_policy_requests)) is distinct from true then
    raise exception 'Club Imports v130 rollback refused: policy activation or durable evidence';
  end if;
end $verify$;
drop function training_load.imports_club_policy_receipt(uuid,text,uuid,uuid,uuid,uuid,text,text);
drop function training_load.imports_club_policy_change(uuid,text,uuid,uuid,uuid,uuid,text,text,integer,boolean,text);
drop function training_load.imports_club_policy_read(uuid,text,uuid,uuid,uuid,boolean);
drop function training_load.imports_club_policy_projection(uuid,uuid,text);
drop function training_load.imports_club_policy_live_session(uuid);
drop function training_load.imports_club_policy_proof(uuid,text,uuid,uuid,uuid,boolean);
drop function training_load.imports_club_exception_allowed(uuid,uuid,uuid,text);
drop function training_load.imports_club_policy_stage();
drop table training_load.imports_club_policy_requests;
drop table training_load.imports_club_exception_audit;
drop table training_load.imports_club_exception;
drop function training_load.imports_club_exception_keep_audit();
delete from public.schema_migrations where migration_name='migrations_v2/202701011000_training_load_v130_imports_club_policy_closed.sql' and checksum='433865d4f50e9f1e41f1a988b86a5d3a32d3d7d437b6ceca48f122dba6848e83';
do $preflight$
begin
  if (select count(*) from public.schema_migrations
       where migration_name='migrations_v2/202612311000_training_load_v129_import_approve_closed.sql'
         and checksum='b16c23a2139fe63f67dd32049ae23b49dc3dc47a919a82a3fa1df8e2ac9dff5e') <> 1
     or exists(select from public.schema_migrations where migration_name ~ '^migrations_v2/[0-9]{12}_'
          and migration_name>'migrations_v2/202612311000_training_load_v129_import_approve_closed.sql')
     or public.permission_word_honoured('import.approve') is distinct from false
     or public.permission_word_honoured('import.undo') is distinct from false
     or exists(
       select from (values
         ('training_load.validate_gpexe_import_approval()','d194d06ce749ff65348b83cc9e2fb8b5'),
         ('training_load.validate_gpexe_track_choice()','a11a2ab76528682aeafe610b003c86ff'),
         ('training_load.import_approve_scope_right(uuid,uuid,uuid,boolean,text,boolean)','72a23b0529cf45b272363563ee6f25a8'),
         ('public.permission_word_honoured(text)','439322da5e9d1c759f59cfbe90074fc6'),
         ('public.permission_club_module_closed(uuid,text)','1ddbaf5d0eca6e9ec8656cd9fb43067c'),
         ('public.lock_permission_actor(uuid,text,uuid,uuid,uuid,uuid,boolean)','50d042ff81721bf983da67521ee8f8bb'),
         ('public.lock_club_ceiling(uuid[],text)','ee43ae057289f628c199efabf1160d27')
       ) pinned(signature,body)
       left join pg_proc p on p.oid=to_regprocedure(pinned.signature)
       where md5(p.prosrc) is distinct from pinned.body
     )
     or not has_schema_privilege(current_user,'training_load','CREATE')
     or not has_table_privilege(current_user,'public.user_club_roles','REFERENCES')
     or not has_table_privilege(current_user,'public.users','REFERENCES')
     or exists(select from pg_roles where rolname in ('anon','authenticated','service_role')
                and (rolsuper or pg_has_role(oid,current_user,'MEMBER')))
     or to_regclass('training_load.imports_club_exception') is not null
     or to_regclass('training_load.imports_club_exception_audit') is not null
     or to_regclass('training_load.imports_club_policy_requests') is not null
     or exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='training_load'
         and (starts_with(p.proname,'imports_club_policy_') or starts_with(p.proname,'imports_club_exception_')))
  then
    raise exception 'Club Imports v130 refused: v129 frontier, authority catalog, phase or migrator role changed' using errcode='23514';
  end if;
end
$preflight$;
commit;
